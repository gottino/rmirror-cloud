'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { TodoCounts, TodoPageGroup, TodosByPageResponse } from './api';
import { applyTick, keepTicked, shiftCounts } from './todos';
import { noteOpenTodoChange, publishOpenTodoCount, useCountOwner } from './useTodoCounts';

export const REFRESH_MS = 20_000;
const FIRST_WINDOW = 30;
const MAX_REFRESH_WINDOW = 100;
/** A save that has not answered by then counts as failed. */
export const SAVE_TIMEOUT_MS = 15_000;
const TICK_FAILED = 'Couldn’t save that. The box is back as it was.';

export type FetchTodos = (
  opts: { cursor: string | null; limit: number },
  signal: AbortSignal
) => Promise<TodosByPageResponse>;
export type SaveTick = (id: number, completed: boolean) => Promise<unknown>;

export interface TodosState {
  groups: TodoPageGroup[];
  counts: TodoCounts | null;
  hasMore: boolean;
  loading: boolean;
  /** Why the list could not be loaded. */
  error: string | null;
  /** Set when a tick could not be saved; the next `tick` clears it. */
  tickError: string | null;
  /** The text of the todo whose tick could not be saved, for the message above. */
  tickErrorText: string | null;
  /** Todos ticked in this view: they stay in the open tab until it is left. */
  sticky: ReadonlySet<number>;
}

interface Held extends TodosState {
  /** The key this state belongs to. */
  key: string | null;
}

const EMPTY_STICKY: ReadonlySet<number> = new Set();

const initialState = (key: string | null): Held => ({
  key,
  groups: [],
  counts: null,
  hasMore: key !== null,
  loading: key !== null,
  error: null,
  tickError: null,
  tickErrorText: null,
  sticky: EMPTY_STICKY,
});

function appendGroups(existing: TodoPageGroup[], incoming: TodoPageGroup[]): TodoPageGroup[] {
  const seen = new Set(existing.map((g) => g.page_id));
  const added = incoming.filter((g) => !seen.has(g.page_id));
  return added.length > 0 ? [...existing, ...added] : existing;
}

/** What is known about saving one todo's box. */
interface TickEntry {
  /** The newest tick asked for. */
  seq: number;
  /** Saves not yet answered. */
  pending: number;
  /** What the server last confirmed (or the box as loaded). */
  confirmed: boolean;
  confirmedSeq: number;
  wasSticky: boolean;
  /** The newest tick failed; the box goes back once no other save is pending. */
  failed: boolean;
  /** Settles when the newest save asked for has; never rejects. Saves of one todo go out in order. */
  tail: Promise<void>;
}

/** A save that was never sent: a newer tick replaced it while it waited its turn. */
const SUPERSEDED = Symbol('superseded');
/** A save that was not needed: the server already has that box. */
const UNCHANGED = Symbol('unchanged');

/**
 * The Todos screen's groups: first window, paging, refresh and optimistic ticks.
 *
 * `key` is `<tab>:<folder or 'all'>`; null loads nothing (the screen passes null until it
 * has a token). A key change drops everything and loads the first window. A response for
 * an older key, or one that lands after unmount, is dropped. The functions may change
 * identity freely without resetting anything.
 */
