import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import type { FirstSync, RecentPage, RecentPagesResponse } from '../../lib/api';
import { useRecentPages, type FetchRecentWindow } from '../../lib/useRecentPages';

function makePage(id: number): RecentPage {
  return {
    id,
    page_number: id,
    notebook_id: 1,
    notebook_uuid: 'nb-1',
    notebook_name: 'Notebook',
    full_path: null,
    ocr_status: 'completed',
    ocr_text: `text ${id}`,
    title: null,
    written_on: null,
    sent_to: [],
    has_pdf: true,
    arrived_at: '2026-11-13T10:00:00Z',
  } as RecentPage;
}

function windowOf(
  ids: number[],
  next: string | null,
  extra: Partial<RecentPagesResponse> = {}
): RecentPagesResponse {
  return { items: ids.map(makePage), next_cursor: next, today_count: null, first_sync: null, ...extra };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useRecentPages', () => {
  it('loads the first window and follows next_cursor', async () => {
    const fetchWindow = vi.fn<FetchRecentWindow>(async (cursor) =>
      cursor === null ? windowOf([3, 2], 'c1') : windowOf([1], null)
    );
    const { result } = renderHook(() => useRecentPages('all', fetchWindow));

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(fetchWindow).toHaveBeenNthCalledWith(1, null);
    expect(result.current.items.map((p) => p.id)).toEqual([3, 2]);
    expect(result.current.hasMore).toBe(true);

    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchWindow).toHaveBeenNthCalledWith(2, 'c1');
    expect(result.current.items.map((p) => p.id)).toEqual([3, 2, 1]);
    expect(result.current.hasMore).toBe(false);

    await act(async () => {
      expect(await result.current.loadMore()).toBe(false);
    });
    expect(fetchWindow).toHaveBeenCalledTimes(2);
  });

  it('does nothing while the key is null', async () => {
    const fetchWindow = vi.fn<FetchRecentWindow>(async () => windowOf([1], null));
    const { result } = renderHook(() => useRecentPages(null, fetchWindow));
    await act(async () => {
      expect(await result.current.loadMore()).toBe(false);
    });
    expect(fetchWindow).not.toHaveBeenCalled();
    expect(result.current.loaded).toBe(false);
  });

  it('drops items it already has', async () => {
    const fetchWindow = vi.fn<FetchRecentWindow>(async (cursor) =>
      cursor === null ? windowOf([6, 5], 'c1') : windowOf([5, 4], null)
    );
    const { result } = renderHook(() => useRecentPages('all', fetchWindow));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await act(async () => {
      await result.current.loadMore();
    });
    expect(result.current.items.map((p) => p.id)).toEqual([6, 5, 4]);
  });

  it('resets when the folder changes and ignores the old response', async () => {
    const slow = deferred<RecentPagesResponse>();
    const fetchWindow = vi.fn<FetchRecentWindow>((cursor) => {
      void cursor;
      return fetchWindow.mock.calls.length === 1
        ? slow.promise
        : Promise.resolve(windowOf([20], null, { today_count: 1 }));
    });
    const { result, rerender } = renderHook(({ k }) => useRecentPages(k, fetchWindow), {
      initialProps: { k: 'a' },
    });
    expect(result.current.loading).toBe(true);

    rerender({ k: 'b' });
    await waitFor(() => expect(result.current.items.map((p) => p.id)).toEqual([20]));

    await act(async () => {
      slow.resolve(windowOf([10, 11], 'old', { today_count: 9 }));
      await slow.promise;
    });
    expect(result.current.items.map((p) => p.id)).toEqual([20]);
    expect(result.current.todayCount).toBe(1);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.loading).toBe(false);
  });

  it('drops the old items at once when the key changes', async () => {
    const hold = deferred<RecentPagesResponse>();
    const fetchWindow = vi.fn<FetchRecentWindow>((cursor) =>
      fetchWindow.mock.calls.length === 1 ? Promise.resolve(windowOf([1], null)) : (void cursor, hold.promise)
    );
    const { result, rerender } = renderHook(({ k }) => useRecentPages(k, fetchWindow), {
      initialProps: { k: 'a' },
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    rerender({ k: 'b' });
    expect(result.current.items).toEqual([]);
    expect(result.current.loaded).toBe(false);
    expect(result.current.loading).toBe(true);
  });

  it('keeps items and reports the error when a window fails', async () => {
    const fetchWindow = vi.fn<FetchRecentWindow>(async (cursor) => {
      if (cursor === null) return windowOf([2, 1], 'c1');
      throw new Error('boom');
    });
    const { result } = renderHook(() => useRecentPages('all', fetchWindow));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await act(async () => {
      expect(await result.current.loadMore()).toBe(false);
    });
    expect(result.current.error).toBe('boom');
    expect(result.current.items.map((p) => p.id)).toEqual([2, 1]);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.loading).toBe(false);
  });

  it('keeps the first window’s todayCount and firstSync', async () => {
    const firstSync = { started_at: 'a', ended_at: 'b', pages: 1, notebooks: [] } as FirstSync;
    const fetchWindow = vi.fn<FetchRecentWindow>(async (cursor) =>
      cursor === null
        ? windowOf([2], 'c1', { today_count: 4, first_sync: firstSync })
        : windowOf([1], null, { today_count: null })
    );
    const { result } = renderHook(() => useRecentPages('all', fetchWindow));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await act(async () => {
      await result.current.loadMore();
    });
    expect(result.current.todayCount).toBe(4);
    expect(result.current.firstSync).toBe(firstSync);
  });

  it('does not fetch the same cursor twice for concurrent loadMore calls', async () => {
    const second = deferred<RecentPagesResponse>();
    const fetchWindow = vi.fn<FetchRecentWindow>((cursor) =>
      cursor === null ? Promise.resolve(windowOf([2], 'c1')) : second.promise
    );
    const { result } = renderHook(() => useRecentPages('all', fetchWindow));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let a!: Promise<boolean>;
    let b!: Promise<boolean>;
    act(() => {
      a = result.current.loadMore();
      b = result.current.loadMore();
    });
    expect(fetchWindow).toHaveBeenCalledTimes(2);
    await act(async () => {
      second.resolve(windowOf([1], null));
      await Promise.all([a, b]);
    });
    expect(fetchWindow.mock.calls.filter(([c]) => c === 'c1')).toHaveLength(1);
    expect(result.current.items.map((p) => p.id)).toEqual([2, 1]);
  });

  it('does not set state after unmount', async () => {
    const hold = deferred<RecentPagesResponse>();
    const fetchWindow = vi.fn<FetchRecentWindow>(() => hold.promise);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useRecentPages('all', fetchWindow));
    expect(result.current.loading).toBe(true);
    unmount();
    await act(async () => {
      hold.resolve(windowOf([1], null));
      await hold.promise;
    });
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('reports loading on the very first render, not an idle unloaded frame', async () => {
    const seen: { loading: boolean; loaded: boolean }[] = [];
    const fetchWindow = vi.fn<FetchRecentWindow>(async () => windowOf([1], null));
    const { result } = renderHook(() => {
      const r = useRecentPages('all', fetchWindow);
      seen.push({ loading: r.loading, loaded: r.loaded });
      return r;
    });
    expect(seen[0]).toEqual({ loading: true, loaded: false });
    expect(seen.some((v) => !v.loading && !v.loaded)).toBe(false);
    await waitFor(() => expect(result.current.loaded).toBe(true));
  });
});
