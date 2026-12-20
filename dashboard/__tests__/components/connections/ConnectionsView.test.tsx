import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { connectionStates, type ConnectionsData } from '../../../lib/connections';
import type { IntegrationConfig } from '../../../lib/api';

const { api, trackEvent, reload, hook } = vi.hoisted(() => ({
  api: {
    getNotionOAuthUrl: vi.fn(),
    listNotionDatabases: vi.fn(),
    selectNotionDatabase: vi.fn(),
    createNotionDatabase: vi.fn(),
    testIntegrationConnection: vi.fn(),
    deleteIntegration: vi.fn(),
    enableObsidian: vi.fn(),
    regenerateObsidianKey: vi.fn(),
    disableObsidian: vi.fn(),
    getTodoistOAuthUrl: vi.fn(),
    getTodoistProjects: vi.fn(),
    createTodoistProject: vi.fn(),
    setTodoistProject: vi.fn(),
    disconnectTodoist: vi.fn(),
  } as Record<string, ReturnType<typeof vi.fn>>,
  trackEvent: vi.fn(),
  reload: vi.fn(),
  hook: { current: {} as Record<string, unknown> },
}));

vi.mock('../../../lib/api', async (orig) => ({ ...(await orig<typeof import('../../../lib/api')>()), ...Object.fromEntries(Object.entries(api).map(([k]) => [k, (...a: unknown[]) => api[k](...a)])) }));
vi.mock('../../../lib/analytics', () => ({ trackEvent: (e: unknown) => trackEvent(e) }));
vi.mock('../../../lib/useApiToken', () => ({ useApiToken: () => async () => 'tok' }));
vi.mock('../../../lib/useConnections', () => ({ useConnections: () => hook.current }));

import { ConnectionsView } from '../../../components/connections/ConnectionsView';

const NOW = new Date('2026-12-20T12:00:00Z');
const cfg = (target: string, over: Partial<IntegrationConfig> = {}): IntegrationConfig => ({
  id: 1, target_name: target, is_enabled: true, created_at: '2026-11-01T10:00:00', updated_at: '2026-11-01T10:00:00',
  last_synced_at: '2026-12-20T11:58:00', ...over,
});
const three = (over: Partial<ConnectionsData> = {}): ConnectionsData => ({
  integrations: [cfg('notion')],
  obsidian: { enabled: true, last_sync: '2026-12-20T11:58:00', total_notebooks_synced: 212, total_pages_synced: 900, pending_notebooks: 3 },
  todoist: { connected: true, project_id: 'p1', project_name: 'reMarkable', last_sync: '2026-12-19T09:00:00', todos_synced: 11 },
  ...over,
});
const none = (): ConnectionsData => ({ integrations: [], obsidian: null, todoist: null });

function feed(data: ConnectionsData | null, extra: Record<string, unknown> = {}) {
  hook.current = { data, states: data ? connectionStates(data) : null, loading: !data, error: null, reload, ...extra };
}
const row = (name: string, nth = 0) => screen.getAllByRole('heading', { level: 3, name })[nth].closest('section') as HTMLElement;
const view = (props: Parameters<typeof ConnectionsView>[0] = {}) => render(<ConnectionsView now={NOW} {...props} />);

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  trackEvent.mockReset();
  reload.mockReset().mockResolvedValue(undefined);
  feed(three());
});

