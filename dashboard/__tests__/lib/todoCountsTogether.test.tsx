import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { TodoPageGroup, TodosByPageResponse } from '../../lib/api';

// Real hooks and the real count store together; only the network and Clerk are faked
const api = vi.hoisted(() => ({ getTodosByPage: vi.fn() }));
vi.mock('../../lib/api', () => api);
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'tok', isSignedIn: true, isLoaded: true, userId: 'user_1' }),
}));

import { useTodos } from '../../lib/useTodos';
import { useOpenTodoCount, clearOpenTodoCounts, OPEN_COUNT_REFETCH_MS } from '../../lib/useTodoCounts';

const N = 8;
const flush = () => act(async () => {});
const g = (todos: number[]): TodoPageGroup => ({
  notebook_id: 1, notebook_uuid: 'nb', notebook_name: 'N', full_path: null, page_id: 1, page_number: 1,
  title: null, written_on: null, last_todo_at: '2026-01-01T00:00:00Z', sent_to: [],
  todos: todos.map((id) => ({ id, text: `t${id}`, completed: false })),
});
/** The server's view: `done` todos are ticked. */
let done = 0;
const serverAnswer = (): TodosByPageResponse => ({
  groups: [g([1, 2, 3, 4, 5, 6, 7, 8])],
  counts: { open: N - done, done, pages: 1 },
  next_cursor: null,
});

describe('sidebar count with the real hooks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearOpenTodoCounts();
    done = 0;
    api.getTodosByPage.mockReset();
    api.getTodosByPage.mockImplementation(async () => serverAnswer());
  });
  afterEach(() => { vi.useRealTimers(); });

  function setup() {
    const save = vi.fn(async () => { done += 1; return {}; });
    const fetchTodos = async () => serverAnswer();
    const both = renderHook(() => ({
      todos: useTodos('open:all', fetchTodos, save),
      sidebar: useOpenTodoCount(null, true),
    }));
    return both;
  }

  it('moves from N to N-1 exactly once and stays there through the trailing refetch', async () => {
    const { result } = setup();
    await flush();
    expect(result.current.sidebar).toBe(N);
    const seen: (number | null)[] = [];
    act(() => result.current.todos.tick(1, true));
    await flush();
    seen.push(result.current.sidebar);
    await act(async () => { vi.advanceTimersByTime(OPEN_COUNT_REFETCH_MS + 10); });
    await flush();
    seen.push(result.current.sidebar);
    expect(seen).toEqual([N - 1, N - 1]);
  });

  it('a burst of five ticks ends at N-5 with no dip below', async () => {
    const { result } = setup();
    await flush();
    const seen: (number | null)[] = [];
    for (let id = 1; id <= 5; id++) {
      act(() => result.current.todos.tick(id, true));
      await flush();
      seen.push(result.current.sidebar);
    }
    await act(async () => { vi.advanceTimersByTime(OPEN_COUNT_REFETCH_MS + 10); });
    await flush();
    seen.push(result.current.sidebar);
    expect(seen).toEqual([7, 6, 5, 4, 3, 3]);
    expect(Math.min(...(seen as number[]))).toBe(N - 5);
  });
});
