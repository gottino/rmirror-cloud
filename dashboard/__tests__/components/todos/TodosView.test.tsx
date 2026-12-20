import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { TodoPageGroup, TodosByPageResponse, TodoStatus } from '../../../lib/api';

const getTodosByPage = vi.fn();
const updateTodo = vi.fn();
const nav = vi.hoisted(() => ({ search: '', replace: vi.fn() }));

vi.mock('../../../lib/api', async (orig) => ({
  ...(await orig<typeof import('../../../lib/api')>()),
  getTodosByPage: (...a: unknown[]) => getTodosByPage(...a),
  updateTodo: (...a: unknown[]) => updateTodo(...a),
}));
vi.mock('../../../lib/useApiToken', () => ({
  useApiToken: () => async () => 'tok',
  isDevAuthMode: () => false,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/todos',
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

import { TodosView } from '../../../components/todos/TodosView';

const NOW = new Date(2026, 10, 20, 12, 0);

function group(over: Partial<TodoPageGroup> = {}): TodoPageGroup {
  return {
    notebook_id: 7, notebook_uuid: 'nb-7', notebook_name: 'Kitchen', full_path: null,
    page_id: 12, page_number: 12, title: 'Call with Marta', written_on: '2026-11-14',
    last_todo_at: '2026-11-14T09:00:00', todos: [], sent_to: [], ...over,
  };
}

const kitchen = group({
  todos: [
    { id: 10, text: 'Order tiles', completed: true },
    { id: 11, text: 'Measure alcove', completed: false },
  ],
  sent_to: ['Todoist'],
});
const journal = group({
  notebook_id: 8, notebook_name: 'Journal', page_id: 30, page_number: 118, title: null, written_on: null,
  last_todo_at: '2026-11-10T09:00:00',
  todos: [
    { id: 20, text: 'Book dentist', completed: false },
    { id: 21, text: 'Renew passport', completed: true },
  ],
});
const third = group({
  notebook_id: 9, notebook_name: 'Ideas', page_id: 40, page_number: 3, title: 'Plans', written_on: '2026-11-01',
  last_todo_at: '2026-11-01T09:00:00', todos: [{ id: 30, text: 'Sketch shelf', completed: false }],
});

const response = (groups: TodoPageGroup[], over: Partial<TodosByPageResponse> = {}): TodosByPageResponse => ({
  groups, counts: { open: 2, done: 2, pages: 3 }, next_cursor: null, ...over,
});

/** Answers like the server: groups keep only the todos the tab asks for. */
function serve(groups: TodoPageGroup[] = [kitchen, journal, third]) {
  getTodosByPage.mockImplementation(async (_t: string, o: { status: TodoStatus }) => {
    const keep = (t: { completed: boolean }) => (o.status === 'all' ? true : o.status === 'done' ? t.completed : !t.completed);
    return response(
      groups.map((g) => ({ ...g, todos: g.todos.filter(keep) })).filter((g) => g.todos.length > 0)
    );
  });
}

const renderView = (props: { folder?: string | null; folderName?: string | null } = {}) =>
  render(<TodosView folder={props.folder ?? null} folderName={props.folderName ?? null} now={NOW} />);

beforeEach(() => {
  getTodosByPage.mockReset();
  updateTodo.mockReset();
  updateTodo.mockResolvedValue({ id: 0, completed: true });
  nav.search = '';
  nav.replace.mockReset();
});

describe('TodosView', () => {
  it('shows tabs with counts and the lead', async () => {
    serve();
    renderView();
    expect(await screen.findByRole('heading', { level: 1, name: '2 open todos.' })).toBeInTheDocument();
    expect(screen.getByText('From 3 pages. Tick a box here or on paper.')).toBeInTheDocument();
    const tabs = screen.getByRole('tablist', { name: 'Show' });
    expect(within(tabs).getByRole('tab', { name: 'Open 2' })).toHaveAttribute('aria-selected', 'true');
    expect(within(tabs).getByRole('tab', { name: 'Done 2' })).toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: 'All 4' })).toBeInTheDocument();
  });

  it('heads groups "Notebook · Title" or "Notebook page N" with a date', async () => {
    serve();
    renderView();
    const first = (await screen.findByRole('heading', { level: 2, name: /Kitchen/ }));
    expect(first).toHaveTextContent('Kitchen · Call with Marta');
    expect(within(first.closest('article') as HTMLElement).getByText('14 Nov')).toBeInTheDocument();
    const second = screen.getByRole('heading', { level: 2, name: /Journal/ });
    expect(second).toHaveTextContent('Journal page 118');
    expect(within(first).getByRole('link', { name: 'Kitchen' })).toHaveAttribute('href', '/notebooks/7?page=12');
  });

  it('renders todos as checkboxes and ticks one', async () => {
    serve();
    renderView();
    const box = await screen.findByRole('checkbox', { name: 'Measure alcove' });
    expect(box).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(box);
    expect(screen.getByRole('checkbox', { name: 'Measure alcove' })).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(updateTodo).toHaveBeenCalledWith('tok', 11, { completed: true }, expect.any(AbortSignal)));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('1 open todo.');
  });

  it('announces only once the save is confirmed, not on failure', async () => {
    serve();
    let finish!: () => void;
    updateTodo.mockReturnValueOnce(new Promise((r) => { finish = () => r({ id: 11, completed: true }); }));
    renderView();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Measure alcove' }));
    await waitFor(() => expect(updateTodo).toHaveBeenCalled());
    expect(screen.queryByText('Ticked: Measure alcove')).not.toBeInTheDocument();
    finish();
    expect(await screen.findByText('Ticked: Measure alcove')).toBeInTheDocument();
  });

  it('does not announce a failed save as ticked', async () => {
    serve();
    updateTodo.mockRejectedValue(new Error('offline'));
    renderView();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Measure alcove' }));
    await screen.findByRole('alert');
    expect(screen.queryByText(/^Ticked/)).not.toBeInTheDocument();
  });

  it('removes an unticked todo from the done tab at once', async () => {
    nav.search = 'show=done';
    serve();
    renderView();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Order tiles' }));
    expect(screen.queryByRole('checkbox', { name: 'Order tiles' })).not.toBeInTheDocument();
    await waitFor(() => expect(updateTodo).toHaveBeenCalledWith('tok', 10, { completed: false }, expect.any(AbortSignal)));
  });

  it('drops a todo ticked in the open tab at the next load', async () => {
    serve();
    const { unmount } = renderView();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Measure alcove' }));
    expect(screen.getByRole('checkbox', { name: 'Measure alcove' })).toBeInTheDocument();
    unmount();
    // The server now has it done
    serve([
      group({ todos: [{ id: 10, text: 'Order tiles', completed: true }, { id: 11, text: 'Measure alcove', completed: true }], sent_to: ['Todoist'] }),
      journal, third,
    ]);
    renderView();
    await screen.findByRole('checkbox', { name: 'Book dentist' });
    expect(screen.queryByRole('checkbox', { name: 'Measure alcove' })).not.toBeInTheDocument();
  });

  it('says so on an empty done tab, with no "From N pages" line', async () => {
    nav.search = 'show=done';
    getTodosByPage.mockResolvedValue(response([], { counts: { open: 2, done: 0, pages: 1 } }));
    renderView();
    expect(await screen.findByRole('heading', { level: 1, name: 'Nothing ticked off yet.' })).toBeInTheDocument();
    expect(screen.queryByText(/From \d+ pages?/)).not.toBeInTheDocument();
  });

  it('says no open todos when everything is done, with no "From N pages" line', async () => {
    getTodosByPage.mockResolvedValue(response([], { counts: { open: 0, done: 3, pages: 2 } }));
    renderView();
    expect(await screen.findByRole('heading', { level: 1, name: 'No open todos.' })).toBeInTheDocument();
    expect(screen.queryByText(/From \d+ pages?/)).not.toBeInTheDocument();
  });

  it('announces a tick once, politely', async () => {
    serve();
    renderView();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Measure alcove' }));
    await screen.findByText('Ticked: Measure alcove');
    const live = screen.getAllByRole('status').filter((n) => n.textContent?.includes('Measure alcove'));
    expect(live).toHaveLength(1);
    expect(live[0]).toHaveTextContent('Ticked: Measure alcove');
  });

  it('keeps a ticked todo in the open tab until the tab changes', async () => {
    serve();
    renderView();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Measure alcove' }));
    expect(screen.getByRole('checkbox', { name: 'Measure alcove' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /^Done/ }));
    await waitFor(() => expect(getTodosByPage).toHaveBeenLastCalledWith('tok', expect.objectContaining({ status: 'done' }), expect.anything()));
    expect(nav.replace).toHaveBeenCalledWith('/todos?show=done', { scroll: false });
  });

  it('opens on the tab named in the URL', async () => {
    nav.search = 'show=done';
    serve();
    renderView();
    expect(await screen.findByRole('tab', { name: /^Done/ })).toHaveAttribute('aria-selected', 'true');
    expect(getTodosByPage).toHaveBeenCalledWith('tok', expect.objectContaining({ status: 'done' }), expect.anything());
  });

  it('keeps the folder in the tab link', async () => {
    nav.search = 'folder=house';
    serve();
    renderView({ folder: 'house', folderName: 'House' });
    fireEvent.click(await screen.findByRole('tab', { name: /^All/ }));
    expect(nav.replace).toHaveBeenCalledWith('/todos?folder=house&show=all', { scroll: false });
  });

  it('shows where a page’s todos went and links to the page', async () => {
    serve();
    renderView();
    const article = (await screen.findByRole('heading', { level: 2, name: /Kitchen/ })).closest('article') as HTMLElement;
    expect(within(article).getByText('Sent to')).toBeInTheDocument();
    expect(within(article).getByText('Todoist')).toBeInTheDocument();
    expect(within(article).getByRole('link', { name: 'Go to the page' })).toHaveAttribute('href', '/notebooks/7?page=12');
    const other = screen.getByRole('heading', { level: 2, name: /Journal/ }).closest('article') as HTMLElement;
    expect(within(other).getByText('Stays here, not sent to any app')).toBeInTheDocument();
  });

  it('explains how todos appear when there are none', async () => {
    getTodosByPage.mockResolvedValue(response([], { counts: { open: 0, done: 0, pages: 0 } }));
    renderView();
    expect(await screen.findByText('Draw a box in front of a line on your reMarkable and it shows up here.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'No open todos.' })).toBeInTheDocument();
  });

  it('says so when a tick fails, naming the todo', async () => {
    serve();
    updateTodo.mockRejectedValue(new Error('offline'));
    renderView();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Measure alcove' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Couldn’t save that. The box is back as it was.');
    expect(alert).toHaveTextContent('Measure alcove');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Measure alcove' })).toHaveAttribute('aria-checked', 'false'));
  });

  it('asks for the folder and names it in the lead', async () => {
    serve();
    renderView({ folder: 'house', folderName: 'House' });
    expect(await screen.findByRole('heading', { level: 1, name: '2 open todos in House.' })).toBeInTheDocument();
    expect(getTodosByPage).toHaveBeenCalledWith('tok', expect.objectContaining({ folder: 'house' }), expect.anything());
  });

  it('shows earlier pages on request', async () => {
    getTodosByPage
      .mockResolvedValueOnce(response([kitchen], { next_cursor: 'c1' }))
      .mockResolvedValueOnce(response([third]));
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Show earlier pages' }));
    expect(await screen.findByRole('checkbox', { name: 'Sketch shelf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show earlier pages' })).not.toBeInTheDocument();
  });

  it('offers to try again when loading fails', async () => {
    getTodosByPage.mockRejectedValueOnce(new Error('down'));
    serve();
    renderView();
    expect(await screen.findByText('The todos couldn’t be loaded.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('checkbox', { name: 'Measure alcove' })).toBeInTheDocument();
  });

  it('has one h1 and no group whose todos are all hidden', async () => {
    serve([kitchen, group({ page_id: 99, notebook_name: 'Empty', todos: [{ id: 50, text: 'Gone', completed: true }] })]);
    renderView();
    await screen.findByRole('checkbox', { name: 'Measure alcove' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByText('Empty')).not.toBeInTheDocument();
  });
});
