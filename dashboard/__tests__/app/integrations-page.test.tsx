import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  states: null as null | Record<string, { phase: string }>,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: h.replace, push: vi.fn() }),
  useSearchParams: () => h.params,
}));
vi.mock('@/components/shell/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/lib/useConnections', () => ({ useConnections: () => ({ states: h.states }) }));
vi.mock('@/components/connections/ConnectionsView', () => ({
  ConnectionsView: ({ initialPanel }: { initialPanel: string | null }) => <p>panel:{String(initialPanel)}</p>,
}));

import IntegrationsPage from '@/app/integrations/page';

const on = { notion: { phase: 'on' }, ntodos: { phase: 'off' }, todoist: { phase: 'half' }, obsidian: { phase: 'off' } };

beforeEach(() => {
  vi.clearAllMocks();
  h.states = on;
});

describe('/integrations', () => {
  it('opens the picker named by ?pick= and drops the parameter', () => {
    h.params = new URLSearchParams('pick=notion');
    render(<IntegrationsPage />);
    expect(screen.getByText('panel:notion.db')).toBeInTheDocument();
    expect(h.replace).toHaveBeenCalledWith('/integrations');
  });

  it.each([
    ['notion-todos', 'panel:ntodos.db', { ...on, ntodos: { phase: 'on' } }],
    ['todoist', 'panel:todoist.project', on],
  ])('opens the picker for ?pick=%s', (pick, text, states) => {
    h.states = states;
    h.params = new URLSearchParams(`pick=${pick}`);
    render(<IntegrationsPage />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(h.replace).toHaveBeenCalledWith('/integrations');
  });

  it('opens no panel when the connection is off, and still drops the parameter', () => {
    h.params = new URLSearchParams('pick=notion-todos');
    render(<IntegrationsPage />);
    expect(screen.getByText('panel:null')).toBeInTheDocument();
    expect(h.replace).toHaveBeenCalledWith('/integrations');
  });

  it('opens nothing for an unknown pick or the old ?success=true', () => {
    h.params = new URLSearchParams('pick=nope&success=true');
    render(<IntegrationsPage />);
    expect(screen.getByText('panel:null')).toBeInTheDocument();
  });

  it('waits for the states before reading ?pick=', () => {
    h.states = null;
    h.params = new URLSearchParams('pick=todoist');
    render(<IntegrationsPage />);
    expect(h.replace).not.toHaveBeenCalled();
  });
});
