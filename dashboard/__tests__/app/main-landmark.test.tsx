import { render, screen, cleanup, within, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';

// Every signed-in page renders inside the real AppShell, which owns the one <main> (padding, scrolling).
const h = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_ADMIN_USER_IDS = 'admin_1';
  // Stable, like the real hooks: a new function per render would refetch in a loop
  return { params: new URLSearchParams(), getToken: async () => 'tok', routeParams: { id: '7' }, router: { push: vi.fn(), replace: vi.fn() } };
});

vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  usePathname: () => '/dashboard',
  useSearchParams: () => h.params,
  useParams: () => h.routeParams,
}));
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 'admin_1', getToken: async () => 'tok', signOut: vi.fn() }),
  useUser: () => ({ isLoaded: true, user: { fullName: 'Ada', primaryEmailAddress: { emailAddress: 'a@example.com' } } }),
}));
vi.mock('@/components/shell/SidebarNav', () => ({ SidebarNav: () => <p>sidebar</p> }));
vi.mock('@/lib/useApiToken', () => ({ isDevAuthMode: () => false, useApiToken: () => h.getToken }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/quota-context', () => ({
  useQuota: () => ({ quota: null, loading: false, error: null, refetch: async () => {} }),
}));
vi.mock('@/lib/useConnections', () => ({ useConnections: () => ({ states: null }) }));
vi.mock('@/components/todos/TodosView', () => ({ TodosView: () => <p>todos view</p> }));
vi.mock('@/components/connections/ConnectionsView', () => ({ ConnectionsView: () => <p>connections view</p> }));
vi.mock('@/components/stream/StreamView', () => ({ StreamView: () => <p>stream view</p> }));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  getNotebooksTree: vi.fn(async () => ({
    total: 1,
    tree: [{ id: 1, notebook_uuid: 'nb', visible_name: 'Journal', document_type: 'notebook', is_folder: false, children: [],
      last_synced_at: '2026-11-16T10:00:00', sync_progress: { total_pages: 2, synced_pages: 2, not_synced_pages: 0, pending_quota_pages: 0 } }],
  })),
  getOnboardingProgress: vi.fn(async () => ({ onboarding_dismissed: true, has_ocr: true, has_notion: false })),
  getLegalStatus: vi.fn(async () => ({ tos_accepted: true, privacy_accepted: true })),
  getNotebook: vi.fn(async () => ({
    id: 7, visible_name: 'Journal', notebook_uuid: 'nb', created_at: '2026-11-01T10:00:00', last_synced_at: '2026-11-16T10:00:00',
    page_counts: { total_pages: 0, not_synced_pages: 0 }, destinations: [],
  })),
  getNotebookPages: vi.fn(async () => ({ items: [], total: 0, offset: 0, limit: 20, has_more: false })),
  getIntegrations: vi.fn(async () => []),
  getAccountDataSummary: vi.fn(async () => ({ notebooks: 1, pages: 2, files: 0, integrations: [], member_since: null, subscription: 'free' })),
  getAdminUsers: vi.fn(async () => ({ users: [], total: 0 })),
  getWaitlistAdmin: vi.fn(async () => ({ entries: [], stats: { pending: 0, approved: 0, claimed: 0 } })),
}));

import Home from '@/app/dashboard/page';
import NotebookPage from '@/app/notebooks/[id]/page';
import TodosPage from '@/app/todos/page';
import IntegrationsPage from '@/app/integrations/page';
import SettingsPage from '@/app/settings/page';
import BillingPage from '@/app/billing/page';
import AdminPage from '@/app/admin/waitlist/page';

afterEach(cleanup);

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

describe('every signed-in page has exactly one main landmark', () => {
  it.each([
    ['home', Home],
    ['notebook', NotebookPage],
    ['todos', TodosPage],
    ['connections', IntegrationsPage],
    ['settings', SettingsPage],
    ['billing', BillingPage],
    ['admin', AdminPage],
  ])('%s', async (_name, Page) => {
    render(<Page />);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    await settle();
    expect(screen.getAllByRole('main')).toHaveLength(1);
  });

  it('puts the Todos and Connections content inside it', async () => {
    render(<TodosPage />);
    await settle();
    expect(within(screen.getByRole('main')).getByText('todos view')).toBeInTheDocument();
    cleanup();
    render(<IntegrationsPage />);
    await settle();
    expect(within(screen.getByRole('main')).getByText('connections view')).toBeInTheDocument();
  });
});
