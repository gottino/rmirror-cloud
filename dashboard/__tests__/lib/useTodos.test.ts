import { createElement, StrictMode, type ReactNode } from 'react';
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { TodoCounts, TodoPageGroup, TodosByPageResponse } from '../../lib/api';

const counts = vi.hoisted(() => ({ note: vi.fn(), publish: vi.fn() }));
vi.mock('../../lib/useTodoCounts', () => ({
  noteOpenTodoChange: counts.note,
  publishOpenTodoCount: counts.publish,
  useCountOwner: () => 'user_1',
}));

import { useTodos, REFRESH_MS, SAVE_TIMEOUT_MS, type FetchTodos, type SaveTick } from '../../lib/useTodos';

const FAIL_TEXT = 'Couldn’t save that. The box is back as it was.';

function group(pageId: number, todos: { id: number; completed?: boolean }[]): TodoPageGroup {
  return {
    notebook_id: 1,
    notebook_uuid: 'nb',
    notebook_name: 'Notebook',
    full_path: null,
    page_id: pageId,
    page_number: pageId,
    title: null,
    written_on: null,
    last_todo_at: '2026-01-01T00:00:00Z',
    todos: todos.map((t) => ({ id: t.id, text: `todo ${t.id}`, completed: t.completed ?? false })),
    sent_to: [],
  };
}

const COUNTS: TodoCounts = { open: 3, done: 1, pages: 2 };

function response(groups: TodoPageGroup[], next: string | null = null, c: TodoCounts = COUNTS): TodosByPageResponse {
  return { groups, counts: c, next_cursor: next };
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

const flush = () => act(async () => {});

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}

