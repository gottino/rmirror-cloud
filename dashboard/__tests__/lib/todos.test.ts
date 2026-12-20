import { describe, it, expect } from 'vitest';
import type { PageTodo, TodoPageGroup } from '../../lib/api';
import {
  TABS,
  applyTick,
  groupDate,
  groupHeading,
  keepTicked,
  pageHref,
  shiftCounts,
  todosLead,
  visibleTodos,
} from '../../lib/todos';

const now = new Date(2026, 10, 16, 12, 0);

const t = (id: number, completed: boolean): PageTodo => ({ id, text: `todo ${id}`, completed });
const g = (over: Partial<TodoPageGroup> = {}): TodoPageGroup => ({
  notebook_id: 7,
  notebook_uuid: 'nb-7',
  notebook_name: 'Kitchen',
  full_path: null,
  page_id: 1,
  page_number: 12,
  title: null,
  written_on: null,
  last_todo_at: new Date(2026, 10, 15, 9).toISOString(),
  todos: [],
  sent_to: [],
  ...over,
});

describe('todos', () => {
  it('names the tabs', () => {
    expect(TABS).toEqual([
      { key: 'open', label: 'Open' },
      { key: 'done', label: 'Done' },
      { key: 'all', label: 'All' },
    ]);
  });

  it('writes the lead', () => {
    expect(todosLead({ tab: 'open', counts: { open: 12, done: 4, pages: 6 }, folderName: null }))
      .toEqual({ headline: '12 open todos.', line: 'From 6 pages. Tick a box here or on paper.' });
    expect(todosLead({ tab: 'open', counts: { open: 0, done: 3, pages: 1 }, folderName: 'House' }))
      .toEqual({ headline: 'No open todos in House.', line: 'From 1 page. Tick a box here or on paper.' });
    expect(todosLead({ tab: 'open', counts: { open: 1, done: 0, pages: 1 }, folderName: null }).headline)
      .toBe('1 open todo.');
    expect(todosLead({ tab: 'done', counts: { open: 2, done: 1, pages: 2 }, folderName: null }).headline)
      .toBe('1 todo done.');
    expect(todosLead({ tab: 'done', counts: { open: 2, done: 5, pages: 2 }, folderName: 'House' }).headline)
      .toBe('5 todos done in House.');
    expect(todosLead({ tab: 'all', counts: { open: 0, done: 0, pages: 0 }, folderName: null }))
      .toEqual({ headline: 'No open todos.', line: 'Draw a box in front of a line on your reMarkable and it shows up here.' });
  });

  it('heads a group by title or page number', () => {
    expect(groupHeading(g({ notebook_name: 'Kitchen', title: 'Call with Marta' })))
      .toEqual({ notebook: 'Kitchen', title: 'Call with Marta', meta: null });
    expect(groupHeading(g({ notebook_name: 'Journal', title: null, page_number: 118 })))
      .toEqual({ notebook: 'Journal', title: null, meta: 'page 118' });
    expect(groupHeading(g({ notebook_name: 'Journal', title: null, page_number: null })))
      .toEqual({ notebook: 'Journal', title: null, meta: null });
  });

  it('dates a group by its written date, else its newest todo', () => {
    expect(groupDate(g({ written_on: '2026-11-14' }), now)).toBe('14 Nov');
    expect(groupDate(g({ written_on: null, last_todo_at: new Date(2025, 11, 3, 9).toISOString() }), now))
      .toBe('3 Dec 2025');
  });

  it('dates a group from a zone-less server timestamp as UTC', () => {
    // 23:30 UTC on 15 Nov is 00:30 on 16 Nov in Zurich
    expect(groupDate(g({ written_on: null, last_todo_at: '2026-11-15T23:30:00' }), now)).toBe('16 Nov');
  });

  it('links to the page', () => {
    expect(pageHref(g({ notebook_id: 7, page_number: 12 }))).toBe('/notebooks/7?page=12');
    expect(pageHref(g({ notebook_id: 7, page_number: null }))).toBe('/notebooks/7');
    expect(pageHref(g({ notebook_id: 7, page_number: 0 }))).toBe('/notebooks/7');
    expect(pageHref(g({ notebook_id: 7, page_number: -3 }))).toBe('/notebooks/7');
  });

  it('ticks without mutating and shifts the counts', () => {
    const groups = [g({ page_id: 1, todos: [t(5, false)] }), g({ page_id: 2, todos: [t(8, false)] })];
    const next = applyTick(groups, 5, true);
    expect(next).not.toBe(groups);
    expect(next[0].todos[0].completed).toBe(true);
    expect(groups[0].todos[0].completed).toBe(false);
    expect(next[1]).toBe(groups[1]);
    expect(shiftCounts({ open: 2, done: 1, pages: 1 }, true)).toEqual({ open: 1, done: 2, pages: 1 });
    expect(shiftCounts({ open: 2, done: 1, pages: 1 }, false)).toEqual({ open: 3, done: 0, pages: 1 });
    // A rollback racing a refresh must not read "-1 open todos"
    expect(shiftCounts({ open: 0, done: 0, pages: 1 }, true)).toEqual({ open: 0, done: 1, pages: 1 });
    expect(shiftCounts({ open: 0, done: 0, pages: 1 }, false)).toEqual({ open: 1, done: 0, pages: 1 });
  });

  it('shows todos by tab', () => {
    const group = g({ todos: [t(5, true), t(6, false), t(7, true)] });
    expect(visibleTodos(group, 'open', new Set()).map((x) => x.id)).toEqual([6]);
    expect(visibleTodos(group, 'done', new Set()).map((x) => x.id)).toEqual([5, 7]);
    expect(visibleTodos(group, 'all', new Set()).map((x) => x.id)).toEqual([5, 6, 7]);
  });

  it('keeps a ticked todo visible in the open tab', () => {
    const sticky = new Set([5]);
    expect(visibleTodos(g({ todos: [t(5, true), t(6, false), t(7, true)] }), 'open', sticky).map((x) => x.id))
      .toEqual([5, 6]);
  });

  it('puts a ticked todo back when a refresh drops it', () => {
    const prev = [g({ page_id: 1, todos: [t(5, true), t(6, false)] }), g({ page_id: 2, todos: [t(8, true)] })];
    const fresh = [g({ page_id: 1, todos: [t(6, false)] })];
    expect(keepTicked(fresh, prev, new Set([5, 8])).map((x) => [x.page_id, x.todos.map((y) => y.id)]))
      .toEqual([[1, [5, 6]], [2, [8]]]);
  });

  it('re-inserts a vanished group at its place among its neighbours', () => {
    const prev = [
      g({ page_id: 1, todos: [t(1, false)] }),
      g({ page_id: 2, todos: [t(2, true)] }),
      g({ page_id: 3, todos: [t(3, false)] }),
    ];
    const fresh = [g({ page_id: 1, todos: [t(1, false)] }), g({ page_id: 3, todos: [t(3, false)] })];
    expect(keepTicked(fresh, prev, new Set([2])).map((x) => x.page_id)).toEqual([1, 2, 3]);
  });

  it('leaves fresh alone when nothing is sticky or nothing is missing', () => {
    const fresh = [g({ page_id: 1, todos: [t(1, false)] })];
    expect(keepTicked(fresh, [], new Set([1]))).toEqual(fresh);
    expect(keepTicked(fresh, fresh, new Set())).toEqual(fresh);
  });
});
