'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FirstSync, RecentPage, RecentPagesResponse } from './api';

export type FetchRecentWindow = (cursor: string | null) => Promise<RecentPagesResponse>;

export interface RecentPagesState {
  items: RecentPage[];
  firstSync: FirstSync | null;
  /** Pages that arrived today; taken from the first window only. */
  todayCount: number | null;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  /** True once the first window has arrived. */
  loaded: boolean;
}

const initialState = (enabled: boolean): RecentPagesState => ({
  items: [],
  firstSync: null,
  todayCount: null,
  hasMore: enabled,
  loading: enabled,
  error: null,
  loaded: false,
});

function mergeItems(existing: RecentPage[], incoming: RecentPage[]): RecentPage[] {
  const seen = new Set(existing.map((p) => p.id));
  const added: RecentPage[] = [];
  for (const page of incoming) {
    if (seen.has(page.id)) continue;
    seen.add(page.id);
    added.push(page);
  }
  return added.length > 0 ? [...existing, ...added] : existing;
}

/**
 * Load the Stream window by window with a cursor.
 *
 * `key` is the folder uuid or 'all'; null disables loading. A key change drops
 * what is loaded and fetches the first window; a response for an older key, or
 * one that arrives after unmount, is ignored. One request is in flight at a
 * time. `fetchWindow` may change identity freely without resetting anything.
 */
export function useRecentPages(key: string | null, fetchWindow: FetchRecentWindow) {
  const [state, setState] = useState<RecentPagesState>(() => initialState(key !== null));
  const stateRef = useRef(state);
  const fetchRef = useRef(fetchWindow);
  const cursorRef = useRef<string | null>(null);
  const generation = useRef(0);
  const inFlight = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    fetchRef.current = fetchWindow;
  }, [fetchWindow]);

  const commit = useCallback((next: RecentPagesState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  /** Fetch the next window. Resolves true when a window was loaded. */
  const loadMore = useCallback((): Promise<boolean> => {
    if (inFlight.current) return inFlight.current;
    const current = stateRef.current;
    if (key === null || !current.hasMore) return Promise.resolve(false);

    const gen = generation.current;
    const isFirst = !current.loaded;
    commit({ ...current, loading: true, error: null });

    const request: Promise<boolean> = fetchRef
      .current(cursorRef.current)
      .then((res) => {
        if (gen !== generation.current) return false;
        const prev = stateRef.current;
        cursorRef.current = res.next_cursor;
        commit({
          items: mergeItems(prev.items, res.items),
          firstSync: res.first_sync ?? prev.firstSync,
          todayCount: isFirst ? res.today_count : prev.todayCount,
          // Without a cursor there is nothing further to ask for.
          hasMore: res.next_cursor !== null,
          loading: false,
          error: null,
          loaded: true,
        });
        return true;
      })
      .catch((err: unknown) => {
        if (gen !== generation.current) return false;
        commit({
          ...stateRef.current,
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load pages',
        });
        return false;
      })
      .finally(() => {
        if (inFlight.current === request) inFlight.current = null;
      });

    inFlight.current = request;
    return request;
  }, [key, commit]);

  // Reset and load the first window whenever the key changes.
  const [loadedKey, setLoadedKey] = useState(key);
  useEffect(() => {
    generation.current += 1;
    inFlight.current = null;
    cursorRef.current = null;
    commit(initialState(key !== null));
    setLoadedKey(key);
    if (key !== null) {
      void loadMore();
    }
    return () => {
      // Key change or unmount: whatever is still in flight must not land.
      generation.current += 1;
      inFlight.current = null;
    };
  }, [key, loadMore, commit]);

  // Until the reset effect has run for a new key, report the pending state
  // instead of the previous key's items.
  const visible: RecentPagesState =
    loadedKey === key ? state : { ...initialState(key !== null), loading: key !== null };

  return { ...visible, loadMore };
}
