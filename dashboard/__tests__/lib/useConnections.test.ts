import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const api = vi.hoisted(() => ({
  getIntegrations: vi.fn(),
  getObsidianStatus: vi.fn(),
  getTodoistStatus: vi.fn(),
}));
vi.mock('../../lib/api', () => api);

import { useConnections, invalidateConnections, CONNECTIONS_TTL_MS } from '../../lib/useConnections';

const notion = { target_name: 'notion', is_enabled: true, needs_reconnect: false, last_synced_at: null };
const obsidian = { enabled: true, last_sync: null, total_notebooks_synced: 0, pending_notebooks: 0 };

describe('useConnections', () => {
  beforeEach(() => {
    invalidateConnections();
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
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

  it('treats a failing Obsidian or Todoist status as not connected', async () => {
    api.getObsidianStatus.mockRejectedValue(new Error('404'));
    api.getTodoistStatus.mockRejectedValue(new Error('404'));
    const { result } = renderHook(() => useConnections());
    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(result.current.data?.obsidian).toBeNull();
    expect(result.current.data?.todoist).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.states?.obsidian.phase).toBe('off');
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
});