describe('ConnectionsView', () => {
  it('states where things go', () => {
    view();
    expect(screen.getByRole('heading', { level: 1, name: 'Pages go to Notion and Obsidian.' })).toBeInTheDocument();
    expect(screen.getByText('Todos go to Todoist.')).toBeInTheDocument();
  });

  it('groups rows under Pages and Todos and ends on Readwise', () => {
    view();
    const headings = screen.getAllByRole('heading').map((h) => [h.tagName, h.textContent]);
    expect(headings.slice(1)).toEqual([
      ['H2', 'Pages Sent as soon as they are transcribed'], ['H3', 'Notion'], ['H3', 'Obsidian'],
      ['H2', 'Todos Lines you wrote with a box in front'], ['H3', 'Todoist'], ['H3', 'Notion'],
    ]);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText('Readwise, for highlights, is planned and not built yet.')).toBeInTheDocument();
  });

  it('asks before disconnecting, inside the row, without window.confirm', async () => {
    api.disconnectTodoist.mockResolvedValue({});
    const confirmSpy = vi.spyOn(window, 'confirm');
    view();
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
    expect(within(row('Todoist')).getByRole('heading', { level: 4, name: 'Disconnect Todoist?' })).toBeInTheDocument();
    expect(within(row('Todoist')).getByText('Tasks already in Todoist stay there. New todos stay in rMirror only.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep connected' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Keep connected' }));
    expect(api.disconnectTodoist).not.toHaveBeenCalled();
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(api.disconnectTodoist).toHaveBeenCalledTimes(1));
    expect(trackEvent).toHaveBeenCalledWith({ name: 'integration_disconnected', data: { service: 'todoist' } });
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('shows a failed disconnect in the panel and keeps it open', async () => {
    api.deleteIntegration.mockRejectedValue(new Error('server said no'));
    view();
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('server said no')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Disconnect Notion?' })).toBeInTheDocument();
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('picks a Notion database from the list or makes a new one', async () => {
    api.listNotionDatabases.mockResolvedValue([
      { id: 'db1', title: 'Notebooks' }, { id: 'db2', title: 'Reading list' },
    ]);
    api.selectNotionDatabase.mockResolvedValue({});
    api.createNotionDatabase.mockResolvedValue({});
    view();
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Change database' }));
    expect(screen.getByText('Loading your Notion databases…')).toBeInTheDocument();
    expect(screen.getByText('Pages already sent stay in the old database.')).toBeInTheDocument();
    const first = await screen.findByRole('radio', { name: 'Notebooks' });
    expect(first).toBeChecked();
    expect(first).toHaveFocus();
    fireEvent.click(screen.getByRole('radio', { name: 'Reading list' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use this database' }));
    await waitFor(() => expect(api.selectNotionDatabase).toHaveBeenCalledWith('tok', 'db2', 'notebooks'));
    expect(trackEvent).toHaveBeenCalledWith({ name: 'notion_database_configured', data: { action: 'select' } });
    await waitFor(() => expect(screen.queryByRole('radio')).not.toBeInTheDocument());
    expect(reload).toHaveBeenCalled();

    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Change database' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Make a new one called “rMirror”' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use this database' }));
    await waitFor(() => expect(api.createNotionDatabase).toHaveBeenCalledWith('tok', 'rMirror', 'notebooks'));
    expect(trackEvent).toHaveBeenCalledWith({ name: 'notion_database_configured', data: { action: 'create' } });
  });

  it('sends todos to a Notion database of their own', async () => {
    api.listNotionDatabases.mockResolvedValue([{ id: 'db9', title: 'Tasks' }]);
    api.selectNotionDatabase.mockResolvedValue({});
    view();
    fireEvent.click(within(row('Notion', 1)).getByRole('button', { name: 'Send todos to Notion' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Tasks' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use this database' }));
    await waitFor(() => expect(api.selectNotionDatabase).toHaveBeenCalledWith('tok', 'db9', 'todos'));
  });

  it('picks or creates a Todoist project, the current one checked first', async () => {
    api.getTodoistProjects.mockResolvedValue([
      { id: 'p0', name: 'House', is_inbox_project: false }, { id: 'p1', name: 'reMarkable', is_inbox_project: false },
    ]);
    api.createTodoistProject.mockResolvedValue({ id: 'p9', name: 'reMarkable Notes', is_inbox_project: false });
    api.setTodoistProject.mockResolvedValue({});
    view();
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Change project' }));
    expect(await screen.findByRole('radio', { name: 'reMarkable' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Make a new one called “reMarkable Notes”' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use this project' }));
    await waitFor(() => expect(api.setTodoistProject).toHaveBeenCalledWith('tok', 'p9', 'reMarkable Notes'));
    expect(api.createTodoistProject).toHaveBeenCalledWith('tok', 'reMarkable Notes');
    expect(trackEvent).toHaveBeenCalledWith({ name: 'todoist_project_configured', data: { project_id: 'p9' } });
  });

  it('shows the Obsidian key once', async () => {
    feed(none());
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    api.enableObsidian.mockResolvedValue({ api_key: 'rm_obs_secret_123', enabled: true });
    view();
    fireEvent.click(within(row('Obsidian')).getByRole('button', { name: 'Connect Obsidian' }));
    expect(await screen.findByText('rm_obs_secret_123')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Paste this key into the rMirror plugin in Obsidian' })).toBeInTheDocument();
    expect(trackEvent).toHaveBeenCalledWith({ name: 'integration_setup_started', data: { service: 'obsidian' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy key' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument());
    expect(writeText).toHaveBeenCalledWith('rm_obs_secret_123');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('rm_obs_secret_123')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('rm_obs_secret_123');
  });

  it('drops the key when another panel opens', async () => {
    api.enableObsidian.mockResolvedValue({ api_key: 'rm_obs_secret_123', enabled: true });
    api.regenerateObsidianKey.mockResolvedValue({ api_key: 'rm_obs_new_456', enabled: true });
    view();
    fireEvent.click(within(row('Obsidian')).getByRole('button', { name: 'Make a new key' }));
    fireEvent.click(within(row('Obsidian')).getByRole('button', { name: 'Make a new key' }));
    expect(await screen.findByText('rm_obs_new_456')).toBeInTheDocument();
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
    expect(screen.queryByText('rm_obs_new_456')).not.toBeInTheDocument();
  });

  it('shows a broken Notion with Not sending and Reconnect', () => {
    feed(three({ integrations: [cfg('notion', { needs_reconnect: true })] }));
    view();
    const notion = row('Notion');
    expect(within(notion).getByText('rMirror can no longer reach your Notion. Pages are still transcribed and kept here.')).toBeInTheDocument();
    expect(within(notion).getByText('Not sending')).toHaveClass('text-status-wait');
    expect(within(notion).getByRole('button', { name: 'Reconnect Notion' })).toBeInTheDocument();
    expect(within(notion).getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Notion needs reconnecting.' })).toBeInTheDocument();
  });

  it('starts the Notion OAuth and tracks it', async () => {
    feed(none());
    const loc = { href: '' };
    vi.stubGlobal('location', loc);
    api.getNotionOAuthUrl.mockResolvedValue({ authorization_url: 'https://notion.example/auth' });
    view();
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Connect Notion' }));
    await waitFor(() => expect(loc.href).toBe('https://notion.example/auth'));
    expect(trackEvent).toHaveBeenCalledWith({ name: 'integration_setup_started', data: { service: 'notion' } });
    vi.unstubAllGlobals();
  });

  it('names the database after a check, and says when Notion did not answer', async () => {
    api.testIntegrationConnection.mockResolvedValueOnce({ success: true, target_name: 'notion', message: 'ok', details: { database_title: 'Notebooks' } });
    view();
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Check the connection' }));
    const ok = await screen.findByText('Notion answered. rMirror can write to Notebooks.');
    expect(ok).toHaveClass('text-status-sent');
    expect(api.testIntegrationConnection).toHaveBeenCalledWith('tok', 'notion');
    api.testIntegrationConnection.mockResolvedValueOnce({ success: false, target_name: 'notion', message: 'token revoked' });
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Check the connection' }));
    const bad = await screen.findByText('Notion did not answer: token revoked');
    expect(bad).toHaveClass('text-status-wait');
  });

  it('says so when a picker list cannot load', async () => {
    api.listNotionDatabases.mockRejectedValue(new Error('boom'));
    view();
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Change database' }));
    expect(await screen.findByText('Couldn’t load the list.')).toBeInTheDocument();
    expect(screen.queryByText(/boom/)).toBeNull();
    expect(screen.getByRole('radio', { name: 'Make a new one called “rMirror”' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    api.listNotionDatabases.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Couldn’t load the list.')).toBeNull());
    expect(api.listNotionDatabases).toHaveBeenCalledTimes(2);
  });

  it('disables a button while its request runs', async () => {
    feed(none());
    let release: (v: { authorization_url: string }) => void = () => {};
    api.getTodoistOAuthUrl.mockReturnValue(new Promise((r) => { release = r; }));
    vi.stubGlobal('location', { href: '' });
    view();
    const button = within(row('Todoist')).getByRole('button', { name: 'Connect Todoist' });
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    release({ authorization_url: 'https://todoist.example' });
    await waitFor(() => expect(trackEvent).toHaveBeenCalled());
    expect(button).toBeDisabled();
    vi.unstubAllGlobals();
  });

  it('opens the panel given as initialPanel and focuses its first control', async () => {
    api.getTodoistProjects.mockResolvedValue([{ id: 'p1', name: 'Inbox', is_inbox_project: true }]);
    view({ initialPanel: 'todoist.project' });
    expect(await screen.findByRole('heading', { name: 'Which Todoist project should your todos go to?' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Inbox' })).toHaveFocus());
  });

  it('ignores an initialPanel that does not fit the connection', () => {
    feed(none());
    view({ initialPanel: 'todoist.project' });
    expect(screen.queryByRole('heading', { name: /Which Todoist project/ })).not.toBeInTheDocument();
  });

  it('offers only Try again on a connection it could not check', () => {
    feed(three({ todoist: null, unknown: ['todoist'] }));
    view();
    const todoist = row('Todoist');
    expect(within(todoist).getByText('Couldn’t check this connection.')).toBeInTheDocument();
    expect(within(todoist).queryByRole('button', { name: /Connect|Disconnect/ })).not.toBeInTheDocument();
    fireEvent.click(within(todoist).getByRole('button', { name: 'Try again' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('shows a skeleton while loading, with no Connect buttons', () => {
    feed(null);
    render(<ConnectionsView />);
    expect(screen.getByRole('status', { name: 'Loading connections' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows one line and Try again when the list fails', () => {
    feed(null, { loading: false, error: 'nope' });
    render(<ConnectionsView />);
    expect(screen.getByText('Couldn’t load your connections.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Connect/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reload).toHaveBeenCalled();
  });

  const primaries = () => document.querySelectorAll('button.bg-primary').length;

  it('has at most one primary button: the open panel’s main action', async () => {
    api.listNotionDatabases.mockResolvedValue([{ id: 'db1', title: 'Notebooks' }]);
    api.enableObsidian.mockResolvedValue({ api_key: 'rm_obs_k', enabled: true });
    view();
    expect(primaries()).toBe(0);
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Change database' }));
    await screen.findByRole('radio', { name: 'Notebooks' });
    expect(primaries()).toBe(1);
    expect(screen.getByRole('button', { name: 'Use this database' })).toHaveClass('bg-primary');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
    expect(primaries()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Keep connected' }));
  });

  it('has no primary button on a row that is off, and one on the key panel', async () => {
    feed(none());
    api.enableObsidian.mockResolvedValue({ api_key: 'rm_obs_k', enabled: true });
    view();
    expect(primaries()).toBe(0);
    fireEvent.click(within(row('Obsidian')).getByRole('button', { name: 'Connect Obsidian' }));
    await screen.findByText('rm_obs_k');
    expect(primaries()).toBe(1);
  });

  it('runs one action at a time on the whole screen', async () => {
    let release: (v: unknown) => void = () => {};
    api.disconnectTodoist.mockReturnValue(new Promise((r) => { release = r; }));
    view();
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
    const yes = within(row('Todoist')).getByRole('button', { name: 'Disconnect' });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(api.disconnectTodoist).toHaveBeenCalledTimes(1));
    expect(within(row('Notion')).getByRole('button', { name: 'Check the connection' })).toBeDisabled();
    expect(within(row('Obsidian')).getByRole('button', { name: 'Make a new key' })).toBeDisabled();
    release({});
    await waitFor(() => expect(trackEvent).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(row('Notion')).getByRole('button', { name: 'Check the connection' })).toBeEnabled());
    expect(api.disconnectTodoist).toHaveBeenCalledTimes(1);
  });

  it('does not blame the action when the refresh after it fails', async () => {
    reload.mockRejectedValue(new Error('refresh failed'));
    api.disconnectTodoist.mockResolvedValue({});
    view();
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(within(row('Todoist')).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Disconnect Todoist?' })).not.toBeInTheDocument());
    expect(screen.queryByText(/try again/i)).not.toBeInTheDocument();
    expect(trackEvent).toHaveBeenCalledWith({ name: 'integration_disconnected', data: { service: 'todoist' } });
  });

  it('gives focus back to the row when a panel closes', async () => {
    api.listNotionDatabases.mockResolvedValue([]);
    view();
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Change database' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(within(row('Notion')).getByRole('button', { name: 'Change database' })).toHaveFocus());
  });

  it('gives focus back after the key panel is done', async () => {
    feed(none());
    api.enableObsidian.mockResolvedValue({ api_key: 'rm_obs_k', enabled: true });
    view();
    fireEvent.click(within(row('Obsidian')).getByRole('button', { name: 'Connect Obsidian' }));
    await screen.findByText('rm_obs_k');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(within(row('Obsidian')).getByRole('button', { name: 'Connect Obsidian' })).toHaveFocus());
  });

  it('can close a picker while its list still loads', async () => {
    let release: (v: unknown[]) => void = () => {};
    api.listNotionDatabases.mockReturnValue(new Promise((r) => { release = r; }));
    view();
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Change database' }));
    expect(screen.getByText('Loading your Notion databases…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Loading your Notion databases…')).not.toBeInTheDocument();
    release([{ id: 'a', title: 'Late' }]);
    await Promise.resolve();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('shows an Obsidian key that could not be renewed, and keeps the question open', async () => {
    api.regenerateObsidianKey.mockRejectedValue(new Error('denied'));
    view();
    fireEvent.click(within(row('Obsidian')).getByRole('button', { name: 'Make a new key' }));
    fireEvent.click(within(row('Obsidian')).getByRole('button', { name: 'Make a new key' }));
    expect(await screen.findByText('denied')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Make a new key?' })).toBeInTheDocument();
  });

  it('shows Notion todos half set up', () => {
    feed(three({ integrations: [cfg('notion'), cfg('notion-todos', { is_enabled: false })] }));
    view();
    const r = row('Notion', 1);
    expect(within(r).getByText('Not finished: choose a database')).toBeInTheDocument();
    expect(within(r).getByRole('button', { name: 'Choose a database' })).toBeInTheDocument();
    expect(within(r).getByRole('button', { name: 'Stop sending' })).toBeInTheDocument();
  });

  it('shows Notion todos broken with only Stop sending', () => {
    feed(three({ integrations: [cfg('notion'), cfg('notion-todos', { needs_reconnect: true })] }));
    view();
    const r = row('Notion', 1);
    expect(within(r).getByText('Each todo is a row in your Notion database.')).toBeInTheDocument();
    expect(within(r).getByText('Not sending')).toHaveClass('text-status-wait');
    expect(within(r).getAllByRole('button').map((b) => b.textContent)).toEqual(['Stop sending']);
  });

  it('asks for Notion first when Notion todos are off and Notion is not on', () => {
    feed(none());
    view();
    const r = row('Notion', 1);
    expect(within(r).getByText('Todos get a Notion database of their own, apart from your pages. Connect Notion for pages first.')).toBeInTheDocument();
    expect(within(r).queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers Send todos to Notion once Notion is on', () => {
    view();
    const r = row('Notion', 1);
    expect(within(r).getByText('Todos get a Notion database of their own, apart from your pages.')).toBeInTheDocument();
    expect(within(r).getByRole('button', { name: 'Send todos to Notion' })).toBeInTheDocument();
  });

  it('shows Todoist half set up', () => {
    feed(three({ todoist: { connected: true, project_id: null, project_name: null, last_sync: null, todos_synced: 0 } }));
    view();
    const r = row('Todoist');
    expect(within(r).getByText('Not finished: choose a project')).toBeInTheDocument();
    expect(within(r).getByRole('button', { name: 'Choose a project' })).toBeInTheDocument();
    expect(within(r).getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
  });

  it('shows Todoist broken with Reconnect', () => {
    feed(three({ todoist: { connected: false, needs_reconnect: true, project_id: null, project_name: null, last_sync: null, todos_synced: 0 } }));
    view();
    const r = row('Todoist');
    expect(within(r).getByText('rMirror can no longer reach your Todoist. Todos are still kept here.')).toBeInTheDocument();
    expect(within(r).getByText('Not sending')).toBeInTheDocument();
    expect(within(r).getByRole('button', { name: 'Reconnect Todoist' })).toBeInTheDocument();
  });

  it('ignores initialPanel for a Notion row that is not connected', () => {
    feed(none());
    view({ initialPanel: 'notion.db' });
    expect(screen.queryByRole('heading', { name: /Which Notion database/ })).not.toBeInTheDocument();
  });
  it('returns focus to "Check the connection" when the check ends', async () => {
    api.testIntegrationConnection.mockResolvedValueOnce({ success: true, target_name: 'notion', message: 'ok' });
    view();
    const btn = within(row('Notion')).getByRole('button', { name: 'Check the connection' });
    btn.focus();
    fireEvent.click(btn);
    await screen.findByText('Notion answered.');
    await waitFor(() => expect(within(row('Notion')).getByRole('button', { name: 'Check the connection' })).toHaveFocus());
  });

  it('enables the rows again when the page is restored from the back/forward cache', async () => {
    feed(none());
    vi.stubGlobal('location', { href: '' });
    api.getNotionOAuthUrl.mockResolvedValue({ authorization_url: 'https://notion.example/auth' });
    view();
    fireEvent.click(within(row('Notion')).getByRole('button', { name: 'Connect Notion' }));
    await waitFor(() => expect(within(row('Todoist')).getByRole('button', { name: 'Connect Todoist' })).toBeDisabled());
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    expect(within(row('Todoist')).getByRole('button', { name: 'Connect Todoist' })).toBeDisabled();
    act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await waitFor(() => expect(within(row('Todoist')).getByRole('button', { name: 'Connect Todoist' })).toBeEnabled());
    vi.unstubAllGlobals();
  });

  it('does not throw when "Try again" on the load error fails again', async () => {
    feed(null, { error: 'boom' });
    reload.mockRejectedValueOnce(new Error('still down'));
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});
