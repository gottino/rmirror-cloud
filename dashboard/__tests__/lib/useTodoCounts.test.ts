import { createElement, StrictMode, type ReactNode } from 'react';
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const api = vi.hoisted(() => ({ getTodosByPage: vi.fn() }));
vi.mock('../../lib/api', () => api);
const auth = vi.hoisted(() => ({ userId: 'user_1' as string | null, token: 'tok' as string | null }));
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => auth.token, isSignedIn: !!auth.userId, isLoaded: true, userId: auth.userId }),
}));

import {
  useOpenTodoCount,
  publishOpenTodoCount,
  invalidateOpenTodoCounts,
  noteOpenTodoChange,
  clearOpenTodoCounts,
  OPEN_COUNT_TTL_MS,
  OPEN_COUNT_REFETCH_MS,
} from '../../lib/useTodoCounts';

const answer = (open: number) => ({ groups: [], counts: { open, done: 0, pages: 0 }, next_cursor: null });
const flush = () => act(async () => {});

describe('useOpenTodoCount', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    auth.userId = 'user_1';
    auth.token = 'tok';
    clearOpenTodoCounts();
    api.getTodosByPage.mockReset();
    api.getTodosByPage.mockResolvedValue(answer(4));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches the open count once per minute per folder', async () => {
    const a = renderHook(() => useOpenTodoCount(null, true));
    const b = renderHook(() => useOpenTodoCount(null, true));
    expect(a.result.current).toBeNull();
    await flush();
    expect(api.getTodosByPage).toHaveBeenCalledTimes(1);
    expect(api.getTodosByPage).toHaveBeenCalledWith('tok', { status: 'open', folder: null, limit: 1 });
    expect(a.result.current).toBe(4);
    expect(b.result.current).toBe(4);

    // Another page, same minute: nothing new
    a.unmount();
    const c = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    expect(api.getTodosByPage).toHaveBeenCalledTimes(1);
    expect(c.result.current).toBe(4);

    // A folder has its own count
    renderHook(() => useOpenTodoCount('house', true));
    await flush();
    expect(api.getTodosByPage).toHaveBeenCalledTimes(2);
    expect(api.getTodosByPage).toHaveBeenLastCalledWith('tok', { status: 'open', folder: 'house', limit: 1 });

    // After a minute it is stale: a new mount asks again, showing the old number meanwhile
    vi.advanceTimersByTime(OPEN_COUNT_TTL_MS + 1);
    api.getTodosByPage.mockResolvedValue(answer(7));
    const d = renderHook(() => useOpenTodoCount(null, true));
    expect(d.result.current).toBe(4);
    await flush();
    expect(api.getTodosByPage).toHaveBeenCalledTimes(3);
    expect(d.result.current).toBe(7);
  });

  it('shows a published count at once', async () => {
    const { result } = renderHook(() => useOpenTodoCount('house', true));
    await flush();
    api.getTodosByPage.mockClear();
    act(() => publishOpenTodoCount('house', 3, 'user_1'));
    expect(result.current).toBe(3);
    expect(api.getTodosByPage).not.toHaveBeenCalled();
  });

  it('fetches nothing when disabled', async () => {
    const { result } = renderHook(() => useOpenTodoCount(null, false));
    await flush();
    expect(api.getTodosByPage).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it('makes no request without a token, and none without a signed-in user', async () => {
    auth.token = null;
    const a = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    expect(api.getTodosByPage).not.toHaveBeenCalled();
    expect(a.result.current).toBeNull();

    auth.userId = null;
    auth.token = 'tok';
    renderHook(() => useOpenTodoCount(null, true));
    await flush();
    expect(api.getTodosByPage).not.toHaveBeenCalled();
  });

  it('shows no number and no error when the request fails', async () => {
    api.getTodosByPage.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    expect(result.current).toBeNull();
  });

  it('never shows one user\'s number to the next user', async () => {
    const first = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    expect(first.result.current).toBe(4);
    first.unmount();

    auth.userId = 'user_2';
    api.getTodosByPage.mockResolvedValue(answer(9));
    const second = renderHook(() => useOpenTodoCount(null, true));
    expect(second.result.current).toBeNull();
    await flush();
    expect(second.result.current).toBe(9);
  });

  it('asks again after an invalidation, keeping the old number meanwhile', async () => {
    const { result } = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    api.getTodosByPage.mockResolvedValue(answer(3));
    act(() => invalidateOpenTodoCounts());
    expect(result.current).toBe(4);
    await flush();
    expect(api.getTodosByPage).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(3);
  });

  it('drops an answer that was overtaken by an invalidation', async () => {
    let resolveFirst!: (v: unknown) => void;
    api.getTodosByPage.mockReturnValueOnce(new Promise((r) => (resolveFirst = r)));
    api.getTodosByPage.mockResolvedValueOnce(answer(2));
    const { result } = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    act(() => invalidateOpenTodoCounts());
    await flush();
    expect(result.current).toBe(2);
    await act(async () => resolveFirst(answer(99)));
    expect(result.current).toBe(2);
  });

  it('coalesces a burst of ticks into one request and shows the right number throughout', async () => {
    api.getTodosByPage.mockResolvedValue(answer(20));
    const { result } = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    expect(result.current).toBe(20);
    expect(api.getTodosByPage).toHaveBeenCalledTimes(1);

    api.getTodosByPage.mockResolvedValue(answer(10));
    for (let i = 1; i <= 10; i++) {
      act(() => noteOpenTodoChange('user_1', null, -1));
      expect(result.current).toBe(20 - i);
      act(() => {
        vi.advanceTimersByTime(OPEN_COUNT_REFETCH_MS - 100);
      });
    }
    expect(api.getTodosByPage).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(OPEN_COUNT_REFETCH_MS);
    });
    expect(api.getTodosByPage).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(10);
  });

  it('moves the folder viewed and the total, never below zero, and marks others stale', async () => {
    const all = renderHook(() => useOpenTodoCount(null, true));
    const house = renderHook(() => useOpenTodoCount('house', true));
    const work = renderHook(() => useOpenTodoCount('work', true));
    api.getTodosByPage.mockClear();
    act(() => {
      publishOpenTodoCount(null, 1, 'user_1');
      publishOpenTodoCount('house', 1, 'user_1');
      publishOpenTodoCount('work', 5, 'user_1');
    });
    act(() => noteOpenTodoChange('user_1', 'house', -1));
    act(() => noteOpenTodoChange('user_1', 'house', -1));
    expect(all.result.current).toBe(0);
    expect(house.result.current).toBe(0);
    expect(work.result.current).toBe(5);
  });

  it('stops the trailing refetch when the last consumer unmounts', async () => {
    const { unmount } = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    act(() => noteOpenTodoChange('user_1', null, -1));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refetches once when a save is confirmed while the first request is still in flight', async () => {
    let resolveFirst!: (v: unknown) => void;
    api.getTodosByPage.mockReturnValueOnce(new Promise((r) => (resolveFirst = r)));
    api.getTodosByPage.mockResolvedValueOnce(answer(7));
    const { result } = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    act(() => noteOpenTodoChange('user_1', null, -1));
    // The answer was read before the save: it must not be kept as fresh
    await act(async () => resolveFirst(answer(9)));
    // The stale answer is dropped and a new request goes out at once
    expect(api.getTodosByPage).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(7);
  });

  it('ignores a change that belongs to another owner', async () => {
    const { result } = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    act(() => noteOpenTodoChange('user_2', null, -1));
    act(() => noteOpenTodoChange(null, null, -1));
    expect(result.current).toBe(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('writes nothing for a publish without an owner, or before anyone is known', async () => {
    act(() => publishOpenTodoCount('house', 3, null));
    const { result } = renderHook(() => useOpenTodoCount('house', false));
    expect(result.current).toBeNull();

    // Published before any consumer mounted, with its owner: kept for that owner
    act(() => publishOpenTodoCount('house', 3, 'user_1'));
    expect(result.current).toBe(3);
  });

  it('never shows a number published for another user, and clears when the owner changes', async () => {
    const a = renderHook(() => useOpenTodoCount('house', false));
    act(() => publishOpenTodoCount('house', 3, 'user_1'));
    expect(a.result.current).toBe(3);

    act(() => publishOpenTodoCount('house', 8, 'user_2'));
    expect(a.result.current).toBeNull();
    // and user_1's earlier number is gone from the cache too
    act(() => publishOpenTodoCount('other', 1, 'user_2'));
    expect(a.result.current).toBeNull();
  });

  it('after sign-out the cache is empty and a publish without a user writes nothing', async () => {
    const a = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    expect(a.result.current).toBe(4);
    a.unmount();

    auth.userId = null;
    const out = renderHook(() => useOpenTodoCount(null, true));
    await flush();
    expect(out.result.current).toBeNull();
    act(() => publishOpenTodoCount(null, 6, null));
    auth.userId = 'user_1';
    api.getTodosByPage.mockClear();
    const again = renderHook(() => useOpenTodoCount(null, false));
    expect(again.result.current).toBeNull();
    expect(api.getTodosByPage).not.toHaveBeenCalled();
  });

  it('sends one request under StrictMode', async () => {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);
    const { result } = renderHook(() => useOpenTodoCount(null, true), { wrapper });
    await flush();
    expect(api.getTodosByPage).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(4);
  });
});
