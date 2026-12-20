'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useAuth } from '@clerk/nextjs';
import { getTodosByPage } from './api';
import { isDevAuthMode, useApiToken } from './useApiToken';

export const OPEN_COUNT_TTL_MS = 60_000;

interface Entry {
  n: number;
  /** When the number arrived (ms since epoch); 0 once it is stale. */
  at: number;
}

/** Replaced, never mutated, so `useSyncExternalStore` sees every change. */
interface Store {
  /** Whose numbers these are; null while empty. Every write names its owner. */
  owner: string | null;
  /** By folder uuid, `*` for all folders. */
  entries: ReadonlyMap<string, Entry>;
  /** Bumped when mounted hooks must ask again. */
  version: number;
  /** Bumped by every write; a request that started under an older epoch is dropped. */
  epoch: number;
}

/** A burst of ticks ends in one request this long after the last save. */
export const OPEN_COUNT_REFETCH_MS = 1_000;

// Module-level on purpose: the sidebar is mounted on every page and remounts on each
// navigation, and the Todos screen writes into the same cache.
let store: Store = { owner: null, entries: new Map(), version: 0, epoch: 0 };
const inFlight = new Map<string, number>(); // owner|folder -> epoch it was asked under
const listeners = new Set<() => void>();
let refetchTimer: ReturnType<typeof setTimeout> | null = null;

const EMPTY_STORE: Store = { owner: null, entries: new Map(), version: 0, epoch: 0 };
const getSnapshot = () => store;
const getServerSnapshot = () => EMPTY_STORE;

function stopRefetch() {
  if (refetchTimer) clearTimeout(refetchTimer);
  refetchTimer = null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    // Nobody is looking: a trailing refetch would be for no one.
    if (listeners.size === 0) stopRefetch();
  };
}

function setStore(next: Store) {
  store = next;
  listeners.forEach((l) => l());
}

const folderKey = (folder: string | null) => folder ?? '*';

/** The store as it is for `owner`: another owner's numbers are dropped first. */
function storeFor(owner: string): Store {
  if (store.owner === owner) return store;
  inFlight.clear();
  stopRefetch();
  return { owner, entries: new Map(), version: store.version + 1, epoch: store.epoch + 1 };
}

/** `overtake`: requests still on their way were asked about an older number and must be dropped. */
function withEntry(base: Store, folder: string | null, entry: Entry, overtake: boolean): Store {
  const entries = new Map(base.entries);
  entries.set(folderKey(folder), entry);
  return { ...base, entries, epoch: overtake ? base.epoch + 1 : base.epoch };
}

/**
 * The number of open todos for a folder is now `open`. The caller passes the owner from its
 * own auth state; without an owner nothing is written, and an owner other than the cache's
 * clears the cache first.
 */
export function publishOpenTodoCount(folder: string | null, open: number, owner: string | null): void {
  if (owner === null) return;
  setStore(withEntry(storeFor(owner), folder, { n: open, at: Date.now() }, true));
}

/** Marks every number stale; mounted hooks fetch again, and keep showing the old number until it arrives. */
export function invalidateOpenTodoCounts(): void {
  stopRefetch();
  const entries = new Map<string, Entry>();
  store.entries.forEach((e, k) => entries.set(k, { n: e.n, at: 0 }));
  setStore({ ...store, entries, version: store.version + 1, epoch: store.epoch + 1 });
}

/**
 * A todo's box was saved: the open count moves by `delta` (for the folder viewed and for all
 * folders, never below zero) at once, other folders' numbers go stale, and one refetch follows
 * about a second after the last save. Ignored when the cache belongs to someone else.
 */
export function noteOpenTodoChange(owner: string | null, folder: string | null, delta: number): void {
  if (owner === null || (store.owner !== null && store.owner !== owner)) return;
  // An empty cache may have a first request in flight that was read before this save:
  // taking the epoch over drops that answer, and the refetch below asks again.
  const base = store.owner === owner ? store : storeFor(owner);
  const entries = new Map<string, Entry>();
  base.entries.forEach((e, k) => {
    const moves = k === folderKey(folder) || k === '*';
    entries.set(k, { n: moves ? Math.max(0, e.n + delta) : e.n, at: 0 });
  });
  setStore({ ...base, entries, epoch: base.epoch + 1 });
  stopRefetch();
  if (listeners.size > 0) refetchTimer = setTimeout(invalidateOpenTodoCounts, OPEN_COUNT_REFETCH_MS);
}

/** Forgets everything (sign-out, tests). */
export function clearOpenTodoCounts(): void {
  inFlight.clear();
  stopRefetch();
  setStore({ owner: null, entries: new Map(), version: store.version + 1, epoch: store.epoch + 1 });
}

function isFresh(entry: Entry | undefined): boolean {
  return !!entry && entry.at > 0 && Date.now() - entry.at < OPEN_COUNT_TTL_MS;
}

/** The signed-in user the cache is keyed to; null when nobody is. */
export function useCountOwner(): string | null {
  const { userId } = useAuth();
  return userId ?? (isDevAuthMode() ? 'dev' : null);
}

/**
 * The number of open todos for the sidebar: `folder` is a folder uuid, or null for all.
 * One request per folder and minute is shared by every mount. It stays null until a number
 * exists, and stays null if the request fails: no number rather than an error.
 */
export function useOpenTodoCount(folder: string | null, enabled: boolean): number | null {
  const getToken = useApiToken();
  const owner = useCountOwner();
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // A new getToken identity must not trigger a request.
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  // Sign-out, or another user in the same tab: forget what the last one had.
  useEffect(() => {
    if (owner === null) {
      if (store.owner !== null) clearOpenTodoCounts();
    } else if (store.owner !== null && store.owner !== owner) {
      clearOpenTodoCounts();
    }
  }, [owner]);

  const version = snap.version;
  useEffect(() => {
    if (!enabled || owner === null) return;
    if (store.owner === owner && isFresh(store.entries.get(folderKey(folder)))) return;
    const flightKey = `${owner}|${folderKey(folder)}`;
    if (inFlight.get(flightKey) === store.epoch) return;

    const asked = store.epoch;
    inFlight.set(flightKey, asked);
    void (async () => {
      try {
        const token = await getTokenRef.current();
        if (!token) return;
        const res = await getTodosByPage(token, { status: 'open', folder, limit: 1 });
        // A write, invalidation or sign-out meanwhile: this number may already be wrong.
        if (store.epoch !== asked) return;
        setStore(withEntry(storeFor(owner), folder, { n: res.counts.open, at: Date.now() }, false));
      } catch {
        // Silent: the sidebar shows no number.
      } finally {
        if (inFlight.get(flightKey) === asked) inFlight.delete(flightKey);
      }
    })();
  }, [enabled, owner, folder, version]);

  if (owner === null || snap.owner !== owner) return null;
  return snap.entries.get(folderKey(folder))?.n ?? null;
}
