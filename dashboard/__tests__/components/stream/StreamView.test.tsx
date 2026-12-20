import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FirstSync, FirstSyncNotebook, RecentPage, RecentPagesResponse } from '../../../lib/api';

const getRecentPages = vi.fn();
const sentinel = { trigger: null as null | (() => void), enabled: false };

vi.mock('../../../lib/api', async (orig) => ({ ...(await orig<typeof import('../../../lib/api')>()), getRecentPages: (...a: unknown[]) => getRecentPages(...a), getPagePdf: vi.fn() }));
vi.mock('../../../lib/useApiToken', () => ({ useApiToken: () => async () => 'tok' }));
vi.mock('../../../lib/useNotebookPages', () => ({
  useLoadMoreSentinel: (onVisible: () => void, o: { enabled: boolean }) => {
    sentinel.trigger = onVisible;
    sentinel.enabled = o.enabled;
    return () => {};
  },
}));

import { StreamView } from '../../../components/stream/StreamView';

let nextId = 1;
const at = (d: number, h: number) => new Date(2026, 10, d, h, 0).toISOString();
function page(over: Partial<RecentPage> = {}): RecentPage {
  return {
    id: nextId++, page_number: 1, notebook_id: 1, notebook_uuid: 'nb-1', notebook_name: 'Kitchen', full_path: null,
    ocr_status: 'completed', ocr_text: 'Oak worktop', title: null, written_on: null, sent_to: [], has_pdf: true, arrived_at: at(16, 10), ...over,
  };
}
function nb(i: number): FirstSyncNotebook {
  return { notebook_id: i, notebook_uuid: `u${i}`, name: `Notebook ${i}`, pages: 5, transcribed: 5, waiting: 0, sent_to: [], arrived_at: at(16, 9) };
}
const response = (over: Partial<RecentPagesResponse> = {}): RecentPagesResponse => ({
  items: [], next_cursor: null, today_count: 0, first_sync: null, ...over,
});

beforeEach(() => {
  getRecentPages.mockReset();
  sentinel.trigger = null;
  vi.useRealTimers();
});

