import { useReducer, useEffect } from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    getToken: vi.fn(),
    params: new URLSearchParams(),
    signedIn: true as boolean | undefined,
    loaded: true,
    dev: false,
    searchNotebooks: vi.fn(),
    listeners: new Set<() => void>(),
    // A stable router, like Next's; replace applies the URL and re-renders the page
    router: { push: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn(), replace: vi.fn() },
    navigate: (url: string) => {
      const qs = url.split('?')[1] ?? '';
      state.params = new URLSearchParams(qs);
      window.history.replaceState({}, '', url);
      state.listeners.forEach((l) => l());
    },
  };
  state.router.replace.mockImplementation((url: string) => state.navigate(url));
  return state;
});

vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  usePathname: () => '/dashboard',
  useSearchParams: () => h.params,
}));

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isSignedIn: h.signedIn, isLoaded: h.loaded, userId: 'user_mock_id', getToken: vi.fn() }),
  useUser: () => ({ user: { id: 'user_mock_id', emailAddresses: [] }, isLoaded: true, isSignedIn: h.signedIn }),
}));

vi.mock('@/lib/useApiToken', () => ({
  isDevAuthMode: () => h.dev,
  useApiToken: () => h.getToken,
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  const node = (over: Record<string, unknown>) => ({
    id: 1, notebook_uuid: 'nb-1', visible_name: 'Kitchen', document_type: 'notebook', parent_uuid: null,
    full_path: 'Kitchen', created_at: null, last_synced_at: '2026-11-16T10:00:00Z', last_opened: null, is_folder: false,
    preview: null, sync_progress: { total_pages: 3, synced_pages: 3, not_synced_pages: 0, pending_quota_pages: 0 },
    latest_title: null, destinations: [], children: [], ...over,
  });
  return {
    ...actual,
    getNotebooksTree: vi.fn().mockResolvedValue({
      total: 2,
      tree: [
        node({ id: 10, notebook_uuid: 'folder-1', visible_name: 'House', is_folder: true, document_type: 'folder',
          children: [node({ id: 1, notebook_uuid: 'nb-1', parent_uuid: 'folder-1' })] }),
        node({ id: 2, notebook_uuid: 'nb-2', visible_name: 'Journal' }),
      ],
    }),
    searchNotebooks: h.searchNotebooks,
    getOnboardingProgress: vi.fn().mockResolvedValue({
      state: 'x', onboarding_started_at: null, onboarding_completed_at: null, agent_downloaded_at: 'x',
      agent_first_connected_at: 'x', first_notebook_synced_at: 'x', first_ocr_completed_at: null,
      notion_connected_at: null, onboarding_dismissed: false, has_notebooks: true, has_ocr: false, has_notion: false,
    }),
    getLegalStatus: vi.fn().mockResolvedValue({ tos_accepted: true, privacy_accepted: true }),
    getRecentPages: vi.fn().mockResolvedValue({ items: [], next_cursor: null, today_count: 0, first_sync: null }),
  };
});

vi.mock('@/components/UserMenu', () => ({ default: () => <button type="button">Account</button> }));

import Home from '../../../app/dashboard/page';
import { getNotebooksTree, getOnboardingProgress } from '@/lib/api';

// Re-renders the page whenever the mocked router applies a URL
function Harness() {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    h.listeners.add(bump);
    return () => { h.listeners.delete(bump); };
  }, []);
  return <Home />;
}

