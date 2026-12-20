import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_ADMIN_USER_IDS = 'admin_1';
  return {
  deleteAccount: vi.fn(),
  signOut: vi.fn(),
  push: vi.fn(),
  waitlist: null as unknown,
  users: null as unknown,
  };
});

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isSignedIn: true, signOut: h.signOut, userId: 'admin_1' }),
  useUser: () => ({
    isLoaded: true,
    user: { primaryEmailAddress: { emailAddress: 'me@example.com' }, fullName: 'Me' },
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: h.push, replace: vi.fn() }) }));
vi.mock('@/components/shell/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/lib/useApiToken', () => ({ isDevAuthMode: () => false, useApiToken: () => async () => 'token' }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/quota-context', () => ({
  useQuota: () => ({
    quota: { is_beta: true, used: 12, limit: 200, reset_at: '2027-01-01T00:00:00', is_exhausted: false, is_near_limit: false },
    loading: false,
    error: null,
    refetch: async () => {},
  }),
}));
vi.mock('@/lib/api', () => ({
  getAccountDataSummary: vi.fn(async () => ({
    notebooks: 3, pages: 20, files: 5, integrations: [], member_since: '2026-01-05T10:00:00', subscription: 'free',
  })),
  exportAccountData: vi.fn(),
  deleteAccount: (...args: unknown[]) => h.deleteAccount(...args),
  getWaitlistAdmin: vi.fn(async () => h.waitlist),
  approveWaitlistEntry: vi.fn(),
  approveWaitlistBulk: vi.fn(),
  getAdminUsers: vi.fn(async () => h.users),
}));

import SettingsPage from '@/app/settings/page';
import BillingPage from '@/app/billing/page';
import AdminPage from '@/app/admin/waitlist/page';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Settings', () => {
  it('shows the plan as "Beta"', async () => {
    render(<SettingsPage />);
    expect(await screen.findByText('Plan')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.queryByText(/^free$/i)).toBeNull();
    expect(screen.queryByText('Subscription')).toBeNull();
  });

  it('describes the export as transcripts, with one h1', async () => {
    render(<SettingsPage />);
    await screen.findByText('Plan');
    expect(screen.getByText(/transcripts as text files/)).toBeInTheDocument();
    expect(screen.queryByText(/OCR/)).toBeNull();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('keeps the delete confirmation: disabled until the phrase and the checkbox, never focused first', async () => {
    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: /delete my account forever/i });
    expect(confirm).toBeDisabled();
    expect(confirm).not.toHaveFocus();
    fireEvent.change(within(dialog).getByPlaceholderText('delete my account'), { target: { value: 'delete my account' } });
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    expect(confirm).toBeEnabled();
    expect(h.deleteAccount).not.toHaveBeenCalled();
  });
});

describe('Billing', () => {
  it('heads the card "Beta plan" and has no launch date', () => {
    render(<BillingPage />);
    expect(screen.getByRole('heading', { name: 'Beta plan' })).toBeInTheDocument();
    expect(screen.queryByText(/Launching|March 2026/)).toBeNull();
    expect(screen.getByText('200 pages transcribed a month')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('keeps the Pro card as expected and names no OCR or old tier', () => {
    render(<BillingPage />);
    expect(screen.getByText('Expected price')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /upgrade|buy|subscribe/i })).toBeNull();
    expect(screen.queryByText(/OCR/)).toBeNull();
    expect(screen.queryByText(/Beta Tier|Free Tier/)).toBeNull();
  });
});

describe('Admin waitlist', () => {
  it('shows entry status as badges and keeps email out of links', async () => {
    h.users = { users: [], total: 0, stats: null };
    h.waitlist = {
      total: 3,
      stats: { pending: 1, approved: 1, claimed: 1 },
      entries: [
        { id: 1, email: 'a@example.com', name: null, status: 'pending', created_at: '2026-12-01T10:00:00', approved_at: null, claimed_at: null },
        { id: 2, email: 'b@example.com', name: null, status: 'approved', created_at: '2026-12-01T10:00:00', approved_at: '2026-12-02T10:00:00', claimed_at: null },
        { id: 3, email: 'c@example.com', name: null, status: 'rejected', created_at: '2026-12-01T10:00:00', approved_at: null, claimed_at: null },
      ],
    };
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: /Waitlist/ }));
    await waitFor(() => expect(screen.getByText('a@example.com')).toBeInTheDocument());
    expect(screen.getAllByText('Pending').length).toBeGreaterThan(0);
    expect(screen.getByText('Rejected')).toBeInTheDocument();
    expect(document.querySelector('a[href*="@"]')).toBeNull();
  });
});
