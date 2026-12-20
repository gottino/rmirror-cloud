'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useAuth } from '@clerk/nextjs';
import { getTodosByPage } from './api';
import { isDevAuthMode, useApiToken } from './useApiToken';

export const OPEN_COUNT_TTL_MS = 60_000;

interface Entry {
  n: number;
  /** When the number arrived (ms since epoch); 0 once it has been invalidated. */
  at: number;
}

/** Replaced, never mutated, so `useSyncExternalStore` sees every change. */
interface Store {
  entries: ReadonlyMap<string, Entry>;
  /** Bumped by `invalidateOpenTodoCounts`, so mounted hooks ask again. */
  version: number;
}

// Module-level on purpose: the sidebar is mounted on every page and remounts on each
// navigation, and the Todos screen publishes into the same cache.
let store: Store = { entries: new Map(), version: 0 };
let activeOwner: string | null = null;
const inFlight = new Map<string, number>(); // cache key -> store.version it was asked under
const listeners = new Set<() => void>();

const EMPTY_STORE: Store = { entries: new Map(), version: 0 };
const getSnapshot = () => store;
const getServerSnapshot = () => EMPTY_STORE;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setStore(next: Store) {
  store = next;
  listeners.forEach((l) => l());
}

/** The cache key holds the owner, so one user's number is never read for another. */
const cacheKey = (owner: string, folder: string | null) => `${owner}|${folder ?? '*'}`;

function withEntry(key: string, entry: Entry): Store {
  const entries = new Map(store.entries);
  entries.set(key, entry);
  return { ...store, entries };
}

/** The number of open todos is now `open` for this folder (the Todos screen knows it exactly). */
export function publishOpenTodoCount(folder: string | null, open: number): void {
  if (activeOwner === null) return;
  setStore(withEntry(cacheKey(activeOwner, folder), { n: open, at: Date.now() }));
}

/** Marks every number stale; mounted hooks fetch again, and keep showing the old number until it arrives. */
export function invalidateOpenTodoCounts(): void {
  const entries = new Map<string, Entry>();
  store.entries.forEach((e, k) => entries.set(k, { n: e.n, at: 0 }));
  setStore({ entries, version: store.version + 1 });
}

/** Forgets everything (sign-out, tests). */
export function clearOpenTodoCounts(): void {
  inFlight.clear();
  setStore({ entries: new Map(), version: store.version + 1 });
}

function isFresh(entry: Entry | undefined): boolean {
  return !!entry && entry.at > 0 && Date.now() - entry.at < OPEN_COUNT_TTL_MS;
}

/**
 * The number of open todos for the sidebar: `folder` is a folder uuid, or null for all.
 * One request per folder and minute is shared by every mount. It stays null until a number
 * exists, and stays null if the request fails: no number rather than an error.
 */
export function useOpenTodoCount(folder: string | null, enabled: boolean): number | null {
  const getToken = useApiToken();
  const { userId } = useAuth();
  const owner = userId ?? (isDevAuthMode() ? 'dev' : null);
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  // A new getToken identity must not trigger a request.
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  // Sign-out, or another user in the same tab: forget what the last one had.
  useEffect(() => {
    if (owner === null) {
      activeOwner = null;
      clearOpenTodoCounts();
      return;
    }
    if (activeOwner !== null && activeOwner !== owner) clearOpenTodoCounts();
    activeOwner = owner;
  }, [owner]);

  const version = snap.version;
  useEffect(() => {
    if (!enabled || owner === null) return;
    const key = cacheKey(owner, folder);
    if (isFresh(store.entries.get(key))) return;
    if (inFlight.get(key) === store.version) return;

    const asked = store.version;
    inFlight.set(key, asked);
    void (async () => {
      try {
        const token = await getTokenRef.current();
        if (!token) return;
        const res = await getTodosByPage(token, { status: 'open', folder, limit: 1 });
        // An invalidation, sign-out or user change meanwhile: this number may already be wrong.
        if (store.version !== asked) return;
        setStore(withEntry(key, { n: res.counts.open, at: Date.now() }));
      } catch {
        // Silent: the sidebar shows no number.
      } finally {
        if (inFlight.get(key) === asked) inFlight.delete(key);
      }
    })();
  }, [enabled, owner, folder, version]);

  if (owner === null) return null;
  return snap.entries.get(cacheKey(owner, folder))?.n ?? null;
}