describe('StreamView', () => {
  it('shows today’s count and day groups', async () => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 30).toISOString();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0).toISOString();
    getRecentPages.mockResolvedValue(
      response({
        items: [page({ arrived_at: today }), page({ notebook_id: 2, notebook_name: 'Journal', arrived_at: today }), page({ notebook_id: 3, notebook_name: 'Ideas', arrived_at: yesterday })],
        today_count: 2,
      })
    );
    render(<StreamView folder={null} folderName={null} />);
    expect(await screen.findByRole('heading', { level: 1, name: '2 pages today.' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Yesterday' })).toBeInTheDocument();
  });

  it('keeps one h1 when transcripts contain markdown headings, and drops a repeated title line', async () => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 30).toISOString();
    getRecentPages.mockResolvedValue(
      response({
        items: [
          page({ arrived_at: today, title: 'Feedback notes', ocr_text: '# Feedback notes\n\n# Part one\nText' }),
          page({ notebook_id: 2, notebook_name: 'Journal', arrived_at: today, ocr_text: '# Heading\n## Sub\nMore' }),
        ],
        today_count: 2,
      })
    );
    const { container } = render(<StreamView folder={null} folderName={null} />);
    await screen.findByRole('heading', { level: 1, name: '2 pages today.' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(container.querySelectorAll('article h1, article h2')).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 4, name: 'Part one' })).toBeInTheDocument();
    // The title shows once, in the entry heading
    expect(screen.getAllByText('Feedback notes')).toHaveLength(1);
  });

  it('shows the quiet line when nothing came today', async () => {
    const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
    getRecentPages.mockResolvedValue(response({ items: [page({ arrived_at: old })], today_count: 0 }));
    render(<StreamView folder={null} folderName={null} />);
    expect(await screen.findByRole('heading', { level: 1, name: /^Nothing new/ })).toBeInTheDocument();
    expect(screen.getByText('The last page came from Kitchen.')).toBeInTheDocument();
  });

  it('says what to do on an empty account', async () => {
    getRecentPages.mockResolvedValue(response());
    render(<StreamView folder={null} folderName={null} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'No pages yet.' })).toBeInTheDocument();
    expect(screen.getByText('Install the Mac app and open it. Pages show up here as they sync.')).toBeInTheDocument();
  });

  it('shows a placeholder, not the empty state, before the first window arrives', async () => {
    let resolve!: (r: RecentPagesResponse) => void;
    getRecentPages.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<StreamView folder={null} folderName={null} />);
    expect(screen.queryByText('No pages yet.')).toBeNull();
    expect(screen.getByRole('status', { name: 'Loading pages' })).toBeInTheDocument();
    await act(async () => resolve(response()));
    expect(await screen.findByText('No pages yet.')).toBeInTheDocument();
  });

  it('shows first-sync rows at the end, capped at 8', async () => {
    const first_sync: FirstSync = {
      started_at: at(16, 9), ended_at: at(16, 9), pages: 50, notebooks: Array.from({ length: 10 }, (_, i) => nb(i + 1)),
    };
    getRecentPages.mockResolvedValue(response({ first_sync, today_count: 50 }));
    render(<StreamView folder={null} folderName={null} />);
    await screen.findByText('Notebook 1');
    expect(screen.getAllByRole('article')).toHaveLength(8);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 3, name: 'Notebook 1 5 pages' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show pages of Notebook 1' })).toHaveAttribute('href', '/notebooks/1');
    fireEvent.click(screen.getByRole('button', { name: 'Show the other 2 notebooks' }));
    expect(screen.getAllByRole('article')).toHaveLength(10);
    expect(screen.queryByRole('button', { name: /Show the other/ })).toBeNull();
  });

  it('passes the folder to the request', async () => {
    getRecentPages.mockResolvedValue(response());
    render(<StreamView folder="house" folderName="House" />);
    await waitFor(() => expect(getRecentPages).toHaveBeenCalled());
    expect(getRecentPages).toHaveBeenCalledWith('tok', expect.objectContaining({ folder: 'house', cursor: null }));
    expect(await screen.findByRole('heading', { level: 1, name: 'No pages in House yet.' })).toBeInTheDocument();
  });

  it('offers "Show earlier pages" after a failed load; the sentinel does not retry, the button does', async () => {
    getRecentPages
      .mockResolvedValueOnce(response({ items: [page()], next_cursor: 'c1', today_count: 1 }))
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(response({ items: [page({ notebook_id: 2, notebook_name: 'Journal' })], next_cursor: null }));
    render(<StreamView folder={null} folderName={null} />);
    await screen.findByText('Oak worktop');
    expect(sentinel.enabled).toBe(true);

    await act(async () => sentinel.trigger?.());
    const retry = await screen.findByRole('button', { name: 'Show earlier pages' });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(sentinel.enabled).toBe(false);
    const calls = getRecentPages.mock.calls.length;
    await act(async () => sentinel.trigger?.());
    expect(getRecentPages).toHaveBeenCalledTimes(calls);

    fireEvent.click(retry);
    expect(await screen.findByRole('link', { name: 'Journal' })).toBeInTheDocument();
    expect(getRecentPages).toHaveBeenCalledTimes(calls + 1);
    expect(screen.queryByRole('button', { name: 'Show earlier pages' })).toBeNull();
  });

  it('shows the error state with a retry when the first window fails', async () => {
    getRecentPages.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(response({ items: [page()], today_count: 1 }));
    render(<StreamView folder={null} folderName={null} />);
    expect(await screen.findByText('The stream couldn’t be loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Oak worktop')).toBeInTheDocument();
  });

  it('says "Show the other notebook" for one hidden notebook, and renders nothing for none', async () => {
    const first_sync: FirstSync = { started_at: at(16, 9), ended_at: at(16, 9), pages: 45, notebooks: Array.from({ length: 9 }, (_, i) => nb(i + 1)) };
    getRecentPages.mockResolvedValue(response({ first_sync, today_count: 45 }));
    const { unmount } = render(<StreamView folder={null} folderName={null} />);
    expect(await screen.findByRole('button', { name: 'Show the other notebook' })).toBeInTheDocument();
    unmount();
    getRecentPages.mockResolvedValue(response({ first_sync: { ...first_sync, notebooks: [] }, today_count: 0 }));
    render(<StreamView folder={null} folderName={null} />);
    await screen.findByText('No pages yet.');
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });
});
