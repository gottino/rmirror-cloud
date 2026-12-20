import type { PageTodo, TodoCounts, TodoPageGroup, TodoStatus } from '@/lib/api';
import { formatWrittenOn } from '@/lib/pageMeta';
import { parseServerDate } from '@/lib/serverDate';

export const TABS: { key: TodoStatus; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'done', label: 'Done' },
  { key: 'all', label: 'All' },
];

/** Headline and supporting line above the list. */
export function todosLead(input: {
  tab: TodoStatus;
  counts: TodoCounts;
  folderName: string | null;
}): { headline: string; line: string } {
  const { tab, counts, folderName } = input;
  const where = folderName ? ` in ${folderName}` : '';
  let headline: string;
  if (tab === 'done') {
    headline = counts.done === 1 ? `1 todo done${where}.` : `${counts.done} todos done${where}.`;
  } else if (counts.open === 0) {
    headline = `No open todos${where}.`;
  } else {
    headline = counts.open === 1 ? `1 open todo${where}.` : `${counts.open} open todos${where}.`;
  }
  const line =
    counts.open + counts.done > 0
      ? `From ${counts.pages === 1 ? '1 page' : `${counts.pages} pages`}. Tick a box here or on paper.`
      : 'Draw a box in front of a line on your reMarkable and it shows up here.';
  return { headline, line };
}

/** Parts of a group heading: "Notebook · Title", or "Notebook page N" without a title. */
export function groupHeading(g: TodoPageGroup): { notebook: string; title: string | null; meta: string | null } {
  if (g.title) return { notebook: g.notebook_name, title: g.title, meta: null };
  return {
    notebook: g.notebook_name,
    title: null,
    meta: g.page_number === null ? null : `page ${g.page_number}`,
  };
}

/** The day the page was written, else the day of its newest todo (local), like '15 Nov'. */
export function groupDate(g: TodoPageGroup, now: Date = new Date()): string {
  if (g.written_on) return formatWrittenOn(g.written_on, now);
  const d = parseServerDate(g.last_todo_at);
  if (!d) return '';
  const iso = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  return formatWrittenOn(iso, now);
}

export function pageHref(g: TodoPageGroup): string {
  // No ?page= below 1: the notebook page would ignore it anyway
  return g.page_number === null || g.page_number < 1
    ? `/notebooks/${g.notebook_id}`
    : `/notebooks/${g.notebook_id}?page=${g.page_number}`;
}

/** A copy of the groups with one todo's box set. */
export function applyTick(groups: TodoPageGroup[], id: number, completed: boolean): TodoPageGroup[] {
  return groups.map((g) =>
    g.todos.some((t) => t.id === id)
      ? { ...g, todos: g.todos.map((t) => (t.id === id ? { ...t, completed } : t)) }
      : g
  );
}

export function shiftCounts(counts: TodoCounts, completed: boolean): TodoCounts {
  // Never below 0: a rollback racing a refresh could otherwise show "-1 open todos"
  return completed
    ? { ...counts, open: Math.max(0, counts.open - 1), done: counts.done + 1 }
    : { ...counts, open: counts.open + 1, done: Math.max(0, counts.done - 1) };
}

/** The todos a group shows in a tab; todos ticked in this view stay in the open tab. */
export function visibleTodos(g: TodoPageGroup, tab: TodoStatus, sticky: ReadonlySet<number>): PageTodo[] {
  if (tab === 'all') return g.todos;
  if (tab === 'done') return g.todos.filter((t) => t.completed);
  return g.todos.filter((t) => !t.completed || sticky.has(t.id));
}

/** Put todos ticked in this view back into a refreshed list that no longer contains them. */
export function keepTicked(
  fresh: TodoPageGroup[],
  previous: TodoPageGroup[],
  sticky: ReadonlySet<number>
): TodoPageGroup[] {
  let result = fresh;
  for (const id of sticky) {
    if (result.some((g) => g.todos.some((t) => t.id === id))) continue;
    const prevIndex = previous.findIndex((g) => g.todos.some((t) => t.id === id));
    if (prevIndex === -1) continue;
    const prevGroup = previous[prevIndex];
    const todo = prevGroup.todos.find((t) => t.id === id) as PageTodo;

    const at = result.findIndex((g) => g.page_id === prevGroup.page_id);
    if (at !== -1) {
      const todos = [...result[at].todos, todo].sort((a, b) => a.id - b.id);
      result = result.map((g, i) => (i === at ? { ...g, todos } : g));
      continue;
    }

    // The page is gone from the refresh: restore it after its nearest surviving predecessor
    let insertAt = 0;
    for (let i = prevIndex - 1; i >= 0; i--) {
      const found = result.findIndex((g) => g.page_id === previous[i].page_id);
      if (found !== -1) {
        insertAt = found + 1;
        break;
      }
    }
    result = [...result.slice(0, insertAt), prevGroup, ...result.slice(insertAt)];
  }
  return result;
}
