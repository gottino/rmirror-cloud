import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import type { Page } from '@/lib/api';

const h = vi.hoisted(() => ({
  params: new URLSearchParams(),
  routeParams: { id: '7' },
  router: { push: vi.fn(), replace: vi.fn() },
  auth: { isLoaded: true, isSignedIn: true as boolean | undefined },
  dev: false,
  getToken: async () => 'tok',
}));

vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  usePathname: () => '/notebooks/7',
  useSearchParams: () => h.params,
  useParams: () => h.routeParams,
}));
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ ...h.auth, userId: 'u1', getToken: h.getToken }),
}));
vi.mock('@/components/shell/SidebarNav', () => ({ SidebarNav: () => <p>sidebar</p> }));
vi.mock('@/lib/useApiToken', () => ({ isDevAuthMode: () => h.dev, useApiToken: () => h.getToken }));
vi.mock('@/lib/quota-context', () => ({
  useQuota: () => ({ quota: null, loading: false, error: null, refetch: async () => {} }),
  useResetDate: () => null,
}));
// The real hook watches scrolling; here "Load more pages" and ?page= drive the windows
vi.mock('@/lib/useNotebookPages', async (orig) => ({
  ...(await orig<typeof import('@/lib/useNotebookPages')>()),
  useLoadMoreSentinel: () => () => {},
}));

const api = vi.hoisted(() => ({
  getNotebook: vi.fn(),
  getNotebookPages: vi.fn(),
  exportNotebook: vi.fn(),
  deleteNotebook: vi.fn(),
}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  getNotebook: api.getNotebook,
  getNotebookPages: api.getNotebookPages,
  exportNotebook: api.exportNotebook,
  deleteNotebook: api.deleteNotebook,
  getNotebooksTree: vi.fn(async () => ({ tree: [], total: 0 })),
  getIntegrations: vi.fn(async () => []),
}));

import NotebookPage from '@/app/notebooks/[id]/page';
import { QuotaExceededError } from '@/lib/api';

const TOTAL = 120;

function page(n: number, over: Partial<Page> = {}): Page {
  return {
    id: 1000 + n, notebook_id: 7, page_number: n, ocr_status: 'completed', ocr_text: `Text of page ${n}`, ocr_error: null,
    title: null, written_on: null, sent_to: [], pdf_s3_key: null,
    created_at: '2026-11-01T10:00:00', updated_at: '2026-11-01T10:00:00', ...over,
  } as Page;
}

// Newest first, like the backend with order=desc
function serveWindows(total = TOTAL, decorate: (p: Page) => Page = (p) => p) {
  api.getNotebookPages.mockImplementation(async (_id: number, _t: string, { offset, limit }: { offset: number; limit: number }) => {
    const items: Page[] = [];
    for (let i = offset; i < Math.min(total, offset + limit); i++) items.push(decorate(page(total - i)));
    return { items, total, offset, limit, has_more: offset + limit < total };
  });
}

const notebook = (over: Record<string, unknown> = {}) => ({
  id: 7, notebook_uuid: 'nb-7', visible_name: 'Kitchen', document_type: 'notebook',
  created_at: '2026-11-01T10:00:00', last_synced_at: '2026-11-16T10:00:00',
  page_counts: { total_pages: TOTAL, not_synced_pages: 0 }, destinations: [], ...over,
});

const scrollIntoView = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  h.params = new URLSearchParams();
  h.auth = { isLoaded: true, isSignedIn: true };
  h.dev = false;
  api.getNotebook.mockResolvedValue(notebook());
  serveWindows();
  Element.prototype.scrollIntoView = scrollIntoView;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

