import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_ADMIN_USER_IDS = 'admin_1';
  return {
  deleteAccount: vi.fn(),
  signOut: vi.fn(),
  push: vi.fn(),
  waitlist: null as unknown,
  users: null as unknown,
  quota: null as unknown,
  quotaLoading: false,
  tier: 'free',
  authLoaded: true,
  summaryFails: false,
  summarySignal: undefined as unknown,
  loaded: true,
  userId: 'admin_1' as string | null,
  getAdminUsers: vi.fn(),
  getToken: async () => 'token',
  approve: vi.fn(),
  bulk: vi.fn(),
  fetchWaitlist: vi.fn(),
  };
});

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({
    isLoaded: h.authLoaded,
    isSignedIn: h.authLoaded ? true : undefined,
    signOut: h.signOut,
    userId: h.userId,
  }),
  useUser: () => ({
    isLoaded: h.loaded,
    user: { primaryEmailAddress: { emailAddress: 'me@example.com' }, fullName: 'Me' },
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: h.push, replace: vi.fn() }) }));
vi.mock('@/components/shell/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/lib/useApiToken', () => ({ isDevAuthMode: () => false, useApiToken: () => h.getToken }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/quota-context', () => ({
  useQuota: () => ({ quota: h.quota, loading: h.quotaLoading, error: null, refetch: async () => {} }),
}));
vi.mock('@/lib/api', () => ({
  getAccountDataSummary: vi.fn(async (_token: string, signal?: AbortSignal) => {
    h.summarySignal = signal;
    if (h.summaryFails) throw new Error('HTTP 500');
    return { notebooks: 3, pages: 20, files: 5, integrations: [], member_since: '2026-01-05T10:00:00', subscription: h.tier };
  }),
  exportAccountData: vi.fn(),
  deleteAccount: (...args: unknown[]) => h.deleteAccount(...args),
  getWaitlistAdmin: (...a: unknown[]) => h.fetchWaitlist(...a),
  approveWaitlistEntry: (...a: unknown[]) => h.approve(...a),
  approveWaitlistBulk: (...a: unknown[]) => h.bulk(...a),
  getAdminUsers: (...a: unknown[]) => h.getAdminUsers(...a),
}));

import SettingsPage from '@/app/settings/page';
import BillingPage from '@/app/billing/page';
import { getAccountDataSummary } from '@/lib/api';
import AdminPage from '@/app/admin/waitlist/page';

const betaQuota = { is_beta: true, used: 12, limit: 200, reset_at: '2027-01-01T00:00:00', is_exhausted: false, is_near_limit: false };

beforeEach(() => {
  vi.clearAllMocks();
  h.quota = betaQuota;
  h.quotaLoading = false;
  h.tier = 'free';
  h.authLoaded = true;
  h.summaryFails = false;
  h.summarySignal = undefined;
  h.loaded = true;
  h.userId = 'admin_1';
  h.getAdminUsers.mockImplementation(async () => h.users);
  h.fetchWaitlist.mockImplementation(async () => h.waitlist);
});

