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
  clearOpenTodoCounts,
  OPEN_COUNT_TTL_MS,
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
    act(() => publishOpenTodoCount('house', 3));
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
});