describe('notebook page', () => {
  it('loads windows until the ?page= page and scrolls to it', async () => {
    h.params = new URLSearchParams('page=10');
    render(<NotebookPage />);
    await waitFor(() => expect(document.getElementById('page-10')).not.toBeNull());
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled(), { timeout: 1000 });
    expect(scrollIntoView.mock.instances.at(-1)).toBe(document.getElementById('page-10'));
  });

  it('lands on the last page for a ?page= past the end, without fetching for a page that cannot exist', async () => {
    h.params = new URLSearchParams('page=500');
    render(<NotebookPage />);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled(), { timeout: 1000 });
    expect(scrollIntoView.mock.instances.at(-1)).toBe(document.getElementById(`page-${TOTAL}`));
    // The last page is in the first window: no window is fetched for page 500
    expect(api.getNotebookPages).toHaveBeenCalledTimes(1);
  });

  it('ignores a ?page= that is not a number', async () => {
    h.params = new URLSearchParams('page=abc');
    render(<NotebookPage />);
    await screen.findByText(`Text of page ${TOTAL}`);
    await settle();
    expect(api.getNotebookPages).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('opens the quota dialog for an HTTP 402 on export, not an error', async () => {
    api.exportNotebook.mockRejectedValue(new QuotaExceededError({
      quota_type: 'ocr', used: 30, limit: 30, remaining: 0, percentage_used: 100, is_near_limit: true,
      is_exhausted: true, reset_at: '2027-01-14T00:00:00', period_start: '2026-12-15T00:00:00',
    }));
    render(<NotebookPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^Export/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Markdown/ }));
    expect(await screen.findByRole('dialog', { name: 'This month’s pages are used up' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Export failed' })).toBeNull();
  });

  it('asks before deleting, then goes home without keeping the notebook in history', async () => {
    api.deleteNotebook.mockResolvedValue({ pages_deleted: 3, sync_records_deleted: 0 });
    render(<NotebookPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete this notebook' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Delete .Kitchen.\?/)).toBeInTheDocument();
    expect(api.deleteNotebook).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete for good' }));
    await waitFor(() => expect(api.deleteNotebook).toHaveBeenCalledWith('tok', 7, false));
    await waitFor(() => expect(h.router.replace).toHaveBeenCalledWith('/dashboard'), { timeout: 3000 });
    expect(h.router.push).not.toHaveBeenCalled();
  });

  it('shows the shared load error with "Try again" and loads on retry', async () => {
    api.getNotebook.mockRejectedValueOnce(new Error('HTTP 500: internal'));
    render(<NotebookPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t load this notebook\.$/);
    expect(screen.queryByText(/internal/)).toBeNull();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Kitchen' })).toBeInTheDocument();
  });

  it('shows the shared line when more pages cannot load', async () => {
    api.getNotebookPages.mockRejectedValueOnce(new Error('HTTP 502'));
    render(<NotebookPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t load more pages\.$/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(`Text of page ${TOTAL}`)).toBeInTheDocument();
  });

  it('has one h1 when transcripts contain markdown headings', async () => {
    serveWindows(3, (p) => ({ ...p, title: 'Feedback notes', ocr_text: '# Feedback notes\n\n# Part\n## Sub\nBody' }));
    api.getNotebook.mockResolvedValue(notebook({ page_counts: { total_pages: 3, not_synced_pages: 0 } }));
    const { container } = render(<NotebookPage />);
    await screen.findAllByText('Body');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // Page entries are h2; the transcript's headings sit below them
    expect(container.querySelectorAll('section h1')).toHaveLength(0);
    expect(screen.getAllByRole('heading', { level: 3, name: 'Part' })).toHaveLength(3);
  });

  describe('before Clerk has loaded', () => {
    it('stays on the loading fallback and never sends the visitor to the landing page', async () => {
      h.auth = { isLoaded: false, isSignedIn: undefined };
      render(<NotebookPage />);
      await settle();
      expect(h.router.push).not.toHaveBeenCalled();
      expect(h.router.replace).not.toHaveBeenCalled();
      expect(api.getNotebook).not.toHaveBeenCalled();
      expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');
    });

    it('works in the local development bypass without Clerk', async () => {
      h.auth = { isLoaded: false, isSignedIn: undefined };
      h.dev = true;
      render(<NotebookPage />);
      expect(await screen.findByRole('heading', { level: 1, name: 'Kitchen' })).toBeInTheDocument();
    });
  });
});