describe('Admin loading', () => {
  it('has its h1 while the admin check resolves', () => {
    h.loaded = false;
    h.userId = null;
    render(<AdminPage />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});

describe('Plan label, whatever answers first', () => {
  it('Settings waits for Clerk before asking, and passes an abort signal', async () => {
    h.authLoaded = false;
    const { rerender } = render(<SettingsPage />);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(getAccountDataSummary).not.toHaveBeenCalled();
    h.authLoaded = true;
    rerender(<SettingsPage />);
    await screen.findByText('Beta');
    expect(h.summarySignal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['Settings', SettingsPage, () => screen.queryByText(/^(Free|Beta)$/)],
    ['Billing', BillingPage, () => screen.queryByText(/Free plan|Beta plan/)],
  ])('%s: tier first, quota later, never flips from Free to Beta', async (_name, Page, plan) => {
    h.quota = null;
    h.quotaLoading = true;
    const { rerender } = render(<Page />);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(plan()).toBeNull();
    h.quota = betaQuota;
    h.quotaLoading = false;
    rerender(<Page />);
    expect(await screen.findByText(/^Beta( plan)?$/)).toBeInTheDocument();
    expect(screen.queryByText(/^Free( plan)?$/)).toBeNull();
  });

  it('Billing: with no quota answer, names no plan and shows no "Active" beside an empty heading', async () => {
    h.quota = null;
    h.quotaLoading = false;
    render(<BillingPage />);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(screen.queryByText(/Free plan|Beta plan/)).toBeNull();
    expect(screen.queryByText('Active')).toBeNull();
  });

  it('Billing: a failed tier lookup shows the shared load error, not a plan', async () => {
    h.summaryFails = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<BillingPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your plan.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(/Free plan|Beta plan/)).toBeNull();
    expect(screen.queryByText('Active')).toBeNull();
  });

  it('Settings: a failed tier lookup shows the shared load error, not a plan', async () => {
    h.summaryFails = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<SettingsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your plan.');
    expect(screen.queryByText(/^(Free|Beta)$/)).toBeNull();
    h.summaryFails = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Beta')).toBeInTheDocument();
  });
});

describe('Settings', () => {
  it('shows Enterprise for an enterprise account', async () => {
    h.tier = 'enterprise';
    render(<SettingsPage />);
    expect(await screen.findByText('Enterprise')).toBeInTheDocument();
  });

  it('shows no plan until the quota says whether the account is in the beta', async () => {
    h.quota = null;
    h.quotaLoading = true;
    render(<SettingsPage />);
    await screen.findByText('Plan');
    expect(screen.queryByText('Free')).toBeNull();
    expect(screen.queryByText('Beta')).toBeNull();
  });

  it('shows the plan as "Beta"', async () => {
    render(<SettingsPage />);
    expect(await screen.findByText('Plan')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.queryByText(/^free$/i)).toBeNull();
    expect(screen.queryByText('Subscription')).toBeNull();
  });

  it('shows the member-since date day first, in the long form', async () => {
    render(<SettingsPage />);
    expect(await screen.findByText('5 January 2026')).toBeInTheDocument();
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
  it('heads the card with the plan of the account tier, for every tier', async () => {
    h.tier = 'enterprise';
    render(<BillingPage />);
    expect(await screen.findByRole('heading', { name: 'Enterprise plan' })).toBeInTheDocument();
    expect(screen.queryByText(/Free plan|Beta plan/)).toBeNull();
  });

  it('names no plan while the quota is loading, so a beta user never reads "Free" first', async () => {
    h.quota = null;
    h.quotaLoading = true;
    render(<BillingPage />);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(screen.queryByText(/Free plan|Free\b/)).toBeNull();
  });

  it('heads the card "Beta plan" and has no launch date', async () => {
    render(<BillingPage />);
    expect(await screen.findByRole('heading', { name: 'Beta plan' })).toBeInTheDocument();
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

describe('Billing without invented figures', () => {
  it('leaves the pages line out and names no number when the quota has not loaded', () => {
    h.quota = null;
    render(<BillingPage />);
    expect(screen.queryByText('30 pages transcribed a month')).toBeNull();
    expect(screen.queryByText('200 pages transcribed a month')).toBeNull();
    expect(screen.queryByText(/Your plan includes/)).toBeNull();
  });

  it('says unlimited for an unlimited plan', () => {
    h.quota = { ...betaQuota, is_beta: false, limit: -1 };
    render(<BillingPage />);
    expect(screen.getByText('Unlimited pages transcribed')).toBeInTheDocument();
    expect(screen.queryByText(/-1/)).toBeNull();
  });

  it('shows the backend limit, not a default', () => {
    h.quota = { ...betaQuota, is_beta: false, limit: 30 };
    render(<BillingPage />);
    expect(screen.getByText('30 pages transcribed a month')).toBeInTheDocument();
  });
});

describe('Delete account, end to end', () => {
  it('calls the API only after phrase and checkbox, then signs out and redirects', async () => {
    h.deleteAccount.mockResolvedValue(undefined);
    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: /delete my account forever/i });
    fireEvent.click(confirm);
    expect(h.deleteAccount).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByPlaceholderText('delete my account'), { target: { value: 'delete my account' } });
    fireEvent.click(confirm);
    expect(h.deleteAccount).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(confirm);
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/?deleted=true'));
    expect(h.deleteAccount).toHaveBeenCalledWith('token', 'delete my account');
    expect(h.signOut).toHaveBeenCalled();
    expect(h.deleteAccount.mock.invocationCallOrder[0]).toBeLessThan(h.signOut.mock.invocationCallOrder[0]);
  });

  it('shows the error and does not sign out when the API fails', async () => {
    h.deleteAccount.mockRejectedValue(new Error('Server said no'));
    render(<SettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText('delete my account'), { target: { value: 'delete my account' } });
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: /delete my account forever/i }));
    expect(await screen.findByText('Server said no')).toBeInTheDocument();
    expect(h.signOut).not.toHaveBeenCalled();
    expect(h.push).not.toHaveBeenCalled();
  });
});

const entry = (id: number, email: string, status = 'pending') => ({
  id, email, name: null, status, created_at: '2026-12-01T10:00:00', approved_at: null, claimed_at: null,
});

async function openWaitlist() {
  h.users = { users: [], total: 0, stats: null };
  render(<AdminPage />);
  fireEvent.click(screen.getByRole('button', { name: /Waitlist/ }));
  await screen.findByText('a@example.com');
}

describe('Admin actions', () => {
  beforeEach(() => {
    h.waitlist = {
      total: 2,
      stats: { pending: 2, approved: 0, claimed: 0 },
      entries: [entry(1, 'a@example.com'), entry(2, 'b@example.com')],
    };
  });

  it('names each row control after its row', async () => {
    await openWaitlist();
    expect(screen.getByRole('button', { name: 'Approve a@example.com' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve b@example.com' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select b@example.com' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').every((th) => th.getAttribute('scope') === 'col')).toBe(true);
  });

  it('approves one row by its id and shows the new state', async () => {
    h.approve.mockImplementation(async () => {
      h.waitlist = {
        total: 2,
        stats: { pending: 1, approved: 1, claimed: 0 },
        entries: [entry(1, 'a@example.com', 'approved'), entry(2, 'b@example.com')],
      };
    });
    await openWaitlist();
    fireEvent.click(screen.getByRole('button', { name: 'Approve a@example.com' }));
    await waitFor(() => expect(h.approve).toHaveBeenCalledWith('token', 1));
    await waitFor(() => expect(screen.getByText('Invited')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Approve a@example.com' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Approve b@example.com' })).toBeInTheDocument();
  });

  it('bulk approves the two selected rows', async () => {
    h.bulk.mockResolvedValue(undefined);
    await openWaitlist();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select a@example.com' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select b@example.com' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve selected' }));
    await waitFor(() => expect(h.bulk).toHaveBeenCalledWith('token', [1, 2]));
  });

  it('shows one plain error line with Try again when loading fails, and retries', async () => {
    h.users = { users: [], total: 0, stats: null };
    h.fetchWaitlist.mockRejectedValueOnce(new Error('Failed to load'));
    render(<AdminPage />);
    fireEvent.click(screen.getByRole('button', { name: /Waitlist/ }));
    expect(await screen.findByText('Couldn’t load the waitlist.')).toBeInTheDocument();
    expect(screen.queryByText('Failed to load')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('a@example.com')).toBeInTheDocument();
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

describe('Admin action failures', () => {
  beforeEach(() => {
    h.users = { users: [], total: 0, stats: null };
    h.waitlist = {
      total: 2,
      stats: { pending: 2, approved: 0, claimed: 0 },
      entries: [entry(1, 'a@example.com'), entry(2, 'b@example.com')],
    };
  });

  it('single approve: says so, keeps the row, and Try again succeeds', async () => {
    h.approve.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openWaitlist();
    fireEvent.click(screen.getByRole('button', { name: 'Approve a@example.com' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't approve a@example.com.");
    expect(screen.getByRole('button', { name: 'Approve a@example.com' })).toBeEnabled();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(h.approve).toHaveBeenCalledTimes(2));
    expect(h.approve).toHaveBeenLastCalledWith('token', 1);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('bulk approve: failure keeps the selection and reports the count', async () => {
    h.bulk.mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openWaitlist();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select a@example.com' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select b@example.com' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve selected' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't approve 2 people.");
    expect(screen.getByText('2 selected')).toBeInTheDocument();
  });

  it('bulk approve: counts only the items the API reports as failed', async () => {
    h.bulk.mockResolvedValueOnce({ approved: 1, errors: [{ id: 2, error: 'x' }] });
    await openWaitlist();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select a@example.com' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select b@example.com' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve selected' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't approve 1 person.");
    h.bulk.mockResolvedValueOnce({ approved: 1, errors: [] });
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(h.bulk).toHaveBeenLastCalledWith('token', [2]));
  });

  it('a double click sends one approval', async () => {
    let release: () => void = () => {};
    h.approve.mockImplementation(() => new Promise<void>((r) => { release = r; }));
    await openWaitlist();
    const btn = screen.getByRole('button', { name: 'Approve a@example.com' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(h.approve).toHaveBeenCalledTimes(1));
    fireEvent.click(btn);
    expect(h.approve).toHaveBeenCalledTimes(1);
    release();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve a@example.com' })).toBeEnabled());
  });
});

describe('Admin access gate', () => {
  beforeEach(() => {
    h.users = { users: [], total: 0, stats: null };
  });

  it('fetches nothing and renders no table before Clerk has loaded', () => {
    h.loaded = false;
    h.userId = null;
    render(<AdminPage />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(h.getAdminUsers).not.toHaveBeenCalled();
    expect(h.fetchWaitlist).not.toHaveBeenCalled();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: /Waitlist/ })).toBeNull();
  });

  it('fetches nothing and shows access denied for a non-admin', () => {
    h.userId = 'someone_else';
    render(<AdminPage />);
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(h.getAdminUsers).not.toHaveBeenCalled();
    expect(h.fetchWaitlist).not.toHaveBeenCalled();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
