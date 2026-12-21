import { render, screen, fireEvent, within, cleanup, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { AppShell } from '../../../components/shell/AppShell';
import type { NotebookTreeNode } from '../../../lib/api';

const pathname = vi.hoisted(() => ({ value: '/dashboard' }));

vi.mock('next/navigation', () => ({
  usePathname: () => pathname.value,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// The global Link mock drops className and aria-current; the shell needs both
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) =>
    React.createElement('a', { href, ...rest }, children),
}));
const quotaMock = vi.hoisted(() => ({ value: { used: 18, limit: 30, is_exhausted: false } as Record<string, unknown> }));
vi.mock('../../../lib/quota-context', () => ({
  useQuota: () => ({
    quota: quotaMock.value,
    loading: false, error: null, refetch: async () => {},
  }),
}));
const agent = vi.hoisted(() => ({ connected: true }));
vi.mock('../../../lib/useAgentStatus', () => ({
  useAgentStatus: () => ({
    has_agent_connected: agent.connected,
    first_connected_at: agent.connected ? '2026-11-01T10:00:00' : null,
    last_activity_at: agent.connected ? new Date().toISOString() : null,
    onboarding_state: agent.connected ? 'agent_connected' : 'signed_up',
  }),
}));
const connections = vi.hoisted(() => ({ value: { data: null, states: null as unknown, loading: false, error: null, reload: async () => {} } }));
vi.mock('../../../lib/useConnections', () => ({
  useConnections: () => connections.value,
  invalidateConnections: () => {},
}));
const openTodos = vi.hoisted(() => ({ value: null as number | null }));
vi.mock('../../../lib/useTodoCounts', () => ({
  useOpenTodoCount: () => openTodos.value,
}));
vi.mock('../../../components/UserMenu', () => ({
  default: () => <button type="button">Account</button>,
}));

function node(uuid: string, name: string, children?: NotebookTreeNode[]): NotebookTreeNode {
  return {
    id: 0, notebook_uuid: uuid, visible_name: name,
    document_type: children ? 'folder' : 'notebook',
    is_folder: !!children, children: children ?? [],
  } as unknown as NotebookTreeNode;
}

const tree = [
  node('house', 'House', [
    node('renovation', 'Renovation', [node('kitchen', 'Kitchen'), node('bathroom', 'Bathroom')]),
    node('garden', 'Garden'),
  ]),
  node('journal', 'Journal'),
];

function renderShell(path: string[] = [], extra: { search?: boolean; busy?: boolean } = {}) {
  const onChange = vi.fn();
  const onSearch = vi.fn();
  render(
    <AppShell
      filter={{ tree, path, onChange }}
      search={extra.search === false ? undefined : { value: '', onChange: onSearch, busy: extra.busy }}
    >
      <p>page</p>
    </AppShell>,
  );
  return { onChange, onSearch };
}

