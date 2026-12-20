'use client';

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAuth } from '@clerk/nextjs';
import { getIntegrations, getObsidianStatus, getTodoistStatus } from './api';
import { connectionStates, type ConnectionKey, type ConnectionState, type ConnectionsData } from './connections';
import { useApiToken } from './useApiToken';

export const CONNECTIONS_TTL_MS = 60_000;
export const CONNECTIONS_RETRY_MS = 5_000;
const MAX_RETRIES = 3;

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
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;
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

function stopRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}

/** Drops the cache; mounted hooks fetch again. */
export function invalidateConnections(): void {
  stopRetry();
  retries = 0;
  inFlight = null;
  requestId += 1; // an answer still on its way belongs to the old cache
  publish({ ...EMPTY, generation: snapshot.generation + 1 });
}

function warnFailed(service: string, reason: unknown) {
  const status = (reason as { status?: unknown } | null)?.status;
  console.warn(`${service} status request failed`, typeof status === 'number' ? status : 'no status');
}

async function fetchAll(token: string): Promise<ConnectionsData> {
  // Settled together: one failing request must not hide the other two.
  const [list, obsidian, todoist] = await Promise.allSettled([
    getIntegrations(token),
    getObsidianStatus(token),
    getTodoistStatus(token),
  ]);
  if (list.status === 'rejected') throw list.reason;
  // Someone who never connected gets a normal answer (connected: false), so a failed
  // status request says nothing about the connection: it is unknown, not off.
  const unknown: ConnectionKey[] = [];
  if (obsidian.status === 'rejected') {
    warnFailed('Obsidian', obsidian.reason);
    unknown.push('obsidian');
  }
  if (todoist.status === 'rejected') {
    warnFailed('Todoist', todoist.reason);
    unknown.push('todoist');
  }
  return {
    integrations: list.value,
    obsidian: obsidian.status === 'fulfilled' ? obsidian.value : null,
    todoist: todoist.status === 'fulfilled' ? todoist.value : null,
    ...(unknown.length > 0 ? { unknown } : {}),
  };
}

/** Drops everything when nobody is signed in. */
function clearConnections(): void {
  if (snapshot.owner === null && snapshot.data === null && snapshot.error === null && !inFlight) return;
  invalidateConnections();
}

function load(
  getToken: () => Promise<string | null>,
  owner: string | null,
  force: boolean,
  isRetry = false,
): Promise<void> {
  if (!isRetry) {
    stopRetry();
    retries = 0;
  }
  if (snapshot.owner !== owner) {
    inFlight = null;
    requestId += 1;
    publish({ ...EMPTY, generation: snapshot.generation, owner });
  }
  if (inFlight) return inFlight;
  const fresh = snapshot.data !== null && snapshot.at > 0 && Date.now() - snapshot.at < CONNECTIONS_TTL_MS;
  if (fresh && !force) return Promise.resolve();

  const mine = ++requestId;
  const request: Promise<void> = (async () => {
    try {
      const token = await getToken();
      if (!token) throw new Error('Failed to get authentication token');
      const data = await fetchAll(token);
      if (mine !== requestId) return;
      const incomplete = !!data.unknown?.length;
      // A round with an unknown connection is never fresh: try again shortly, a few times.
      publish({ ...snapshot, data, error: null, pending: false, at: incomplete ? 0 : Date.now() });
      if (incomplete && retries < MAX_RETRIES) {
        retries += 1;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void load(getToken, owner, true, true);
        }, CONNECTIONS_RETRY_MS);
      }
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
  publish({ ...snapshot, error: null, pending: true });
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

  // Sign-out: forget what the last user had.
  useEffect(() => {
    if (userId === null) clearConnections();
  }, [userId]);

  // A tab left open: look again when it comes back, if the data has gone stale.
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(token, owner, false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [enabled, token, owner]);

  const reload = useCallback(() => load(token, owner, true), [token, owner]);

  // A snapshot of another user is not shown, even for the one render before `load` clears it.
  const own = snap.owner === owner || snap.owner === null ? snap : EMPTY;
  const data = own.data;
  const states = useMemo(() => (data ? connectionStates(data) : null), [data]);
  const loading = enabled && data === null && (own.pending || own.error === null);

  return { data, states, loading, error: own.error, reload };
}
