'use client';

import { useCallback, useRef, useState, type KeyboardEvent } from 'react';
import { useAuth } from '@clerk/nextjs';
import { useRouter, useSearchParams } from 'next/navigation';
import { getTodosByPage, updateTodo, type TodoCounts, type TodoStatus } from '@/lib/api';
import { TABS, todosLead } from '@/lib/todos';
import { useTodos, type FetchTodos, type SaveTick } from '@/lib/useTodos';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { Skeleton } from '@/components/Skeleton';
import { TodoGroupEntry } from '@/components/todos/TodoGroupEntry';
import { cn } from '@/lib/cn';

const parseShow = (value: string | null): TodoStatus => (value === 'done' || value === 'all' ? value : 'open');

const linkButton = 'text-sm underline underline-offset-4 hover:text-muted-foreground';

export interface TodosViewProps {
  folder: string | null;
  folderName: string | null;
  now?: Date;
}

/** Every todo found in the handwritten notebooks, grouped by the page it was written on. */
export function TodosView({ folder, folderName, now }: TodosViewProps) {
  const getToken = useApiToken();
  const { isSignedIn } = useAuth();
  const signedIn = isDevAuthMode() || !!isSignedIn;
  const router = useRouter();
  const searchParams = useSearchParams();

  // The tab lives in the URL (?show=) so Back works; local state keeps it responsive
  const urlTab = parseShow(searchParams.get('show'));
  const [tab, setTab] = useState<TodoStatus>(urlTab);
  const [seenUrlTab, setSeenUrlTab] = useState(urlTab);
  if (urlTab !== seenUrlTab) {
    setSeenUrlTab(urlTab);
    setTab(urlTab);
  }
  const chooseTab = (next: TodoStatus) => {
    if (next === tab) return;
    setTab(next);
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'open') params.delete('show');
    else params.set('show', next);
    router.replace(params.toString() ? `/todos?${params}` : '/todos', { scroll: false });
  };

  const fetchTodos = useCallback<FetchTodos>(
    async ({ cursor, limit }, signal) => {
      const token = await getToken();
      if (token === null) throw new Error('Failed to get authentication token');
      return getTodosByPage(token, { status: tab, folder, limit, cursor }, signal);
    },
    [getToken, tab, folder]
  );
  // One polite announcement per tick, made once the save is confirmed; a failed save
  // is the alert line's business. The text comes from what is on screen.
  const [announcement, setAnnouncement] = useState('');
  const textOf = useRef(new Map<number, string>());
  const saveTick = useCallback<SaveTick>(
    async (id, completed) => {
      const token = await getToken();
      if (token === null) throw new Error('Failed to get authentication token');
      const saved = await updateTodo(token, id, { completed });
      const text = textOf.current.get(id);
      if (text) setAnnouncement(`${completed ? 'Ticked' : 'Unticked'}: ${text}`);
      return saved;
    },
    [getToken]
  );

  const { groups, counts, hasMore, loading, error, tickError, tickErrorText, sticky, loadMore, tick } = useTodos(
    signedIn ? `${tab}:${folder ?? 'all'}` : null,
    fetchTodos,
    saveTick
  );

  textOf.current = new Map(groups.flatMap((g) => g.todos).map((t) => [t.id, t.text]));

  // The tabs keep the last counts while another tab loads, so they do not blink
  const lastCounts = useRef<TodoCounts | null>(null);
  if (counts) lastCounts.current = counts;
  const shownCounts = counts ?? lastCounts.current;


  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = TABS[(index + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    chooseTab(next.key);
    (e.currentTarget.parentElement?.querySelector(`[data-tab="${next.key}"]`) as HTMLElement | null)?.focus();
  };

  const tabCount = (key: TodoStatus) =>
    !shownCounts ? null : key === 'open' ? shownCounts.open : key === 'done' ? shownCounts.done : shownCounts.open + shownCounts.done;

  const tabs = (
    <div role="tablist" aria-label="Show" className="mb-8 flex flex-wrap gap-x-4 gap-y-0 border-b border-border sm:gap-x-6">
      {TABS.map((t, i) => {
        const selected = tab === t.key;
        const n = tabCount(t.key);
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            data-tab={t.key}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => chooseTab(t.key)}
            onKeyDown={(e) => onTabKey(e, i)}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 pb-2.5 font-display text-[15px] font-medium sm:text-base',
              selected ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            {t.label}
            {n !== null && <span className="ml-1.5 text-[13px] font-normal tabular-nums text-muted-foreground"> {n}</span>}
          </button>
        );
      })}
    </div>
  );

  const live = <p role="status" className="sr-only">{announcement}</p>;

  if (!counts) {
    return (
      <div className="max-w-[860px]">
        {live}
        {tabs}
        {error ? (
          <div>
            <h1 className="sr-only">Todos</h1>
            <p role="alert" className="text-sm text-status-wait">The todos couldn’t be loaded.</p>
            <button type="button" onClick={() => void loadMore()} className={cn(linkButton, 'mt-2')}>Try again</button>
          </div>
        ) : (
          <div role="status" aria-label="Loading todos" aria-busy="true">
            <h1 className="sr-only">Todos</h1>
            <Skeleton className="mb-3 h-11 w-2/3 max-w-md" />
            <Skeleton className="mb-10 h-5 w-1/2 max-w-sm" />
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="mb-6 h-24 w-full" />
            ))}
          </div>
        )}
      </div>
    );
  }

  const base = todosLead({ tab, counts, folderName });
  const nothingAtAll = counts.open + counts.done === 0;
  const tabEmpty = tab === 'done' ? counts.done === 0 : tab === 'open' ? counts.open === 0 : nothingAtAll;
  // An empty tab says so in a line of its own; "From N pages" only sits above a list
  const lead = {
    headline: tab === 'done' && counts.done === 0 ? 'Nothing ticked off yet.' : base.headline,
    line: !tabEmpty ? base.line : nothingAtAll ? base.line : null,
  };

  return (
    <div className="max-w-[860px]">
      {live}
      {tabs}
      <h1 className="mb-2 font-display text-[32px] font-bold leading-none tracking-[-0.035em] text-foreground sm:text-[44px]">
        {lead.headline}
      </h1>
      {lead.line && <p className="mb-2 text-[16.5px] text-muted-foreground sm:text-lg">{lead.line}</p>}

      {tickError && (
        <p role="alert" className="mt-4 text-sm text-status-wait">
          <span>{tickError}</span> <span>“{tickErrorText}”</span>
        </p>
      )}

      <div className="mt-6">
        {groups.map((g) => (
          <TodoGroupEntry key={g.page_id} group={g} tab={tab} sticky={sticky} onTick={tick} now={now} />
        ))}
      </div>

      {error && <p role="alert" className="mt-6 text-sm text-status-wait">Earlier pages couldn’t be loaded.</p>}
      {hasMore && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadMore()}
          className={cn(linkButton, 'mt-6 disabled:text-muted-foreground')}
        >
          {error || !loading ? 'Show earlier pages' : 'Loading earlier pages'}
        </button>
      )}
    </div>
  );
}