describe('AppShell', () => {
  beforeEach(() => {
    quotaMock.value = { used: 18, limit: 30, is_exhausted: false };
    pathname.value = '/dashboard';
    openTodos.value = null;
    connections.value = { data: null, states: null, loading: false, error: null, reload: async () => {} };
  });

  const phases = (p: Partial<Record<'notion' | 'obsidian' | 'todoist' | 'ntodos', 'off' | 'half' | 'on' | 'broken' | 'unknown'>>) => {
    const all = { notion: 'off', obsidian: 'off', todoist: 'off', ntodos: 'off', ...p } as Record<string, string>;
    connections.value = {
      ...connections.value,
      data: {} as never,
      states: Object.fromEntries(Object.entries(all).map(([key, phase]) => [key, { key, phase, lastSent: null }])),
    };
  };

  it('choosing a folder calls onChange with the longer path', () => {
    const { onChange } = renderShell();
    fireEvent.click(screen.getByRole('button', { name: /^House/ }));
    expect(onChange).toHaveBeenCalledWith(['house']);
  });

  it('a crumb calls onChange with the shorter path', () => {
    const { onChange } = renderShell(['house', 'renovation']);
    fireEvent.click(screen.getByRole('button', { name: 'House' }));
    expect(onChange).toHaveBeenCalledWith(['house']);
  });

  it('"All notebooks" clears the path', () => {
    const { onChange } = renderShell(['house']);
    fireEvent.click(screen.getByRole('button', { name: /^All notebooks/ }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('on Todos "All notebooks" leads back to the library instead of only clearing the folder', () => {
    pathname.value = '/todos';
    const { onChange } = renderShell([], { search: false });
    const link = screen.getByRole('link', { name: /^All notebooks/ });
    expect(link).toHaveAttribute('href', '/dashboard');
    expect(link).not.toHaveAttribute('aria-current');
    expect(screen.queryByRole('button', { name: /^All notebooks/ })).not.toBeInTheDocument();
    // Folders still narrow the todos
    fireEvent.click(screen.getByRole('button', { name: /^House/ }));
    expect(onChange).toHaveBeenCalledWith(['house']);
  });

  it('on Todos inside a folder, the Todos link shows every todo again', () => {
    pathname.value = '/todos';
    renderShell(['house'], { search: false });
    expect(screen.getByRole('link', { name: /^Todos/ })).toHaveAttribute('href', '/todos');
  });

  it('gives the three places an icon and leaves folders without one', () => {
    renderShell();
    const nav = document.getElementById('app-nav')!;
    for (const name of [/^All notebooks/, /^Todos/, /^Connections/]) {
      const place = within(nav).getByRole(name.source.includes('All') ? 'button' : 'link', { name });
      expect(place.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
    expect(within(nav).getByRole('button', { name: /^House/ }).querySelector('svg')).toBeNull();
  });

  it('the menu button opens the drawer and Escape closes it', () => {
    renderShell();
    const menu = screen.getByRole('button', { name: 'Open menu' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('scrim')).not.toBeInTheDocument();

    fireEvent.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('scrim')).toBeInTheDocument();
    expect(document.getElementById('app-nav')).toHaveClass('translate-x-0');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('scrim')).not.toBeInTheDocument();
    expect(document.getElementById('app-nav')).toHaveClass('-translate-x-full');
  });

  it('the scrim and the close button close the drawer', () => {
    renderShell();
    const menu = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(menu);
    fireEvent.click(screen.getByTestId('scrim'));
    expect(menu).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(menu);
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('choosing a folder closes the drawer', () => {
    renderShell();
    const menu = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(menu);
    fireEvent.click(screen.getByRole('button', { name: /^House/ }));
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('the top bar search button opens the drawer and focuses the search field', () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('button', { name: 'Open menu' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('searchbox')).toHaveFocus();
  });

  it('marks Connections as the current page on /integrations', () => {
    pathname.value = '/integrations';
    renderShell();
    expect(screen.getByRole('link', { name: 'Connections' })).toHaveAttribute('aria-current', 'page');
  });

  it('does not mark Connections elsewhere', () => {
    renderShell();
    expect(screen.getByRole('link', { name: 'Connections' })).not.toHaveAttribute('aria-current');
  });

  it('says "Search in House" when filtered', () => {
    renderShell(['house']);
    expect(screen.getByRole('searchbox')).toHaveAttribute('placeholder', 'Search in House');
  });

  it('says "Search your notes" at the top level and reports typing', () => {
    const { onSearch } = renderShell();
    const box = screen.getByRole('searchbox');
    expect(box).toHaveAttribute('placeholder', 'Search your notes');
    fireEvent.change(box, { target: { value: 'kitchen' } });
    expect(onSearch).toHaveBeenCalledWith('kitchen');
  });

  it('shows no search field and links "All notebooks" on pages without a filter', () => {
    pathname.value = '/billing';
    render(<AppShell><p>page</p></AppShell>);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All notebooks' })).toHaveAttribute('href', '/dashboard');
  });

  it('shows usage, the Mac app and the account button in the sidebar foot', () => {
    renderShell();
    const nav = document.getElementById('app-nav')!;
    expect(within(nav).getByText(/18 of 30 pages transcribed this month/)).toBeInTheDocument();
    expect(within(nav).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '18');
    expect(within(nav).getByText('Mac app connected')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Account' })).toBeInTheDocument();
  });

  it('colours the quota bar terracotta at the limit even when the backend flag is false', () => {
    quotaMock.value = { used: 30, limit: 30, is_exhausted: false };
    renderShell();
    const bar = within(document.getElementById('app-nav')!).getByRole('progressbar');
    expect(bar.firstElementChild).toHaveClass('bg-status-wait');
    expect(bar.firstElementChild).toHaveStyle({ width: '100%' });
  });

  it('keeps the quota bar neutral below the limit', () => {
    renderShell();
    const bar = within(document.getElementById('app-nav')!).getByRole('progressbar');
    expect(bar.firstElementChild).toHaveClass('bg-foreground');
  });

  it('shows no bar fill for an unlimited or unknown limit', () => {
    quotaMock.value = { used: 40, limit: -1, is_exhausted: false };
    renderShell();
    const nav = document.getElementById('app-nav')!;
    expect(within(nav).queryByRole('progressbar')).not.toBeInTheDocument();
    expect(within(nav).getByText(/40 pages transcribed this month/)).toBeInTheDocument();
  });

  it('lists where pages go with their state', () => {
    phases({ notion: 'broken', obsidian: 'on' });
    renderShell();
    const nav = document.getElementById('app-nav')!;
    expect(within(nav).getByRole('heading', { name: 'Where your pages go' })).toBeInTheDocument();
    const items = within(nav).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText('Notion')).toBeInTheDocument();
    const reconnect = within(items[0]).getByRole('link', { name: 'Reconnect Notion' });
    expect(reconnect).toHaveAttribute('href', '/integrations');
    expect(reconnect.className).toContain('text-status-wait');
    expect(reconnect.className).toContain('font-bold');
    expect(within(nav).getByRole('list', { name: 'Where your pages go' })).toBeInTheDocument();
    expect(within(items[1]).getByText('Obsidian')).toBeInTheDocument();
    expect(within(items[1]).getByText('Up to date')).toBeInTheDocument();
    expect(within(items[1]).getByText('Up to date').className).not.toContain('text-status-sent');
  });

  it('says nothing is connected yet', () => {
    phases({});
    renderShell();
    const nav = document.getElementById('app-nav')!;
    expect(within(nav).getByRole('heading', { name: 'Where your pages go' })).toBeInTheDocument();
    expect(within(nav).getByText('Nothing connected yet')).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Connections' })).toBeInTheDocument();
  });

  it('renders nothing about where pages go until the first load returns, or when it fails', () => {
    renderShell();
    expect(screen.queryByText('Where your pages go')).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing connected yet')).not.toBeInTheDocument();
    connections.value = { ...connections.value, error: 'boom' } as never;
    renderShell();
    expect(screen.queryByText('Where your pages go')).not.toBeInTheDocument();
  });

  it('shows nothing about where pages go while any connection is unknown', () => {
    phases({ notion: 'on', obsidian: 'unknown' });
    renderShell();
    expect(screen.queryByText('Where your pages go')).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing connected yet')).not.toBeInTheDocument();
  });

  it('shows the number of connections', () => {
    phases({ notion: 'on', obsidian: 'on', todoist: 'broken' });
    renderShell();
    expect(screen.getByRole('link', { name: 'Connections 3' })).toBeInTheDocument();
  });

  it('shows no number when nothing is connected', () => {
    phases({});
    renderShell();
    expect(screen.getByRole('link', { name: 'Connections' })).toBeInTheDocument();
  });

  it('shows a spinner and aria-busy on the search field while a search is in flight', () => {
    renderShell([], { busy: true });
    expect(screen.getByRole('searchbox')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('search-spinner')).toBeInTheDocument();
  });

  it('announces a running search to screen readers and spins only without reduced motion', () => {
    renderShell([], { busy: true });
    expect(screen.getByRole('status')).toHaveTextContent('Searching');
    expect(screen.getByRole('status')).toHaveClass('sr-only');
    const spinner = screen.getByTestId('search-spinner');
    expect(spinner).toHaveAttribute('aria-hidden', 'true');
    expect(spinner.getAttribute('class')).toContain('motion-safe:animate-spin');
    expect(spinner.getAttribute('class')).toContain('text-foreground');
  });

  it('keeps its live region while idle, empty, so the next announcement is read', () => {
    renderShell();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('changes the live region text with the busy state', () => {
    const { rerender } = render(
      <AppShell search={{ value: 'oak', onChange: vi.fn(), busy: true }}><p /></AppShell>
    );
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Searching');
    rerender(<AppShell search={{ value: 'oak', onChange: vi.fn(), busy: false }}><p /></AppShell>);
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toBeEmptyDOMElement();
  });

  it('shows no spinner when no search is in flight', () => {
    renderShell();
    expect(screen.getByRole('searchbox')).not.toHaveAttribute('aria-busy');
    expect(screen.queryByTestId('search-spinner')).not.toBeInTheDocument();
  });

  it('shows Todos with the open count and marks it on /todos', () => {
    openTodos.value = 12;
    pathname.value = '/todos';
    renderShell();
    const link = screen.getByRole('link', { name: /^Todos/ });
    expect(link).toHaveAttribute('href', '/todos');
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(link).toHaveAccessibleName('Todos, 12 open');
    expect(within(link).getByText('12')).toBeInTheDocument();
  });

  it('shows Todos without a number while it loads or when nothing is open', () => {
    renderShell();
    const link = screen.getByRole('link', { name: 'Todos' });
    expect(link).not.toHaveAttribute('aria-current');
    openTodos.value = 0;
    cleanup();
    renderShell();
    expect(screen.getByRole('link', { name: 'Todos' })).toBeInTheDocument();
  });

  it('marks Todos for /todos/... but not for paths that merely start with the letters', () => {
    pathname.value = '/todos-archive';
    renderShell();
    expect(screen.getByRole('link', { name: 'Todos' })).not.toHaveAttribute('aria-current');
    cleanup();
    pathname.value = '/todos/x';
    renderShell();
    expect(screen.getByRole('link', { name: 'Todos' })).toHaveAttribute('aria-current', 'page');
  });

  it('puts Todos above Connections in the same block', () => {
    renderShell();
    const todos = screen.getByRole('link', { name: 'Todos' });
    const conn = screen.getByRole('link', { name: /^Connections/ });
    expect(todos.parentElement).toBe(conn.parentElement);
    expect(todos.compareDocumentPosition(conn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('uses the dynamic viewport height', () => {
    renderShell();
    expect(document.getElementById('app-nav')!.parentElement).toHaveClass('h-dvh');
  });

  it('offers the setup wizard when the Mac app is not connected', () => {
    agent.connected = false;
    renderShell();
    expect(screen.getByRole('link', { name: 'Set up the Mac app' })).toHaveAttribute('href', '/dashboard?setup=1');
    agent.connected = true;
  });

  it('owns the one scrolling main landmark, with the page inside it', () => {
    renderShell();
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    expect(within(mains[0]).getByText('page')).toBeInTheDocument();
    expect(mains[0]).toHaveClass('overflow-y-auto');
    expect(mains[0].className).toMatch(/\bpx-/);
  });

  it('passes the main element to mainRef and marks it busy on request', () => {
    const ref = vi.fn();
    render(<AppShell mainRef={ref} busy><p>page</p></AppShell>);
    expect(ref).toHaveBeenCalledWith(screen.getByRole('main'));
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');
  });

  it('makes the page behind the open drawer inert and gives focus back to the menu on Escape', () => {
    renderShell();
    const menu = screen.getByRole('button', { name: 'Open menu' });
    const content = screen.getByRole('main').parentElement!;
    expect(content).not.toHaveAttribute('inert');
    fireEvent.click(menu);
    expect(content).toHaveAttribute('inert');
    expect(menu.closest('header')).toHaveAttribute('inert');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(content).not.toHaveAttribute('inert');
    expect(menu).toHaveFocus();
  });

  describe('at 1024 px and wider', () => {
    type Listener = (e: { matches: boolean }) => void;
    let wide = false;
    let listeners: Listener[] = [];
    beforeEach(() => {
      wide = false;
      listeners = [];
      window.matchMedia = vi.fn((query: string) => ({
        get matches() { return query === '(min-width: 1024px)' && wide; },
        media: query,
        addEventListener: (_: string, l: Listener) => { listeners.push(l); },
        removeEventListener: (_: string, l: Listener) => { listeners = listeners.filter((x) => x !== l); },
      })) as unknown as typeof window.matchMedia;
    });
    afterEach(() => {
      delete (window as { matchMedia?: unknown }).matchMedia;
    });
    const resize = (to: boolean) => act(() => { wide = to; listeners.forEach((l) => l({ matches: to })); });

    it('closes the drawer when the window grows to 1024 px, so the page is usable again', () => {
      renderShell();
      fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
      const content = screen.getByRole('main').parentElement!;
      expect(content).toHaveAttribute('inert');
      resize(true);
      expect(content).not.toHaveAttribute('inert');
      expect(screen.getByRole('button', { name: 'Open menu' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByTestId('scrim')).toBeNull();
    });

    it('never makes the page inert at that width', () => {
      wide = true;
      renderShell();
      fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
      expect(screen.getByRole('main').parentElement).not.toHaveAttribute('inert');
    });
  });

  it('carries the current folder on the Todos link; the wordmark goes to all notebooks', () => {
    renderShell(['house', 'renovation']);
    expect(screen.getByRole('link', { name: /^Todos/ })).toHaveAttribute('href', '/todos?folder=renovation');
    expect(screen.getByRole('link', { name: 'rMirror' })).toHaveAttribute('href', '/dashboard');
  });

  it('keeps the folder out of the links at the top level', () => {
    renderShell();
    expect(screen.getByRole('link', { name: /^Todos/ })).toHaveAttribute('href', '/todos');
    expect(screen.getByRole('link', { name: 'rMirror' })).toHaveAttribute('href', '/dashboard');
  });

  describe('in dev-auth mode', () => {
    beforeEach(() => { vi.stubEnv('NEXT_PUBLIC_DEV_MODE', 'true'); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it('renders the dev links only after mount, so the server HTML matches the first client render', () => {
      const html = renderToString(<AppShell><p>page</p></AppShell>);
      expect(html).not.toContain('Dev mode');
    });
  });

  describe('in dev-auth mode', () => {
    beforeEach(() => { vi.stubEnv('NEXT_PUBLIC_DEV_MODE', 'true'); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it('replaces the account menu with Settings, Billing and Admin links', () => {
      renderShell();
      const nav = document.getElementById('app-nav')!;
      expect(within(nav).getByText('Dev mode')).toBeInTheDocument();
      expect(within(nav).queryByRole('button', { name: 'Account' })).not.toBeInTheDocument();
      expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
      expect(within(nav).getByRole('link', { name: 'Billing' })).toHaveAttribute('href', '/billing');
      expect(within(nav).getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin/waitlist');
    });
  });
});
