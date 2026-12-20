import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  getToken: vi.fn(),
  replace: vi.fn(),
  params: new URLSearchParams(),
  searchNotebooks: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: h.replace, refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/dashboard',
  useSearchParams: () => h.params,
}));

vi.mock('@/lib/useApiToken', () => ({
  isDevAuthMode: () => false,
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
    getRecentPages: vi.fn().mockResolvedValue({ pages: [], first_sync: null }),
  };
});

vi.mock('@/components/UserMenu', () => ({ default: () => <button type="button">Account</button> }));
vi.mock('@/components/stream/StreamView', () => ({ StreamView: () => <p>stream</p> }));

import Home from '../../../app/dashboard/page';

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

const setParams = (qs: string) => {
  h.params = new URLSearchParams(qs);
  // updateUrlParams reads the live URL
  window.history.replaceState({}, '', qs ? `/dashboard?${qs}` : '/dashboard');
};

describe('home page search', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.getToken.mockResolvedValue('tok');
    h.searchNotebooks.mockResolvedValue(response());
    setParams('');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('shows the search view for a ?q= deep link on first render, with one h1 and no onboarding', async () => {
    setParams('q=oak&range=month');
    render(<Home />);
    // First render: a search is already active, so no library and no checklist flash
    expect(screen.queryByText('stream')).toBeNull();
    expect(await screen.findByRole('heading', { level: 1, name: /1 page mentions/ })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByText(/Get started|Set up/i, { selector: 'h3' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Last month', selected: true })).toBeInTheDocument();
    expect(h.searchNotebooks).toHaveBeenCalledTimes(1);
    expect(h.searchNotebooks.mock.calls[0][1]).toBe('oak');
    expect(h.searchNotebooks.mock.calls[0][2].dateFrom).toBeTruthy();
  });

  it('renders matches without title or written_on as "Page N" with no date', async () => {
    setParams('q=oak');
    render(<Home />);
    expect(await screen.findByText('Page 4')).toBeInTheDocument();
  });

  it('ends in the failed state, not "Searching…", when a search runs without a token', async () => {
    render(<Home />);
    await screen.findByText('stream');
    h.getToken.mockResolvedValue(null);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'oak' } });
    expect(await screen.findByRole('alert', {}, { timeout: 2000 })).toHaveTextContent('The search didn’t work.');
    expect(screen.queryByText('Searching…')).toBeNull();
    expect(h.searchNotebooks).not.toHaveBeenCalled();
  });

  it('shows "Searching…" while the request runs', async () => {
    h.searchNotebooks.mockReturnValue(new Promise(() => {}));
    setParams('q=oak');
    render(<Home />);
    expect(await screen.findByText('Searching…')).toBeInTheDocument();
  });

  it('"Search all notebooks" drops the folder from the URL and searches again without it', async () => {
    setParams('q=oak&folder=folder-1');
    h.searchNotebooks.mockResolvedValue(response({ results: [], total_results: 0 }));
    const { rerender } = render(<Home />);
    const button = await screen.findByRole('button', { name: 'Search all notebooks' });
    // The tree resolves ?folder= after the first search, which then runs again scoped to the folder
    await waitFor(() => expect(h.searchNotebooks.mock.calls.at(-1)![2].parentUuid).toBe('folder-1'));
    const callsBefore = h.searchNotebooks.mock.calls.length;
    h.searchNotebooks.mockResolvedValueOnce(response());
    await act(async () => { fireEvent.click(button); });
    const url = h.replace.mock.calls.at(-1)![0] as string;
    expect(url).toContain('q=oak');
    expect(url).not.toContain('folder=');
    // The router applied the URL: the folder is gone, so the same query runs again unscoped
    h.params = new URLSearchParams(url.split('?')[1]);
    await act(async () => { rerender(<Home />); });
    await waitFor(() => expect(h.searchNotebooks).toHaveBeenCalledTimes(callsBefore + 1));
    expect(h.searchNotebooks.mock.calls.at(-1)![1]).toBe('oak');
    expect(h.searchNotebooks.mock.calls.at(-1)![2].parentUuid).toBeUndefined();
  });

  it('shows the library, not the search view, for a one-character query', async () => {
    setParams('q=o');
    render(<Home />);
    await waitFor(() => expect(screen.getByText('stream')).toBeInTheDocument());
    expect(h.searchNotebooks).not.toHaveBeenCalled();
  });
});