const response = (over: Record<string, unknown> = {}) => ({
  query: 'oak',
  total_results: 1,
  has_more: false,
  search_mode: 'fuzzy',
  results: [{
    notebook_id: 1, notebook_uuid: 'nb-1', visible_name: 'Kitchen', document_type: 'notebook',
    full_path: 'House/Kitchen', name_match: false, name_score: 0, best_score: 1, updated_at: null,
    total_matched_pages: 1,
    matched_pages: [{ page_id: 1, page_uuid: null, page_number: 4, score: 1,
      snippet: { text: 'three oak samples', highlights: [[6, 9]] } }],
  }],
  ...over,
});
const empty = () => response({ results: [], total_results: 0 });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const setParams = (qs: string) => {
  h.params = new URLSearchParams(qs);
  // updateUrlParams reads the live URL
  window.history.replaceState({}, '', qs ? `/dashboard?${qs}` : '/dashboard');
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const h1s = () => screen.queryAllByRole('heading', { level: 1 });

describe('home page search', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.router.replace.mockImplementation((url: string) => h.navigate(url));
    h.signedIn = true;
    h.loaded = true;
    h.dev = false;
    h.getToken.mockResolvedValue('tok');
    h.searchNotebooks.mockResolvedValue(response());
    setParams('');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); });

  it('shows the search view for a ?q= deep link from the first render, once, without the checklist', async () => {
    setParams('q=oak&range=month');
    render(<Harness />);
    // First render: a search is already active, so no library and no checklist flash
    expect(screen.queryByRole('heading', { name: 'Next steps' })).toBeNull();
    expect(await screen.findByRole('heading', { level: 1, name: /1 page mentions/ })).toBeInTheDocument();
    await waitFor(() => expect(getOnboardingProgress).toHaveBeenCalled());
    await settle();
    expect(screen.queryByRole('heading', { name: 'Next steps' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Last month', selected: true })).toBeInTheDocument();
    expect(h.searchNotebooks).toHaveBeenCalledTimes(1);
    expect(h.searchNotebooks.mock.calls[0][1]).toBe('oak');
    expect(h.searchNotebooks.mock.calls[0][2].dateFrom).toBeTruthy();
  });

  it('shows the checklist outside a search', async () => {
    render(<Harness />);
    expect(await screen.findByRole('heading', { name: 'Next steps' })).toBeInTheDocument();
  });

  describe('before Clerk has loaded', () => {
    it('shows the loading fallback, never the setup wizard, until the first data arrives', async () => {
      h.loaded = false;
      h.signedIn = undefined;
      vi.mocked(getNotebooksTree).mockResolvedValueOnce({ tree: [], total: 0 });
      render(<Harness />);
      await settle();
      expect(screen.getByRole('heading', { level: 1, name: 'Loading notebooks' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: /Install rMirror for Mac/ })).toBeNull();
      expect(getNotebooksTree).not.toHaveBeenCalled();

      h.loaded = true;
      h.signedIn = true;
      act(() => h.listeners.forEach((l) => l()));
      expect(await screen.findByRole('heading', { level: 1, name: /Install rMirror for Mac|Mac connected|Sync your first notebooks/ })).toBeInTheDocument();
    });

    it('works in the local development bypass without Clerk', async () => {
      h.loaded = false;
      h.signedIn = undefined;
      h.dev = true;
      render(<Harness />);
      expect(await screen.findByRole('heading', { name: 'Next steps' })).toBeInTheDocument();
    });
  });

  it('has no top bar: the quota shows in the sidebar and the warning banner only', async () => {
    const { container } = render(<Harness />);
    await screen.findByRole('heading', { name: 'Next steps' });
    expect(container.querySelector('header.sticky')).toBeNull();
    expect(container.innerHTML).not.toContain('shadow-sm');
    expect(screen.queryByText(/pages transcribed$/)).toBeNull();
  });

  it('renders matches without title or written_on as "Page N" with no date', async () => {
    setParams('q=oak');
    render(<Harness />);
    expect(await screen.findByText('Page 4')).toBeInTheDocument();
  });

  it('ends in the failed state, not "Searching…", when a search runs without a token', async () => {
    render(<Harness />);
    await screen.findByRole('heading', { name: 'Next steps' });
    h.getToken.mockResolvedValue(null);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'oak' } });
    expect(await screen.findByRole('alert', {}, { timeout: 2000 })).toHaveTextContent('The search didn’t work.');
    expect(screen.queryByText('Searching…')).toBeNull();
    expect(h.searchNotebooks).not.toHaveBeenCalled();
  });

  it('shows "Searching…" as the page heading while the request runs', async () => {
    h.searchNotebooks.mockReturnValue(new Promise(() => {}));
    setParams('q=oak');
    render(<Harness />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Searching…' })).toBeInTheDocument();
  });

  it('shows the library, not the search view, for a one-character query', async () => {
    setParams('q=o');
    render(<Harness />);
    expect(await screen.findByRole('heading', { name: 'Next steps' })).toBeInTheDocument();
    expect(h.searchNotebooks).not.toHaveBeenCalled();
  });

  describe('one search per user action', () => {
    it('runs a date tab change once and keeps the tab', async () => {
      setParams('q=oak');
      render(<Harness />);
      await screen.findByRole('tab', { name: 'Any time', selected: true });
      await settle();
      expect(h.searchNotebooks).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('tab', { name: 'Last week' }));
      await settle();
      expect(h.searchNotebooks).toHaveBeenCalledTimes(2);
      expect(h.searchNotebooks.mock.calls[1][2].dateFrom).toBeTruthy();
      expect(screen.getByRole('tab', { name: 'Last week', selected: true })).toBeInTheDocument();
      expect(window.location.search).toContain('range=week');
    });

    it('runs a deep link with ?q= and ?folder= once, scoped, with no unscoped request first', async () => {
      setParams('q=oak&folder=folder-1');
      render(<Harness />);
      await screen.findByRole('tab', { name: 'Any time' });
      await settle();
      expect(h.searchNotebooks).toHaveBeenCalledTimes(1);
      expect(h.searchNotebooks.mock.calls[0][2].parentUuid).toBe('folder-1');
    });

    it('searches an unknown ?folder= unscoped once, after it is dropped', async () => {
      setParams('q=oak&folder=gone');
      render(<Harness />);
      await screen.findByRole('tab', { name: 'Any time' });
      await settle();
      expect(h.searchNotebooks).toHaveBeenCalledTimes(1);
      expect(h.searchNotebooks.mock.calls[0][2].parentUuid).toBeUndefined();
    });

    it('"Search all notebooks" drops the folder from the URL and searches again once, unscoped', async () => {
      setParams('q=oak&folder=folder-1');
      h.searchNotebooks.mockResolvedValue(empty());
      render(<Harness />);
      const button = await screen.findByRole('button', { name: 'Search all notebooks' });
      await settle();
      expect(h.searchNotebooks).toHaveBeenCalledTimes(1);

      h.searchNotebooks.mockResolvedValue(response());
      await act(async () => { fireEvent.click(button); });
      await settle();
      expect(h.searchNotebooks).toHaveBeenCalledTimes(2);
      expect(h.searchNotebooks.mock.calls[1][1]).toBe('oak');
      expect(h.searchNotebooks.mock.calls[1][2].parentUuid).toBeUndefined();
      expect(window.location.search).toContain('q=oak');
      expect(window.location.search).not.toContain('folder=');
    });

    it('runs a typed query once after the debounce', async () => {
      render(<Harness />);
      await screen.findByRole('heading', { level: 1 });
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'oak' } });
      await screen.findByRole('tab', { name: 'Any time' }, { timeout: 2000 });
      await settle();
      expect(h.searchNotebooks).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveValue('oak');
    });
  });

  it('ignores a failure of an older request after a newer one succeeded', async () => {
    const older = deferred<ReturnType<typeof response>>();
    h.searchNotebooks.mockReturnValueOnce(older.promise).mockResolvedValue(response());
    setParams('q=oak');
    render(<Harness />);
    await waitFor(() => expect(h.searchNotebooks).toHaveBeenCalledTimes(1));
    act(() => h.navigate('/dashboard?q=oak&range=week'));
    await screen.findByRole('tab', { name: 'Last week', selected: true });
    expect(screen.getByRole('status')).toHaveTextContent('');

    await act(async () => { older.reject(new Error('late failure')); });
    await settle();
    expect(screen.getByRole('tab', { name: 'Last week', selected: true })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Page 4')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('waits for sign-in before searching a ?q= deep link, then searches once', async () => {
    h.signedIn = false;
    h.loaded = false;
    h.getToken.mockResolvedValue(null);
    setParams('q=oak');
    render(<Harness />);
    // Clerk has not loaded: the loading fallback, not a search state
    await settle();
    expect(screen.getByRole('heading', { level: 1, name: 'Loading notebooks' })).toBeInTheDocument();
    expect(h.searchNotebooks).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();

    h.signedIn = true;
    h.loaded = true;
    h.getToken.mockResolvedValue('tok');
    act(() => h.listeners.forEach((l) => l()));
    expect(await screen.findByText('Page 4')).toBeInTheDocument();
    await settle();
    expect(h.searchNotebooks).toHaveBeenCalledTimes(1);
  });

  it('retries a failed search with "Try again", once, without clearing', async () => {
    h.searchNotebooks.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(response());
    setParams('q=oak&range=week');
    render(<Harness />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(h.searchNotebooks).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(retry); });
    expect(await screen.findByText('Page 4')).toBeInTheDocument();
    await settle();
    expect(h.searchNotebooks).toHaveBeenCalledTimes(2);
    expect(window.location.search).toContain('q=oak');
    expect(screen.getByRole('tab', { name: 'Last week', selected: true })).toBeInTheDocument();
  });

  it('keeps ?range= when the query shrinks to one character', async () => {
    setParams('q=oak&range=month');
    render(<Harness />);
    await screen.findByRole('tab', { name: 'Last month' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'o' } });
    await waitFor(() => expect(window.location.search).not.toContain('q='));
    expect(window.location.search).toContain('range=month');
  });

  describe('the field and a lagging URL', () => {
    const typeAndWait = async (input: HTMLElement, value: string, ms = 400) => {
      fireEvent.change(input, { target: { value } });
      await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
    };
    const lateRouter = () => {
      const queued: string[] = [];
      h.router.replace.mockImplementation((url: string) => { queued.push(url); });
      return queued;
    };
    const land = (url: string) => act(async () => { h.navigate(url); });
    const searchedFor = () => h.searchNotebooks.mock.calls.map((c) => c[1]);

    it('(a) a dropped replace: only the latest write lands, then an external ?q= is adopted and searched once', async () => {
      render(<Harness />);
      await screen.findByRole('heading', { name: 'Next steps' });
      const queued = lateRouter();
      const input = screen.getByRole('searchbox', { name: 'Search' });
      await typeAndWait(input, 'oak');
      await typeAndWait(input, 'oaks');
      expect(queued).toHaveLength(2);

      await land(queued[1]);
      expect(input).toHaveValue('oaks');
      await settle();
      expect(searchedFor()).toEqual(['oaks']);

      await land('/dashboard?q=oak');
      await settle();
      expect(input).toHaveValue('oak');
      expect(searchedFor()).toEqual(['oaks', 'oak']);
    });

    it('(b) an older URL of its own arriving while the newer is in flight changes nothing and starts no search', async () => {
      render(<Harness />);
      await screen.findByRole('heading', { name: 'Next steps' });
      const queued = lateRouter();
      const input = screen.getByRole('searchbox', { name: 'Search' });
      await typeAndWait(input, 'oak');
      await typeAndWait(input, 'oaks');

      await land(queued[0]);
      await settle();
      expect(input).toHaveValue('oaks');
      expect(h.searchNotebooks).not.toHaveBeenCalled();

      await land(queued[1]);
      await settle();
      expect(input).toHaveValue('oaks');
      expect(searchedFor()).toEqual(['oaks']);
    });

    it('(c) clearing, then typing a new query before the clearing URL lands, loses nothing', async () => {
      setParams('q=oak');
      render(<Harness />);
      await screen.findByRole('tab', { name: 'Any time' });
      await settle();
      h.searchNotebooks.mockClear();
      const queued = lateRouter();
      const input = screen.getByRole('searchbox', { name: 'Search' });
      fireEvent.change(input, { target: { value: '' } });
      await typeAndWait(input, 'pine');
      expect(queued).toHaveLength(2);

      await land(queued[0]);
      await settle();
      expect(input).toHaveValue('pine');
      await land(queued[1]);
      await settle();
      expect(input).toHaveValue('pine');
      expect(searchedFor()).toEqual(['pine']);
    });

    it('(d) a write that never lands is given up after the timeout, then an external change is adopted', async () => {
      render(<Harness />);
      await screen.findByRole('heading', { name: 'Next steps' });
      lateRouter();
      const input = screen.getByRole('searchbox', { name: 'Search' });
      await typeAndWait(input, 'oaks');
      await land('/dashboard?q=pine');
      expect(input).toHaveValue('oaks');

      await act(async () => { await new Promise((r) => setTimeout(r, 2100)); });
      await land('/dashboard?q=oak');
      expect(input).toHaveValue('oak');
    });
  });

  it('shows nothing search-specific for a ?q= link when sign-in resolves to signed out', async () => {
    h.signedIn = false;
    setParams('q=oak');
    render(<Harness />);
    await settle();
    expect(screen.queryByRole('heading', { name: 'Searching…' })).toBeNull();
    expect(h.searchNotebooks).not.toHaveBeenCalled();
  });

  it('typing and emptying the field within the debounce time starts no search', async () => {
    render(<Harness />);
    await screen.findByRole('heading', { name: 'Next steps' });
    vi.useFakeTimers();
    const input = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(input, { target: { value: 'oak' } });
    fireEvent.change(input, { target: { value: '' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(h.searchNotebooks).not.toHaveBeenCalled();
    expect(window.location.search).not.toContain('q=oak');
  });

  it('emptying the field ignores a response that is still on its way', async () => {
    const pending = deferred<ReturnType<typeof response>>();
    h.searchNotebooks.mockReturnValue(pending.promise);
    setParams('q=oak');
    render(<Harness />);
    await screen.findByRole('heading', { level: 1, name: 'Searching…' });
    expect(screen.getByRole('status')).toHaveTextContent('Searching');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: '' } });
    await act(async () => { pending.resolve(response()); });
    await settle();
    expect(screen.queryByText('Page 4')).toBeNull();
    expect(window.location.search).not.toContain('q=');
    expect(screen.getByRole('status')).toHaveTextContent('');
    expect(await screen.findByRole('heading', { name: 'Next steps' })).toBeInTheDocument();
  });

  it('has one live region whose text follows the busy state', async () => {
    const pending = deferred<ReturnType<typeof response>>();
    h.searchNotebooks.mockReturnValue(pending.promise);
    setParams('q=oak');
    render(<Harness />);
    await screen.findByRole('heading', { level: 1, name: 'Searching…' });
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Searching');

    await act(async () => { pending.resolve(response()); });
    await screen.findByText('Page 4');
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  describe('exactly one h1 in every state', () => {
    it('loading', async () => {
      vi.mocked(getNotebooksTree).mockReturnValueOnce(new Promise(() => {}));
      render(<Harness />);
      expect(h1s()).toHaveLength(1);
    });

    it('error', async () => {
      vi.mocked(getNotebooksTree).mockRejectedValueOnce(new Error('boom'));
      render(<Harness />);
      expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t load your notebooks\.$/);
      expect(screen.queryByText(/boom/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(h1s()).toHaveLength(1);
    });

    it('stream', async () => {
      render(<Harness />);
      await screen.findByRole('heading', { name: 'Next steps' });
      await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading pages' })).toBeNull());
      expect(h1s()).toHaveLength(1);
    });

    it.each(['cards', 'list'])('%s', async (view) => {
      setParams(`view=${view}`);
      render(<Harness />);
      await screen.findByRole('heading', { level: 1, name: /notebooks/ });
      expect(h1s()).toHaveLength(1);
    });

    it('wizard', async () => {
      vi.mocked(getNotebooksTree).mockResolvedValueOnce({ tree: [], total: 0 });
      render(<Harness />);
      await screen.findByRole('heading', { level: 1, name: /Install rMirror for Mac|Mac connected|Sync your first notebooks/ });
      expect(h1s()).toHaveLength(1);
    });

    it('searching', async () => {
      h.searchNotebooks.mockReturnValue(new Promise(() => {}));
      setParams('q=oak');
      render(<Harness />);
      await screen.findByRole('heading', { level: 1, name: 'Searching…' });
      expect(h1s()).toHaveLength(1);
    });

    it('search-error', async () => {
      h.searchNotebooks.mockRejectedValue(new Error('boom'));
      setParams('q=oak');
      render(<Harness />);
      await screen.findByRole('heading', { level: 1, name: 'The search didn’t work.' });
      expect(h1s()).toHaveLength(1);
    });

    it('search', async () => {
      setParams('q=oak');
      render(<Harness />);
      await screen.findByRole('heading', { level: 1, name: /mention/ });
      expect(h1s()).toHaveLength(1);
    });
  });
});