describe('useTodos', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('loads the first window and appends on loadMore without repeats', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }]), group(2, [{ id: 2 }])], 'c1'))
      .mockResolvedValueOnce(response([group(2, [{ id: 2 }]), group(3, [{ id: 3 }])], null));
    const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>();
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    expect(result.current.loading).toBe(true);
    await flush();

    expect(fetchTodos).toHaveBeenCalledTimes(1);
    expect(fetchTodos.mock.calls[0][0]).toEqual({ cursor: null, limit: 30 });
    expect(result.current.groups.map((g) => g.page_id)).toEqual([1, 2]);
    expect(result.current.counts).toEqual(COUNTS);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.loading).toBe(false);

    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchTodos.mock.calls[1][0]).toEqual({ cursor: 'c1', limit: 30 });
    expect(result.current.groups.map((g) => g.page_id)).toEqual([1, 2, 3]);
    expect(result.current.hasMore).toBe(false);
  });

  it('makes no request while the key is null, and one when it appears', async () => {
    const fetchTodos = vi.fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>().mockResolvedValue(response([]));
    const save = vi.fn();
    const { result, rerender } = renderHook(({ k }: { k: string | null }) => useTodos(k, fetchTodos, save), {
      initialProps: { k: null as string | null },
    });
    await flush();
    await act(async () => {
      await result.current.loadMore();
      vi.advanceTimersByTime(REFRESH_MS * 2);
    });
    expect(fetchTodos).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);

    rerender({ k: 'open:all' });
    await flush();
    expect(fetchTodos).toHaveBeenCalledTimes(1);
  });

  it('does not run loadMore twice at once', async () => {
    const first = response([group(1, [{ id: 1 }])], 'c1');
    const more = deferred<TodosByPageResponse>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(first)
      .mockReturnValueOnce(more.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, vi.fn()));
    await flush();

    let a!: Promise<void>;
    let b!: Promise<void>;
    act(() => {
      a = result.current.loadMore();
      b = result.current.loadMore();
    });
    expect(fetchTodos).toHaveBeenCalledTimes(2);
    await act(async () => {
      more.resolve(response([group(2, [{ id: 2 }])]));
      await Promise.all([a, b]);
    });
    expect(result.current.groups.map((g) => g.page_id)).toEqual([1, 2]);
  });

  it('ticks at once and keeps the todo visible', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }, { id: 2 }])]));
    const saving = deferred<unknown>();
    const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockReturnValue(saving.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();

    act(() => result.current.tick(1, true));
    expect(save).toHaveBeenCalledWith(1, true, expect.any(AbortSignal));
    expect(result.current.groups[0].todos[0].completed).toBe(true);
    expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 2 });
    expect(result.current.sticky.has(1)).toBe(true);

    await act(async () => saving.resolve({}));
    expect(result.current.groups[0].todos[0].completed).toBe(true);
    expect(result.current.tickError).toBeNull();
    expect(counts.note).toHaveBeenCalledWith('user_1', null, -1);
    // The list is not refetched after a tick
    expect(fetchTodos).toHaveBeenCalledTimes(1);
  });

  it('rolls back and says so when saving fails', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const saving = deferred<unknown>();
    const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockReturnValue(saving.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();
    const before = result.current.groups;

    act(() => result.current.tick(1, true));
    await act(async () => saving.reject(new Error('boom')));

    expect(result.current.groups[0].todos[0].completed).toBe(false);
    expect(result.current.groups).toEqual(before);
    expect(result.current.counts).toEqual(COUNTS);
    expect(result.current.sticky.has(1)).toBe(false);
    expect(result.current.tickError).toBe(FAIL_TEXT);

    // The next tick clears the message
    save.mockResolvedValue({});
    act(() => result.current.tick(1, true));
    expect(result.current.tickError).toBeNull();
    await flush();
  });

  it('treats a save that never answers as failed after the timeout, with rollback', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();

    act(() => result.current.tick(1, true));
    expect(result.current.groups[0].todos[0].completed).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(SAVE_TIMEOUT_MS - 1);
    });
    expect(result.current.tickError).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.tickError).toBe(FAIL_TEXT);
    expect(result.current.groups[0].todos[0].completed).toBe(false);
    expect(counts.note).not.toHaveBeenCalled();
  });

  it('gives the sidebar only what the server returned, never an optimistic number', async () => {
    counts.publish.mockClear();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const saving = deferred<unknown>();
    const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockReturnValue(saving.promise);
    const { result } = renderHook(() => useTodos('open:house', fetchTodos, save));
    await flush();
    expect(counts.publish).toHaveBeenCalledTimes(1);
    expect(counts.publish).toHaveBeenLastCalledWith('house', COUNTS.open, 'user_1');

    act(() => result.current.tick(1, true));
    expect(result.current.counts?.open).toBe(COUNTS.open - 1);
    expect(counts.publish).toHaveBeenCalledTimes(1);
  });

  describe('a save that times out', () => {
    const open = (id: number, completed: boolean) => group(1, [{ id, completed }]);
    const setup = (second: Promise<TodosByPageResponse> | TodosByPageResponse) => {
      const fetchTodos = vi
        .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
        .mockResolvedValueOnce(response([open(1, false)], null, { open: 3, done: 1, pages: 1 }))
        .mockReturnValueOnce(Promise.resolve(second));
      const signals: AbortSignal[] = [];
      const first = deferred<unknown>();
      const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockImplementation((_i, _c, signal) => {
        signals.push(signal);
        return signals.length === 1 ? new Promise(() => {}) : first.promise;
      });
      const hook = renderHook(() => useTodos('all:all', fetchTodos, save));
      return { fetchTodos, save, signals, first, ...hook };
    };
    const timeOut = async () => {
      await act(async () => {
        vi.advanceTimersByTime(SAVE_TIMEOUT_MS);
      });
    };

    it('aborts the request at 15 seconds, not before', async () => {
      const { result, signals } = setup(response([open(1, false)]));
      await flush();
      act(() => result.current.tick(1, true));
      await act(async () => {
        vi.advanceTimersByTime(SAVE_TIMEOUT_MS - 1);
      });
      expect(signals[0].aborted).toBe(false);
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(signals[0].aborted).toBe(true);
    });

    it('ends ticked, counted and without the error when the server had applied it', async () => {
      counts.publish.mockClear();
      const { result } = setup(response([open(1, true)], null, { open: 2, done: 2, pages: 1 }));
      await flush();
      act(() => result.current.tick(1, true));
      await timeOut();
      await flush();
      expect(result.current.groups[0].todos[0].completed).toBe(true);
      expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 1 });
      expect(result.current.tickError).toBeNull();
      expect(counts.publish).toHaveBeenLastCalledWith(null, 2, 'user_1');
      expect(result.current.lastConfirmed).toBeNull();
    });

    it('ends unticked with the error line when the server had not applied it', async () => {
      const { result } = setup(response([open(1, false)], null, { open: 3, done: 1, pages: 1 }));
      await flush();
      act(() => result.current.tick(1, true));
      await timeOut();
      await flush();
      expect(result.current.groups[0].todos[0].completed).toBe(false);
      expect(result.current.counts).toEqual({ open: 3, done: 1, pages: 1 });
      expect(result.current.tickError).toBe(FAIL_TEXT);
      expect(result.current.lastConfirmed).toBeNull();
    });

    it('queues a re-tick behind the refresh and sends it once, afterwards', async () => {
      const refreshed = deferred<TodosByPageResponse>();
      const { result, save, fetchTodos, first } = setup(refreshed.promise);
      await flush();
      act(() => result.current.tick(1, true));
      await timeOut();
      expect(fetchTodos).toHaveBeenCalledTimes(2); // the refresh is under way
      act(() => result.current.tick(1, true));
      await flush();
      expect(save).toHaveBeenCalledTimes(1); // nothing new has gone out yet
      expect(result.current.groups[0].todos[0].completed).toBe(true);

      await act(async () => refreshed.resolve(response([open(1, false)], null, { open: 3, done: 1, pages: 1 })));
      await flush();
      expect(save).toHaveBeenCalledTimes(2);
      await act(async () => first.resolve({}));
      expect(result.current.groups[0].todos[0].completed).toBe(true);
      expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 1 });
      expect(result.current.lastConfirmed).toEqual({ text: 'todo 1', completed: true });
      expect(save).toHaveBeenCalledTimes(2);
    });

    it('sends nothing more when the refresh shows the re-tick is already the server state', async () => {
      const refreshed = deferred<TodosByPageResponse>();
      const { result, save } = setup(refreshed.promise);
      await flush();
      act(() => result.current.tick(1, true));
      await timeOut();
      act(() => result.current.tick(1, true));
      await act(async () => refreshed.resolve(response([open(1, true)], null, { open: 2, done: 2, pages: 1 })));
      await flush();
      expect(save).toHaveBeenCalledTimes(1);
      expect(result.current.groups[0].todos[0].completed).toBe(true);
      expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 1 });
    });

    it('clears its timer when the save settles and when the hook unmounts', async () => {
      const { result, save, unmount } = setup(response([open(1, false)]));
      await flush();
      const base = vi.getTimerCount();
      save.mockReset();
      const d = deferred<unknown>();
      save.mockReturnValue(d.promise);
      act(() => result.current.tick(1, true));
      expect(vi.getTimerCount()).toBe(base + 1);
      await act(async () => d.resolve({}));
      expect(vi.getTimerCount()).toBe(base);

      const e = deferred<unknown>();
      save.mockReturnValue(e.promise);
      act(() => result.current.tick(1, false));
      expect(vi.getTimerCount()).toBe(base + 1);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('a hold after a timeout covers saves queued before it, and failures of the refresh', () => {
    const one = (completed: boolean) => group(1, [{ id: 1, completed }]);
    function rig(tab = 'all') {
      const refreshed = deferred<TodosByPageResponse>();
      const fetchTodos = vi
        .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
        .mockResolvedValueOnce(response([one(false)], null, { open: 3, done: 1, pages: 1 }))
        .mockReturnValueOnce(refreshed.promise)
        .mockResolvedValue(response([group(9, [{ id: 9 }])]));
      let calls = 0;
      const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockImplementation(() => {
        calls += 1;
        return calls === 1 ? new Promise(() => {}) : Promise.resolve({});
      });
      const hook = renderHook(({ k }) => useTodos(k, fetchTodos, save), { initialProps: { k: `${tab}:all` } });
      return { fetchTodos, save, refreshed, ...hook };
    }
    const timeOut = () =>
      act(async () => {
        vi.advanceTimersByTime(SAVE_TIMEOUT_MS);
      });
    const sent = (save: ReturnType<typeof rig>['save']) => save.mock.calls.map((c) => [c[0], c[1]]);

    it('sends a tick queued before the timeout only after the refresh, and only if it differs', async () => {
      // The server turns out not to have applied the first save: the queued untick equals it
      const a = rig();
      await flush();
      act(() => a.result.current.tick(1, true));
      act(() => a.result.current.tick(1, false));
      await timeOut();
      expect(sent(a.save)).toEqual([[1, true]]); // held until the refresh answers
      await act(async () => a.refreshed.resolve(response([one(false)], null, { open: 3, done: 1, pages: 1 })));
      await flush();
      expect(sent(a.save)).toEqual([[1, true]]);
      expect(a.result.current.groups[0].todos[0].completed).toBe(false);

      // The server had applied it: the queued untick differs and goes out, after the refresh
      const b = rig();
      await flush();
      act(() => b.result.current.tick(1, true));
      act(() => b.result.current.tick(1, false));
      await timeOut();
      expect(sent(b.save)).toEqual([[1, true]]);
      await act(async () => b.refreshed.resolve(response([one(true)], null, { open: 2, done: 2, pages: 1 })));
      await flush();
      expect(sent(b.save)).toEqual([[1, true], [1, false]]);
      expect(b.result.current.groups[0].todos[0].completed).toBe(false);
    });

    it('sends a queued untick when the refresh itself failed, and keeps the error line', async () => {
      const r = rig();
      await flush();
      act(() => r.result.current.tick(1, true));
      await timeOut();
      act(() => r.result.current.tick(1, false));
      await act(async () => r.refreshed.reject(new Error('down')));
      await flush();
      expect(sent(r.save)).toEqual([[1, true], [1, false]]);
    });

    it('keeps the error line after a failed refresh when nothing is queued', async () => {
      const r = rig();
      await flush();
      act(() => r.result.current.tick(1, true));
      await timeOut();
      await act(async () => r.refreshed.reject(new Error('down')));
      await flush();
      expect(r.result.current.tickError).toBe(FAIL_TEXT);
    });

    it('sends nothing for a hold released by a key change', async () => {
      const r = rig();
      await flush();
      act(() => r.result.current.tick(1, true));
      await timeOut();
      act(() => r.result.current.tick(1, false));
      r.rerender({ k: 'all:house' });
      await flush();
      await act(async () => r.refreshed.resolve(response([one(true)])));
      await flush();
      expect(sent(r.save)).toEqual([[1, true]]);
    });

    it('does not guess a todo missing from a capped window: the queued save goes out', async () => {
      const r = rig('open');
      await flush();
      act(() => r.result.current.tick(1, true));
      await timeOut();
      act(() => r.result.current.tick(1, false));
      // Not in the window, and more pages exist: "done" would be a guess
      await act(async () => r.refreshed.resolve(response([group(9, [{ id: 9 }])], 'next', { open: 3, done: 1, pages: 2 })));
      await flush();
      expect(sent(r.save)).toEqual([[1, true], [1, false]]);
    });

    it('does not guess a todo missing from a capped window on the All tab: the queued save goes out', async () => {
      const r = rig('all');
      await flush();
      act(() => r.result.current.tick(1, true));
      await timeOut();
      // Equal to the stale confirmed value (open), while the server may hold it done
      act(() => r.result.current.tick(1, false));
      await act(async () => r.refreshed.resolve(response([group(9, [{ id: 9 }])], 'next', { open: 3, done: 1, pages: 2 })));
      await flush();
      expect(sent(r.save)).toEqual([[1, true], [1, false]]);
    });

    it('treats a todo missing from a full All window as unknown: the queued save goes out', async () => {
      const r = rig('all');
      await flush();
      act(() => r.result.current.tick(1, true));
      await timeOut();
      act(() => r.result.current.tick(1, false));
      await act(async () => r.refreshed.resolve(response([group(9, [{ id: 9 }])], null, { open: 1, done: 0, pages: 1 })));
      await flush();
      expect(sent(r.save)).toEqual([[1, true], [1, false]]);
    });
  });

  describe('the confirmed tick', () => {
    it('is exposed with the text from tick time only once the save is confirmed', async () => {
      const fetchTodos = vi
        .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
        .mockResolvedValue(response([group(1, [{ id: 1 }])]));
      const saving = deferred<unknown>();
      const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockReturnValue(saving.promise);
      const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
      await flush();
      act(() => result.current.tick(1, true));
      expect(result.current.lastConfirmed).toBeNull();
      // The list changes under it (the group is gone) before the save answers
      fetchTodos.mockResolvedValue(response([group(2, [{ id: 2 }])]));
      await act(async () => saving.resolve({}));
      expect(result.current.lastConfirmed).toEqual({ text: 'todo 1', completed: true });
    });

    it('is not set by a failed save', async () => {
      const fetchTodos = vi
        .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
        .mockResolvedValue(response([group(1, [{ id: 1 }])]));
      const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockRejectedValue(new Error('no'));
      const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
      await flush();
      act(() => result.current.tick(1, true));
      await flush();
      expect(result.current.lastConfirmed).toBeNull();
    });
  });

  it('settles on the last intent when the same todo is ticked twice', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const first = deferred<unknown>();
    const save = vi.fn<Parameters<SaveTick>, ReturnType<SaveTick>>().mockReturnValueOnce(first.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();

    act(() => result.current.tick(1, true));
    act(() => result.current.tick(1, false));
    expect(result.current.groups[0].todos[0].completed).toBe(false);
    expect(result.current.counts).toEqual(COUNTS);

    // The first save fails after the second was asked for: the last intent stands, and the
    // server already has what the second asks for, so nothing more is sent
    await act(async () => first.reject(new Error('late')));
    expect(result.current.groups[0].todos[0].completed).toBe(false);
    expect(result.current.counts).toEqual(COUNTS);
    expect(result.current.tickError).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('sends the saves of one todo in order, and skips intents that were replaced while waiting', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const d1 = deferred<unknown>();
    const d2 = deferred<unknown>();
    const save = vi
      .fn<Parameters<SaveTick>, ReturnType<SaveTick>>()
      .mockReturnValueOnce(d1.promise)
      .mockReturnValueOnce(d2.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();

    act(() => result.current.tick(1, true));
    act(() => result.current.tick(1, false));
    act(() => result.current.tick(1, true));
    act(() => result.current.tick(1, false));
    expect(save.mock.calls.map((c) => c.slice(0, 2))).toEqual([[1, true]]); // the rest wait for the first
    await act(async () => d1.resolve({}));
    // Only the newest intent is sent after it
    expect(save.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      [1, true],
      [1, false],
    ]);
    await act(async () => d2.resolve({}));
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.groups[0].todos[0].completed).toBe(false);
    expect(result.current.counts).toEqual(COUNTS);
    expect(counts.note.mock.calls).toEqual([
      ['user_1', null, -1],
      ['user_1', null, 1],
    ]);
  });

  it('goes back to the saved state when the last of two ticks fails', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    const save = vi
      .fn<Parameters<SaveTick>, ReturnType<SaveTick>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();

    act(() => result.current.tick(1, true));
    act(() => result.current.tick(1, false));
    await act(async () => first.resolve({})); // the server now has it ticked
    await act(async () => second.reject(new Error('nope'))); // unticking failed
    expect(result.current.groups[0].todos[0].completed).toBe(true);
    expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 2 });
    expect(result.current.tickError).toBe(FAIL_TEXT);
  });

  it('refreshes every 20 seconds while visible, not while hidden', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    renderHook(() => useTodos('open:all', fetchTodos, vi.fn()));
    await flush();
    expect(fetchTodos).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(REFRESH_MS);
    });
    expect(fetchTodos).toHaveBeenCalledTimes(2);
    expect(fetchTodos.mock.calls[1][0]).toEqual({ cursor: null, limit: 30 });

    setVisibility('hidden');
    await act(async () => {
      vi.advanceTimersByTime(REFRESH_MS * 3);
    });
    expect(fetchTodos).toHaveBeenCalledTimes(2);
  });

  it('refreshes on window focus', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    renderHook(() => useTodos('open:all', fetchTodos, vi.fn()));
    await flush();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(fetchTodos).toHaveBeenCalledTimes(2);
  });

  it('asks for as many todos as are shown, up to 100, and replaces the list', async () => {
    const many = Array.from({ length: 45 }, (_, i) => group(i + 1, [{ id: i + 1 }]));
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response(many.slice(0, 30), 'c1'))
      .mockResolvedValueOnce(response(many.slice(30), null))
      .mockResolvedValueOnce(response(many.slice(0, 45), null, { open: 45, done: 0, pages: 45 }));
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, vi.fn()));
    await flush();
    await act(async () => {
      await result.current.loadMore();
    });
    expect(result.current.groups).toHaveLength(45);
    await act(async () => {
      vi.advanceTimersByTime(REFRESH_MS);
    });
    expect(fetchTodos.mock.calls[2][0]).toEqual({ cursor: null, limit: 45 });
    expect(result.current.counts).toEqual({ open: 45, done: 0, pages: 45 });
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps a todo ticked here in the open tab through a refresh', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }, { id: 2 }])]))
      .mockResolvedValueOnce(response([group(1, [{ id: 2 }])], null, { open: 1, done: 3, pages: 2 }));
    const save = vi.fn().mockResolvedValue({});
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();
    act(() => result.current.tick(1, true));
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(REFRESH_MS);
    });
    expect(result.current.groups[0].todos.map((t) => t.id)).toEqual([1, 2]);
    expect(result.current.counts).toEqual({ open: 1, done: 3, pages: 2 });
  });

  it('replaces the list as is in the done tab', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1, completed: true }, { id: 2, completed: true }])]))
      .mockResolvedValueOnce(response([group(1, [{ id: 2, completed: true }])]));
    const save = vi.fn().mockResolvedValue({});
    const { result } = renderHook(() => useTodos('done:all', fetchTodos, save));
    await flush();
    act(() => result.current.tick(1, false));
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(REFRESH_MS);
    });
    expect(result.current.groups[0].todos.map((t) => t.id)).toEqual([2]);
  });

  it('drops a refresh that left before a tick', async () => {
    const slow = deferred<TodosByPageResponse>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])]))
      .mockReturnValueOnce(slow.promise);
    const save = vi.fn().mockResolvedValue({});
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();

    await act(async () => {
      vi.advanceTimersByTime(REFRESH_MS); // refresh leaves
    });
    expect(fetchTodos).toHaveBeenCalledTimes(2);
    act(() => result.current.tick(1, true));
    await flush(); // the save has settled too
    await act(async () => slow.resolve(response([group(1, [{ id: 1 }])]))); // old state

    expect(result.current.groups[0].todos[0].completed).toBe(true);
    expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 2 });
  });

  it('drops a refresh that lands while a tick is still being saved', async () => {
    const saving = deferred<unknown>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])]))
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])])); // the old state, from before the save
    const save = vi.fn().mockReturnValue(saving.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();
    act(() => result.current.tick(1, true));
    await act(async () => {
      window.dispatchEvent(new Event('focus')); // refresh starts after the tick, while the save is pending
    });
    expect(fetchTodos).toHaveBeenCalledTimes(2);
    expect(result.current.groups[0].todos[0].completed).toBe(true);
    expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 2 });
    await act(async () => saving.resolve({}));
  });

  it('ignores responses that arrive after the tab changed', async () => {
    const slow = deferred<TodosByPageResponse>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(response([group(9, [{ id: 9, completed: true }])]));
    const { result, rerender } = renderHook(({ k }) => useTodos(k, fetchTodos, vi.fn()), {
      initialProps: { k: 'open:all' },
    });
    rerender({ k: 'done:all' });
    await flush();
    await act(async () => slow.resolve(response([group(1, [{ id: 1 }])])));
    expect(result.current.groups.map((g) => g.page_id)).toEqual([9]);
  });

  it('cannot append a page from the previous tab', async () => {
    const more = deferred<TodosByPageResponse>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])], 'c1'))
      .mockReturnValueOnce(more.promise)
      .mockResolvedValueOnce(response([group(9, [{ id: 9, completed: true }])]));
    const { result, rerender } = renderHook(({ k }) => useTodos(k, fetchTodos, vi.fn()), {
      initialProps: { k: 'open:all' },
    });
    await flush();
    act(() => {
      void result.current.loadMore();
    });
    rerender({ k: 'done:all' });
    await flush();
    await act(async () => more.resolve(response([group(2, [{ id: 2 }])])));
    expect(result.current.groups.map((g) => g.page_id)).toEqual([9]);
  });

  it('resets when the tab or folder changes', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])], 'c1'));
    const save = vi.fn().mockResolvedValue({});
    const { result, rerender } = renderHook(({ k }) => useTodos(k, fetchTodos, save), {
      initialProps: { k: 'open:all' },
    });
    await flush();
    act(() => result.current.tick(1, true));
    await flush();
    expect(result.current.sticky.size).toBe(1);

    rerender({ k: 'open:house' });
    // No stale rows for the new key, not even for one render
    expect(result.current.groups).toEqual([]);
    expect(result.current.sticky.size).toBe(0);
    expect(result.current.loading).toBe(true);
    await flush();
    const last = fetchTodos.mock.calls[fetchTodos.mock.calls.length - 1][0];
    expect(last).toEqual({ cursor: null, limit: 30 });
    expect(result.current.sticky.size).toBe(0);
  });

  it('reports a failed load and clears the error when a new request starts', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])]));
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, vi.fn()));
    await flush();
    expect(result.current.error).toBe('offline');
    expect(result.current.loading).toBe(false);

    let p!: Promise<void>;
    act(() => {
      p = result.current.loadMore();
    });
    expect(result.current.error).toBeNull();
    await act(async () => p);
    expect(result.current.groups).toHaveLength(1);
  });

  it('removes its timer and listeners on unmount, and drops what is still on its way', async () => {
    const slow = deferred<TodosByPageResponse>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])]))
      .mockReturnValueOnce(slow.promise);
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderHook(() => useTodos('open:all', fetchTodos, vi.fn()));
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(REFRESH_MS);
    });
    unmount();
    expect(remove).toHaveBeenCalledWith('focus', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
    const signal = fetchTodos.mock.calls[1][1];
    expect(signal.aborted).toBe(true);
    await act(async () => slow.resolve(response([])));
    window.dispatchEvent(new Event('focus'));
    expect(fetchTodos).toHaveBeenCalledTimes(2);
  });

  it('does not report a save that failed after unmount', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const saving = deferred<unknown>();
    const save = vi.fn().mockReturnValue(saving.promise);
    const { result, unmount } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();
    act(() => result.current.tick(1, true));
    unmount();
    await act(async () => saving.reject(new Error('x')));
    expect(counts.note).not.toHaveBeenCalled();
  });

  it('keeps the ticked counts when a load-more answer left before the tick', async () => {
    const more = deferred<TodosByPageResponse>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])], 'c1'))
      .mockReturnValueOnce(more.promise);
    const save = vi.fn().mockResolvedValue({});
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();
    act(() => {
      void result.current.loadMore();
    });
    act(() => result.current.tick(1, true));
    await flush();
    await act(async () => more.resolve(response([group(2, [{ id: 2 }])], null, COUNTS)));
    expect(result.current.groups.map((g) => g.page_id)).toEqual([1, 2]);
    expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 2 });
  });

  it('keeps the ticked counts when a load-more answer left while a save was pending', async () => {
    const more = deferred<TodosByPageResponse>();
    const saving = deferred<unknown>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])], 'c1'))
      .mockReturnValueOnce(more.promise);
    const save = vi.fn().mockReturnValue(saving.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();
    act(() => result.current.tick(1, true));
    act(() => {
      void result.current.loadMore();
    });
    await act(async () => saving.resolve({}));
    await act(async () => more.resolve(response([group(2, [{ id: 2 }])], null, COUNTS)));
    expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 2 });
  });

  it('drops a refresh that left while a save was pending even if it lands after the save', async () => {
    const slow = deferred<TodosByPageResponse>();
    const saving = deferred<unknown>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])]))
      .mockReturnValueOnce(slow.promise);
    const save = vi.fn().mockReturnValue(saving.promise);
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();
    act(() => result.current.tick(1, true));
    await act(async () => {
      window.dispatchEvent(new Event('focus')); // starts while the save is pending
    });
    await act(async () => saving.resolve({}));
    await act(async () => slow.resolve(response([group(1, [{ id: 1 }])]))); // older than the save
    expect(result.current.groups[0].todos[0].completed).toBe(true);
    expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 2 });
  });

  it('rolls back only the todo whose save failed', async () => {
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }, { id: 2 }])]));
    const save = vi
      .fn<Parameters<SaveTick>, ReturnType<SaveTick>>()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('no'));
    const { result } = renderHook(() => useTodos('open:all', fetchTodos, save));
    await flush();
    act(() => {
      result.current.tick(1, true);
      result.current.tick(2, true);
    });
    await flush();
    const [one, two] = result.current.groups[0].todos;
    expect(one.completed).toBe(true);
    expect(two.completed).toBe(false);
    expect(result.current.counts).toEqual({ open: 2, done: 2, pages: 2 });
    expect(result.current.tickError).toBe(FAIL_TEXT);
    expect(result.current.tickErrorText).toBe('todo 2');
    expect(result.current.sticky.has(1)).toBe(true);
    expect(result.current.sticky.has(2)).toBe(false);
    expect(counts.note).toHaveBeenCalledTimes(1);
  });

  it('does not touch the new tab when a save fails after the tab changed', async () => {
    const saving = deferred<unknown>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])]))
      .mockResolvedValueOnce(response([group(1, [{ id: 1 }])], null, { open: 7, done: 0, pages: 1 }));
    const save = vi.fn().mockReturnValue(saving.promise);
    const { result, rerender } = renderHook(({ k }) => useTodos(k, fetchTodos, save), {
      initialProps: { k: 'open:all' },
    });
    await flush();
    act(() => result.current.tick(1, true));
    rerender({ k: 'open:house' });
    await flush();
    await act(async () => saving.reject(new Error('x')));
    expect(result.current.tickError).toBeNull();
    expect(result.current.groups[0].todos[0].completed).toBe(false);
    expect(result.current.counts).toEqual({ open: 7, done: 0, pages: 1 });
    // The sidebar count never moved: nothing was saved
    expect(counts.note).not.toHaveBeenCalled();
  });

  it('still updates the open count when a save succeeds after the tab changed or the screen left', async () => {
    const saving = deferred<unknown>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const save = vi.fn().mockReturnValue(saving.promise);
    const { result, rerender, unmount } = renderHook(({ k }) => useTodos(k, fetchTodos, save), {
      initialProps: { k: 'open:house' },
    });
    await flush();
    act(() => result.current.tick(1, true));
    rerender({ k: 'done:house' });
    unmount();
    await act(async () => saving.resolve({}));
    expect(counts.note).toHaveBeenCalledWith('user_1', 'house', -1);
  });

  it('puts an unticked todo back in the done tab when the save fails', async () => {
    const saving = deferred<unknown>();
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1, completed: true }])], null, { open: 0, done: 1, pages: 1 }));
    const save = vi.fn().mockReturnValue(saving.promise);
    const { result } = renderHook(() => useTodos('done:all', fetchTodos, save));
    await flush();
    act(() => result.current.tick(1, false));
    expect(result.current.counts).toEqual({ open: 1, done: 0, pages: 1 });
    await act(async () => saving.reject(new Error('x')));
    expect(result.current.groups[0].todos[0].completed).toBe(true);
    expect(result.current.counts).toEqual({ open: 0, done: 1, pages: 1 });
    expect(result.current.tickError).toBe(FAIL_TEXT);
  });

  it('works under StrictMode: loads, ticks, and cleans up', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);
    const fetchTodos = vi
      .fn<Parameters<FetchTodos>, ReturnType<FetchTodos>>()
      .mockResolvedValue(response([group(1, [{ id: 1 }])]));
    const save = vi.fn().mockResolvedValue({});
    const { result, unmount } = renderHook(() => useTodos('open:all', fetchTodos, save), { wrapper });
    await flush();
    expect(result.current.groups).toHaveLength(1);
    expect(result.current.loading).toBe(false);
    act(() => result.current.tick(1, true));
    await flush();
    expect(result.current.groups[0].todos[0].completed).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
