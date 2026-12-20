'use client';

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAuth } from '@clerk/nextjs';
import { getIntegrations, getObsidianStatus, getTodoistStatus } from './api';
import { connectionStates, type ConnectionKey, type ConnectionState, type ConnectionsData } from './connections';
import { useApiToken } from './useApiToken';

export const CONNECTIONS_TTL_MS = 60_000;

interface Snapshot {
  data: ConnectionsData | null;
  error: string | null;
  /** A request is in flight. */
  pending: boolean;
  /** When `data` arrived (ms since epoch); 0 when there is none. */
  at: number;
  /** Bumped by `invalidateConnections`, so mounted hooks refetch. */
  generation: number;
  /** Whose data this is; another user starts from nothing. */
  owner: string | null;
}

const EMPTY: Snapshot = { data: null, error: null, pending: false, at: 0, generation: 0, owner: null };

// Module-level on purpose: the sidebar and the Connections screen share one cache
// and one request, and the sidebar remounts on every page change.
let snapshot: Snapshot = EMPTY;
let inFlight: Promise<void> | null = null;
let requestId = 0; // identifies the request whose answer may still land
const listeners = new Set<() => void>();

function publish(next: Snapshot) {
  snapshot = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => snapshot;
const getServerSnapshot = () => EMPTY;

/** Drops the cache; mounted hooks fetch again. */
export function invalidateConnections(): void {
  inFlight = null;
  requestId += 1; // an answer still on its way belongs to the old cache
  publish({ ...EMPTY, generation: snapshot.generation + 1 });
}

async function fetchAll(token: string): Promise<ConnectionsData> {
  // Settled together: one failing request must not hide the other two.
  const [list, obsidian, todoist] = await Promise.allSettled([
    getIntegrations(token),
    getObsidianStatus(token),
    getTodoistStatus(token),
  ]);
  if (list.status === 'rejected') throw list.reason;
  return {
    integrations: list.value,
    // A failing status means the service is not connected, as the screen has always read it.
    obsidian: obsidian.status === 'fulfilled' ? obsidian.value : null,
    todoist: todoist.status === 'fulfilled' ? todoist.value : null,
  };
}

function load(getToken: () => Promise<string | null>, owner: string | null, force: boolean): Promise<void> {
  if (snapshot.owner !== owner) {
    inFlight = null;
    requestId += 1;
    publish({ ...EMPTY, generation: snapshot.generation, owner });
  }
  if (inFlight) return inFlight;
  const fresh = snapshot.data !== null && Date.now() - snapshot.at < CONNECTIONS_TTL_MS;
  if (fresh && !force) return Promise.resolve();

  const mine = ++requestId;
  const request: Promise<void> = (async () => {
    try {
      const token = await getToken();
      if (!token) throw new Error('Failed to get authentication token');
      const data = await fetchAll(token);
      if (mine !== requestId) return;
      publish({ ...snapshot, data, error: null, pending: false, at: Date.now() });
    } catch (err) {
      if (mine !== requestId) return;
      console.error('Failed to load connections:', err);
      // Keep what was loaded before; an error alone never makes the cache look fresh.
      publish({
        ...snapshot,
        error: err instanceof Error ? err.message : 'Failed to load connections',
        pending: false,
        at: 0,
      });
    } finally {
      if (mine === requestId) inFlight = null;
    }
  })();
  inFlight = request;
  publish({ ...snapshot, pending: true });
  return request;
}

/**
 * The state of the three connections, for the Connections screen and the sidebar.
 * `data` and `states` stay null until the list has loaded, and stay null if it
 * failed; `error` then says why. A failing Obsidian or Todoist status is
 * "not connected" (null in `data`), never an error. Nothing is fetched while
 * `enabled` is false.
 */
export function useConnections(enabled = true): {
  data: ConnectionsData | null;
  states: Record<ConnectionKey, ConnectionState> | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
} {
  const getToken = useApiToken();
  const { userId } = useAuth();
  const owner = userId ?? 'dev';
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // A new getToken identity must not retrigger the fetch: after a failure that would loop.
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const token = useCallback(() => getTokenRef.current(), []);

  useEffect(() => {
    if (!enabled) return;
    void load(token, owner, false);
  }, [enabled, token, owner, snap.generation]);

  const reload = useCallback(() => load(token, owner, true), [token, owner]);

  // A snapshot of another user is not shown, even for the one render before `load` clears it.
  const own = snap.owner === owner || snap.owner === null ? snap : EMPTY;
  const data = own.data;
  const states = useMemo(() => (data ? connectionStates(data) : null), [data]);
  const loading = enabled && data === null && (own.pending || own.error === null);

  return { data, states, loading, error: own.error, reload };
}
