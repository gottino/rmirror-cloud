import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const api = vi.hoisted(() => ({
  getIntegrations: vi.fn(),
  getObsidianStatus: vi.fn(),
  getTodoistStatus: vi.fn(),
}));
vi.mock('../../lib/api', () => api);
const auth = vi.hoisted(() => ({ userId: 'user_1' as string | null }));
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'tok', isSignedIn: !!auth.userId, isLoaded: true, userId: auth.userId }),
}));

import { useConnections, invalidateConnections, CONNECTIONS_TTL_MS, CONNECTIONS_RETRY_MS } from '../../lib/useConnections';

const notion = { target_name: 'notion', is_enabled: true, needs_reconnect: false, last_synced_at: null };
const obsidian = { enabled: true, last_sync: null, total_notebooks_synced: 0, pending_notebooks: 0 };

describe('useConnections', () => {
  beforeEach(() => {
    auth.userId = 'user_1';
    invalidateConnections();
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    api.getIntegrations.mockResolvedValue([notion]);
    api.getObsidianStatus.mockResolvedValue(obsidian);
    api.getTodoistStatus.mockResolvedValue({ connected: false, needs_reconnect: false, project_id: null, last_sync: null });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fetches the three responses once for two mounts', async () => {
    const a = renderHook(() => useConnections());
    const b = renderHook(() => useConnections());
    await waitFor(() => expect(a.result.current.data).not.toBeNull());
    await waitFor(() => expect(b.result.current.data).not.toBeNull());
    expect(api.getIntegrations).toHaveBeenCalledTimes(1);
    expect(api.getObsidianStatus).toHaveBeenCalledTimes(1);
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(1);
    expect(a.result.current.states?.notion.phase).toBe('on');
    expect(a.result.current.loading).toBe(false);
    expect(a.result.current.error).toBeNull();
  });

  it('reports loading before the first response, and fetches nothing when disabled', async () => {
    const off = renderHook(() => useConnections(false));
    expect(off.result.current.loading).toBe(false);
    expect(api.getIntegrations).not.toHaveBeenCalled();
    const on = renderHook(() => useConnections());
    expect(on.result.current.loading).toBe(true);
    expect(on.result.current.data).toBeNull();
    await waitFor(() => expect(on.result.current.loading).toBe(false));
  });

  it('treats a failing Obsidian or Todoist status as unknown, never as not connected', async () => {
    api.getObsidianStatus.mockRejectedValue(Object.assign(new Error('x'), { status: 500 }));
    api.getTodoistStatus.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(result.current.error).toBeNull();
    expect(result.current.states?.obsidian.phase).toBe('unknown');
    expect(result.current.states?.todoist.phase).toBe('unknown');
    expect(result.current.states?.notion.phase).toBe('on');
  });

  it('warns once per failed status request with the service and status code only', async () => {
    api.getObsidianStatus.mockRejectedValue(Object.assign(new Error('secret detail'), { status: 503 }));
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith('Obsidian status request failed', 503);
  });

  it('a user who never connected is off, not unknown', async () => {
    api.getObsidianStatus.mockResolvedValue({ ...obsidian, enabled: false });
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(result.current.states?.obsidian.phase).toBe('off');
    expect(result.current.states?.todoist.phase).toBe('off');
  });

  it('retries an unknown round after 5 seconds, three times at most', async () => {
    vi.useFakeTimers();
    api.getTodoistStatus.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useConnections());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(1);
    for (let i = 2; i <= 4; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(CONNECTIONS_RETRY_MS); });
      expect(api.getTodoistStatus).toHaveBeenCalledTimes(i);
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(CONNECTIONS_RETRY_MS * 3); });
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(4);
    expect(result.current.states?.todoist.phase).toBe('unknown');
  });

  it('an unknown round is not fresh: the next mount asks again', async () => {
    api.getObsidianStatus.mockRejectedValueOnce(new Error('down'));
    const first = renderHook(() => useConnections());
    await waitFor(() => expect(first.result.current.states?.obsidian.phase).toBe('unknown'));
    first.unmount();
    const second = renderHook(() => useConnections());
    await waitFor(() => expect(second.result.current.states?.obsidian.phase).toBe('on'));
    expect(api.getIntegrations).toHaveBeenCalledTimes(2);
  });

  it('clears the error when a new request starts, so loading and error are never both set', async () => {
    api.getIntegrations.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.error).toBe('boom'));
    let release!: (v: unknown[]) => void;
    api.getIntegrations.mockReturnValue(new Promise((r) => { release = r; }));
    let pending!: Promise<void>;
    act(() => { pending = result.current.reload(); });
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(true);
    await act(async () => { release([notion]); await pending; });
    expect(result.current.loading).toBe(false);
    expect(result.current.data).not.toBeNull();
  });

  it('refetches when the tab becomes visible and the data is stale, not before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.data).not.toBeNull());
    const show = () => act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    show();
    expect(api.getIntegrations).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CONNECTIONS_TTL_MS + 1);
    show();
    await waitFor(() => expect(api.getIntegrations).toHaveBeenCalledTimes(2));
  });

  it('forgets everything when the user signs out', async () => {
    const { result, rerender } = renderHook(() => useConnections(auth.userId !== null));
    await waitFor(() => expect(result.current.data).not.toBeNull());
    auth.userId = null;
    rerender();
    await waitFor(() => expect(result.current.data).toBeNull());
    expect(result.current.states).toBeNull();
  });

  it('turns a failing list into an error, without data or states', async () => {
    api.getIntegrations.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.error).toBe('boom'));
    expect(result.current.data).toBeNull();
    expect(result.current.states).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('retries after an error on the next mount', async () => {
    api.getIntegrations.mockRejectedValueOnce(new Error('boom'));
    const first = renderHook(() => useConnections());
    await waitFor(() => expect(first.result.current.error).toBe('boom'));
    first.unmount();
    const second = renderHook(() => useConnections());
    await waitFor(() => expect(second.result.current.data).not.toBeNull());
    expect(second.result.current.error).toBeNull();
    expect(api.getIntegrations).toHaveBeenCalledTimes(2);
  });

  it('refetches after invalidateConnections', async () => {
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.data).not.toBeNull());
    api.getIntegrations.mockResolvedValue([{ ...notion, needs_reconnect: true }]);
    act(() => invalidateConnections());
    await waitFor(() => expect(result.current.states?.notion.phase).toBe('broken'));
    expect(api.getIntegrations).toHaveBeenCalledTimes(2);
  });

  it('reload fetches again on request', async () => {
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.data).not.toBeNull());
    await act(async () => { await result.current.reload(); });
    expect(api.getIntegrations).toHaveBeenCalledTimes(2);
  });

  it('refetches when the cache is older than a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = renderHook(() => useConnections());
    await waitFor(() => expect(first.result.current.data).not.toBeNull());
    first.unmount();

    vi.advanceTimersByTime(CONNECTIONS_TTL_MS - 1000);
    const fresh = renderHook(() => useConnections());
    await waitFor(() => expect(fresh.result.current.data).not.toBeNull());
    expect(api.getIntegrations).toHaveBeenCalledTimes(1);
    fresh.unmount();

    vi.advanceTimersByTime(2000);
    const stale = renderHook(() => useConnections());
    await waitFor(() => expect(api.getIntegrations).toHaveBeenCalledTimes(2));
    stale.unmount();
  });

  it('stops the pending retry when the last consumer unmounts', async () => {
    vi.useFakeTimers();
    api.getTodoistStatus.mockRejectedValue(new Error('down'));
    const { unmount } = renderHook(() => useConnections());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(CONNECTIONS_RETRY_MS * 5); });
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(1);
  });

  it('keeps its cache across a remount in dev-auth mode, where the user id is null', async () => {
    auth.userId = null;
    const first = renderHook(() => useConnections());
    await waitFor(() => expect(first.result.current.data).not.toBeNull());
    first.unmount();
    const second = renderHook(() => useConnections());
    expect(second.result.current.data).not.toBeNull();
    await act(async () => {});
    expect(api.getIntegrations).toHaveBeenCalledTimes(1);
  });

  it('does not give the retries back on a remount, only on reload or a complete round', async () => {
    vi.useFakeTimers();
    api.getTodoistStatus.mockRejectedValue(new Error('down'));
    let view = renderHook(() => useConnections());
    await act(async () => { await vi.advanceTimersByTimeAsync(CONNECTIONS_RETRY_MS * 4); });
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(4);
    view.unmount();
    view = renderHook(() => useConnections());
    await act(async () => { await vi.advanceTimersByTimeAsync(CONNECTIONS_RETRY_MS * 4); });
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(5); // the mount's own request, no retries
    await act(async () => { await view.result.current.reload(); });
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(6);
    await act(async () => { await vi.advanceTimersByTimeAsync(CONNECTIONS_RETRY_MS); });
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(7); // a reload starts a fresh set of retries
  });

  it('schedules no retry for a request that outlived its last consumer', async () => {
    vi.useFakeTimers();
    let settle!: (v: unknown) => void;
    api.getTodoistStatus.mockReturnValue(new Promise((_, reject) => { settle = reject; }));
    const { unmount } = renderHook(() => useConnections());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    unmount();
    await act(async () => { settle(new Error('down')); await vi.advanceTimersByTimeAsync(CONNECTIONS_RETRY_MS * 5); });
    expect(api.getTodoistStatus).toHaveBeenCalledTimes(1);
  });

  it('a disabled consumer mounting beside an enabled one does not clear the cache or refetch', async () => {
    auth.userId = null;
    const live = renderHook(() => useConnections());
    await waitFor(() => expect(live.result.current.data).not.toBeNull());
    const data = live.result.current.data;
    const idle = renderHook(() => useConnections(false));
    await act(async () => {});
    expect(live.result.current.data).toBe(data);
    expect(idle.result.current.data).toBe(data);
    expect(api.getIntegrations).toHaveBeenCalledTimes(1);
  });
});
