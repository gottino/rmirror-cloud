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
/** `signal` is aborted when the save has taken too long. */
export type SaveTick = (id: number, completed: boolean, signal: AbortSignal) => Promise<unknown>;

/** The todo's text and box as the last confirmed save left them, for the screen to announce. */
export interface ConfirmedTick {
  text: string;
  completed: boolean;
}

class SaveTimeout extends Error {
  constructor() {
    super('Saving timed out');
  }
}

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
  /** The newest save the server confirmed (after it was confirmed, never before). */
  lastConfirmed: ConfirmedTick | null;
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
  lastConfirmed: null,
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
  /** The newest box asked for. */
  latest: boolean;
  /** Set after a save timed out: the server's state is unknown until a refresh has landed. */
  holding: { promise: Promise<void>; release: () => void } | null;
  /** The server's box is not known (a resync failed or could not see the todo): the next save always goes out. */
  unknownState: boolean;
  /** The box the timed-out save asked for. */
  timedOutIntent: boolean | null;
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
  const inFlightSaves = useRef(0); // requests actually sent and not yet answered or abandoned
  const freeTicks = useRef(0); // ticks started on todos that are not held
  const holds = useRef(new Map<number, TickEntry>());
  const errorId = useRef<number | null>(null);
  const saveTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const saveControllers = useRef(new Set<AbortController>());
  const resyncRef = useRef<() => Promise<void>>(async () => {});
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
        void resyncRef.current();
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
    // A todo whose save timed out waits for its own refresh (`resync`)
    if (holds.current.size > 0) return;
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
        void resyncRef.current();
      }
    })();
    refreshInFlight.current = request;
    return request;
  }, [commit, publishServerCount]);

  /** Free a held todo: its queued ticks may go out now. */
  const release = useCallback((entry: TickEntry, id: number) => {
    entry.holding?.release();
    entry.holding = null;
    holds.current.delete(id);
    if (entry.pending === 0 && ticks.current.get(id) === entry) ticks.current.delete(id);
  }, []);

  /**
   * After a save timed out the server may or may not have applied it. Once no save is on its
   * way, look again (the normal refresh, adopting the server's groups and counts), settle each
   * held todo on what the server says, and let the ticks queued behind it go.
   */
  const resync = useCallback(async (): Promise<void> => {
    const gen = generation.current;
    const signal = aborter.current?.signal;
    if (keyRef.current === null || !signal) return;
    if (holds.current.size === 0 || inFlightSaves.current > 0) return;
    if (loadInFlight.current || refreshInFlight.current) return;
    const before = stateRef.current;
    if (before.loading) return;

    const limit = Math.min(MAX_REFRESH_WINDOW, Math.max(FIRST_WINDOW, before.groups.length));
    const startedAt = freeTicks.current;
    const tab = keyRef.current.slice(0, keyRef.current.indexOf(':'));

    let again = false;
    let request: Promise<void> | null = null;
    request = (async () => {
      try {
        const res = await fetchRef.current({ cursor: null, limit }, signal);
        if (gen !== generation.current) return;
        // Another todo was ticked meanwhile, or a save is on its way: ask again afterwards.
        if (inFlightSaves.current > 0 || freeTicks.current !== startedAt) {
          again = true;
          return;
        }
        const prev = stateRef.current;
        const serverTodos = new Map(res.groups.flatMap((g) => g.todos).map((t) => [t.id, t]));
        let sticky = prev.sticky;
        let counts = res.counts;
        const finals: [number, boolean][] = [];
        let clearError = false;
        for (const [id, entry] of holds.current) {
          const found = serverTodos.get(id);
          // A tab only lists the todos in its state: absent from Open means done, from Done open.
          // With more pages than the window held that guess may be wrong: then it is unknown. All
          // lists both states, so absent there means beyond the window or removed: unknown too.
          if (!found && (res.next_cursor !== null || tab === 'all')) {
            entry.unknownState = true;
            if (entry.pending > 0) finals.push([id, entry.latest]);
            continue;
          }
          const serverState = found ? found.completed : tab === 'open';
          entry.confirmed = serverState;
          entry.unknownState = false;
          const queued = entry.pending > 0;
          const shown = queued ? entry.latest : serverState;
          finals.push([id, shown]);
          if (shown && tab === 'open') sticky = new Set(sticky).add(id);
          if (!queued && errorId.current === id && serverState === entry.timedOutIntent) clearError = true;
        }
        let groups = tab === 'open' ? keepTicked(res.groups, prev.groups, sticky) : res.groups;
        for (const [id, shown] of finals) {
          const entry = holds.current.get(id) as TickEntry;
          const present = groups.some((g) => g.todos.some((t) => t.id === id));
          groups = applyTick(groups, id, shown);
          if (present && !entry.unknownState && shown !== entry.confirmed) counts = shiftCounts(counts, shown);
        }
        cursorRef.current = res.next_cursor;
        publishServerCount(res.counts.open);
        commit({
          ...prev,
          groups,
          counts,
          sticky,
          hasMore: res.next_cursor !== null,
          error: null,
          tickError: clearError ? null : prev.tickError,
          tickErrorText: clearError ? null : prev.tickErrorText,
        });
        if (clearError) errorId.current = null;
        for (const [id, entry] of [...holds.current]) release(entry, id);
      } catch {
        // Could not look: let the queued ticks go rather than hold them for ever
        if (gen === generation.current) {
          for (const [id, entry] of [...holds.current]) {
            entry.unknownState = true;
            release(entry, id);
          }
        }
      } finally {
        if (refreshInFlight.current === request) refreshInFlight.current = null;
        if (again && gen === generation.current) void resyncRef.current();
      }
    })();
    refreshInFlight.current = request;
    return request;
  }, [commit, publishServerCount, release]);
  resyncRef.current = resync;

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
    inFlightSaves.current = 0;
    freeTicks.current = 0;
    holds.current = new Map();
    errorId.current = null;
    commit(initialState(key));
    if (key !== null) void loadMore();
    return () => {
      // Key change or unmount: whatever is still on its way must not land.
      generation.current += 1;
      controller.abort();
      loadInFlight.current = null;
      refreshInFlight.current = null;
      // Saves under way: stop their clocks and requests, and let anything queued behind them go
      saveTimers.current.forEach((t) => clearTimeout(t));
      saveTimers.current.clear();
      saveControllers.current.forEach((c) => c.abort());
      saveControllers.current.clear();
      holds.current.forEach((e) => {
        e.holding?.release();
        e.holding = null;
      });
      holds.current = new Map();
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
          latest: todo.completed,
          holding: null,
          unknownState: false,
          timedOutIntent: null,
        };
        ticks.current.set(id, entry);
      }
      const mine = entry;
      const seq = ++mine.seq;
      mine.pending += 1;
      mine.failed = false;
      mine.latest = completed;
      tickCount.current += 1;
      if (!mine.holding) freeTicks.current += 1;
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
          if (!mine.holding) ticks.current.delete(id);
        }
        if (gen === generation.current) void resyncRef.current();
      };

      const waited = mine.pending > 1 || mine.holding !== null;
      const send = async (): Promise<unknown> => {
        // A todo whose server state is unknown waits for the refresh, however it got here
        let sawHold = false;
        while (mine.holding) {
          sawHold = true;
          await mine.holding.promise;
        }
        if (gen !== generation.current) return SUPERSEDED;
        if (seq !== mine.seq) return SUPERSEDED;
        if ((waited || sawHold) && !mine.unknownState && mine.confirmed === completed) return UNCHANGED;
        return new Promise<unknown>((resolve, reject) => {
          const controller = new AbortController();
          saveControllers.current.add(controller);
          inFlightSaves.current += 1;
          let over = false;
          const finish = () => {
            over = true;
            clearTimeout(timer);
            saveTimers.current.delete(timer);
            saveControllers.current.delete(controller);
            if (gen === generation.current) inFlightSaves.current -= 1;
          };
          // A save that never answers must not hold the todo for ever. The server may still
          // have applied it: this todo is held until a refresh says what the server has.
          const timer = setTimeout(() => {
            if (over || gen !== generation.current) return;
            finish();
            controller.abort();
            let release!: () => void;
            const promise = new Promise<void>((r) => { release = r; });
            mine.holding = { promise, release };
            mine.timedOutIntent = completed;
            holds.current.set(id, mine);
            mine.tail = mine.tail.then(() => promise);
            reject(new SaveTimeout());
          }, SAVE_TIMEOUT_MS);
          saveTimers.current.add(timer);
          let call: Promise<unknown>;
          try {
            call = Promise.resolve(saveRef.current(id, completed, controller.signal));
          } catch (err) {
            finish();
            reject(err);
            return;
          }
          call.then(
            (v) => { if (!over) { finish(); resolve(v); } },
            (e) => { if (!over) { finish(); reject(e); } }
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
            const unknown = mine.unknownState;
            mine.unknownState = false;
            if (was !== completed && !unknown) noteOpenTodoChange(countOwner, countFolder, completed ? -1 : 1);
            if (gen === generation.current) {
              commit({ ...stateRef.current, lastConfirmed: { text: todo.text, completed } });
            }
          }
          settle();
        },
        () => {
          // Only the newest tick for a todo speaks for it; an older one failing late changes nothing.
          if (gen === generation.current && seq === mine.seq) {
            mine.failed = true;
            errorId.current = id;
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