export function useTodos(key: string | null, fetchTodos: FetchTodos, saveTick: SaveTick) {
  const [state, setState] = useState<Held>(() => initialState(key));
  const stateRef = useRef(state);
  const fetchRef = useRef(fetchTodos);
  const saveRef = useRef(saveTick);
  const keyRef = useRef(key);
  const cursorRef = useRef<string | null>(null);
  const generation = useRef(0);
  const aborter = useRef<AbortController | null>(null);
  const loadInFlight = useRef<Promise<void> | null>(null);
  const refreshInFlight = useRef<Promise<void> | null>(null);
  const ticks = useRef(new Map<number, TickEntry>());
  const tickCount = useRef(0); // ticks started in this generation
  const pendingSaves = useRef(0);
  const owner = useCountOwner();
  const ownerRef = useRef(owner);
  ownerRef.current = owner;

  useEffect(() => {
    fetchRef.current = fetchTodos;
    saveRef.current = saveTick;
  }, [fetchTodos, saveTick]);

  const commit = useCallback((next: Held) => {
    stateRef.current = next;
    setState(next);
  }, []);

  /** The server's open count for this view's folder goes to the sidebar (never an optimistic one). */
  const publishServerCount = useCallback((open: number) => {
    const key = keyRef.current ?? '';
    const sep = key.indexOf(':');
    const folder = sep === -1 ? 'all' : key.slice(sep + 1);
    publishOpenTodoCount(folder === 'all' ? null : folder, open, ownerRef.current);
  }, []);

  /** Fetch the next window (the first, when nothing is loaded). */
  const loadMore = useCallback(async (): Promise<void> => {
    if (loadInFlight.current) return loadInFlight.current;
    const gen = generation.current;
    const signal = aborter.current?.signal;
    if (keyRef.current === null || !signal) return;
    // A refresh is replacing the list: wait for it, then continue from its cursor.
    if (refreshInFlight.current) {
      await refreshInFlight.current;
      if (gen !== generation.current) return;
      if (loadInFlight.current) return loadInFlight.current;
    }
    const current = stateRef.current;
    if (!current.hasMore) return;

    const first = cursorRef.current === null;
    const startedAt = tickCount.current;
    const savingAtStart = pendingSaves.current > 0;
    commit({ ...current, loading: true, error: null });

    let request: Promise<void> | null = null;
    request = (async () => {
      try {
        const res = await fetchRef.current({ cursor: cursorRef.current, limit: FIRST_WINDOW }, signal);
        if (gen !== generation.current) return;
        const prev = stateRef.current;
        cursorRef.current = res.next_cursor;
        // A tick since the request left (or a save under way when it left) makes these
        // numbers older than the ones on screen; the first window has nothing to protect.
        const keepOld = prev.counts !== null && (tickCount.current !== startedAt || savingAtStart);
        if (!keepOld) publishServerCount(res.counts.open);
        commit({
          ...prev,
          groups: first ? res.groups : appendGroups(prev.groups, res.groups),
          counts: keepOld ? prev.counts : res.counts,
          hasMore: res.next_cursor !== null,
          loading: false,
          error: null,
        });
      } catch (err) {
        if (gen !== generation.current) return;
        commit({
          ...stateRef.current,
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load todos',
        });
      } finally {
        if (loadInFlight.current === request) loadInFlight.current = null;
      }
    })();
    loadInFlight.current = request;
    return request;
  }, [commit, publishServerCount]);

  /** Fetch what is shown again from the start and replace it. */
  const refresh = useCallback(async (): Promise<void> => {
    const gen = generation.current;
    const signal = aborter.current?.signal;
    if (keyRef.current === null || !signal) return;
    // Nothing to refresh before the first window, and one request at a time.
    if (loadInFlight.current || refreshInFlight.current) return;
    const before = stateRef.current;
    if (before.loading) return;

    const limit = Math.min(MAX_REFRESH_WINDOW, Math.max(FIRST_WINDOW, before.groups.length));
    const startedAt = tickCount.current;
    const savingAtStart = pendingSaves.current > 0;
    const openTab = keyRef.current.startsWith('open:');

    let request: Promise<void> | null = null;
    request = (async () => {
      try {
        const res = await fetchRef.current({ cursor: null, limit }, signal);
        if (gen !== generation.current) return;
        // A tick started after this request left, or a save was under way when it left: this
        // answer may predate the tick and would undo the box.
        if (tickCount.current !== startedAt || savingAtStart) return;
        const prev = stateRef.current;
        cursorRef.current = res.next_cursor;
        publishServerCount(res.counts.open);
        commit({
          ...prev,
          groups: openTab ? keepTicked(res.groups, prev.groups, prev.sticky) : res.groups,
          counts: res.counts,
          hasMore: res.next_cursor !== null,
          error: null,
        });
      } catch {
        // Silent: the list on screen is still good, the next round tries again.
      } finally {
        if (refreshInFlight.current === request) refreshInFlight.current = null;
      }
    })();
    refreshInFlight.current = request;
    return request;
  }, [commit, publishServerCount]);

  // Reset and load the first window whenever the key changes.
  useEffect(() => {
    generation.current += 1;
    const controller = new AbortController();
    aborter.current = controller;
    keyRef.current = key;
    loadInFlight.current = null;
    refreshInFlight.current = null;
    cursorRef.current = null;
    ticks.current = new Map();
    tickCount.current = 0;
    pendingSaves.current = 0;
    commit(initialState(key));
    if (key !== null) void loadMore();
    return () => {
      // Key change or unmount: whatever is still on its way must not land.
      generation.current += 1;
      controller.abort();
      loadInFlight.current = null;
      refreshInFlight.current = null;
    };
  }, [key, loadMore, commit]);

  // Look again on focus and every REFRESH_MS while the tab is visible.
  useEffect(() => {
    if (key === null) return;
    const onFocus = () => void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, REFRESH_MS);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [key, refresh]);

  const tick = useCallback(
    (id: number, completed: boolean) => {
      const current = stateRef.current;
      const todo = current.groups.flatMap((g) => g.todos).find((t) => t.id === id);
      if (!todo || current.key !== keyRef.current) return;

      const gen = generation.current;
      // The sidebar count follows confirmed saves, even when this view is gone by then.
      const countOwner = ownerRef.current;
      const sep = (keyRef.current ?? '').indexOf(':');
      const folderOfView = sep === -1 ? 'all' : (keyRef.current as string).slice(sep + 1);
      const countFolder = folderOfView === 'all' ? null : folderOfView;
      let entry = ticks.current.get(id);
      if (!entry) {
        entry = {
          seq: 0,
          pending: 0,
          confirmed: todo.completed,
          confirmedSeq: 0,
          wasSticky: current.sticky.has(id),
          failed: false,
          tail: Promise.resolve(),
        };
        ticks.current.set(id, entry);
      }
      const mine = entry;
      const seq = ++mine.seq;
      mine.pending += 1;
      mine.failed = false;
      tickCount.current += 1;
      pendingSaves.current += 1;

      const changes = todo.completed !== completed;
      commit({
        ...current,
        groups: applyTick(current.groups, id, completed),
        counts: current.counts && changes ? shiftCounts(current.counts, completed) : current.counts,
        sticky: new Set(current.sticky).add(id),
        tickError: null,
        tickErrorText: null,
      });

      /** Put the box back to what the server has, as it was before the failed ticks. */
      const rollBack = () => {
        const now = stateRef.current;
        const shown = now.groups.flatMap((g) => g.todos).find((t) => t.id === id);
        if (!shown) return;
        let sticky = now.sticky;
        if (!mine.wasSticky) {
          const next = new Set(now.sticky);
          next.delete(id);
          sticky = next;
        }
        commit({
          ...now,
          groups: applyTick(now.groups, id, mine.confirmed),
          counts:
            now.counts && shown.completed !== mine.confirmed
              ? shiftCounts(now.counts, mine.confirmed)
              : now.counts,
          sticky,
        });
      };

      const settle = () => {
        mine.pending -= 1;
        if (gen === generation.current) pendingSaves.current -= 1;
        if (mine.pending === 0 && ticks.current.get(id) === mine) {
          if (gen === generation.current && mine.failed) rollBack();
          ticks.current.delete(id);
        }
      };

      const waited = mine.pending > 1;
      const send = (): Promise<unknown> => {
        if (seq !== mine.seq) return Promise.resolve(SUPERSEDED);
        if (waited && mine.confirmed === completed) return Promise.resolve(UNCHANGED);
        let call: Promise<unknown>;
        try {
          call = Promise.resolve(saveRef.current(id, completed));
        } catch (err) {
          return Promise.reject(err);
        }
        // A save that never answers must not hold the todo for ever.
        return new Promise<unknown>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Saving timed out')), SAVE_TIMEOUT_MS);
          call.then(
            (v) => { clearTimeout(timer); resolve(v); },
            (e) => { clearTimeout(timer); reject(e); }
          );
        });
      };
      // Saves of one todo go out one after the other, so the server ends on the last intent.
      const saved = waited ? mine.tail.then(send) : send();
      mine.tail = saved.then(
        () => undefined,
        () => undefined
      );
      saved.then(
        (outcome) => {
          if (outcome !== SUPERSEDED && outcome !== UNCHANGED && seq > mine.confirmedSeq) {
            const was = mine.confirmed;
            mine.confirmed = completed;
            mine.confirmedSeq = seq;
            if (was !== completed) noteOpenTodoChange(countOwner, countFolder, completed ? -1 : 1);
          }
          settle();
        },
        () => {
          // Only the newest tick for a todo speaks for it; an older one failing late changes nothing.
          if (gen === generation.current && seq === mine.seq) {
            mine.failed = true;
            commit({ ...stateRef.current, tickError: TICK_FAILED, tickErrorText: todo.text });
          }
          settle();
        }
      );
    },
    [commit]
  );

  // Until the reset effect has run for a new key, report the pending state
  // instead of the previous key's groups.
  const visible: Held =
    state.key === key ? state : { ...initialState(key), loading: key !== null, hasMore: key !== null };
  const { key: _heldKey, ...rest } = visible;
  void _heldKey;

  return { ...rest, loadMore, tick };
}
