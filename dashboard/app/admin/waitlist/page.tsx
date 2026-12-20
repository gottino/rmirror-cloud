'use client';

import { useAuth, useUser } from '@clerk/nextjs';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Check, AlertCircle, Users, Clock, UserCheck, ChevronLeft, ClipboardList } from 'lucide-react';
import Link from 'next/link';
import {
  getWaitlistAdmin,
  approveWaitlistEntry,
  approveWaitlistBulk,
  type WaitlistEntry,
  type WaitlistAdminResponse,
} from '@/lib/api';
import { AppShell } from '@/components/shell/AppShell';
import AdminUsersTab from './AdminUsersTab';
import { Badge, Button, PageHeader, buttonClasses, type BadgeTone } from '@/components/ui';
import { cn } from '@/lib/cn';
import { parseServerDate } from '@/lib/serverDate';

function shortDate(value: string | null | undefined): string {
  return parseServerDate(value)?.toLocaleDateString() ?? '-';
}

const ADMIN_USER_IDS = (process.env.NEXT_PUBLIC_ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);

type AdminTab = 'users' | 'waitlist';
type StatusFilter = 'all' | 'pending' | 'approved' | 'claimed';

export default function AdminPage() {
  const { userId, isSignedIn } = useAuth();
  const getAuthToken = useApiToken();
  const { isLoaded } = useUser();

  // Development mode bypass — only works on localhost, backend still enforces auth
  const isDevelopmentMode = isDevAuthMode()
    && typeof window !== 'undefined' && window.location.hostname === 'localhost';

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [data, setData] = useState<WaitlistAdminResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [approving, setApproving] = useState<Set<number>>(new Set());
  const [bulkApproving, setBulkApproving] = useState(false);
  const [actionError, setActionError] = useState<{ message: string; retry: () => void } | null>(null);

  // In dev mode, trust the admin check since Clerk may not return userId
  const isAdmin = isDevelopmentMode || (isLoaded && userId && ADMIN_USER_IDS.includes(userId));

  const fetchWaitlistData = useCallback(async () => {
    try {
      const token = await getAuthToken();
      if (!token) return;

      const result = await getWaitlistAdmin(
        token,
        filter === 'all' ? undefined : filter
      );
      setData(result);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [getAuthToken, filter]);

  useEffect(() => {
    if (isAdmin && activeTab === 'waitlist') {
      setLoading(true);
      fetchWaitlistData();
    } else if (isLoaded) {
      setLoading(false);
    }
  }, [isAdmin, isLoaded, fetchWaitlistData, activeTab]);

  const inFlight = useRef(false);

  const handleApprove = async (entryId: number) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setActionError(null);
    setApproving(prev => new Set(prev).add(entryId));
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('No token');
      await approveWaitlistEntry(token, entryId);
      await fetchWaitlistData();
      setSelected(prev => {
        const next = new Set(prev);
        next.delete(entryId);
        return next;
      });
    } catch (err) {
      console.error('Approve failed:', err);
      const email = data?.entries.find(e => e.id === entryId)?.email ?? 'this person';
      setActionError({ message: `Couldn't approve ${email}.`, retry: () => handleApprove(entryId) });
    } finally {
      inFlight.current = false;
      setApproving(prev => {
        const next = new Set(prev);
        next.delete(entryId);
        return next;
      });
    }
  };

  const handleBulkApprove = async (ids: number[] = Array.from(selected)) => {
    if (ids.length === 0 || inFlight.current) return;
    inFlight.current = true;
    setActionError(null);
    setBulkApproving(true);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('No token');
      const result = await approveWaitlistBulk(token, ids);
      const failedIds = Array.isArray(result?.errors) ? result.errors.map(e => e.id) : [];
      if (failedIds.length > 0) {
        setSelected(new Set(failedIds));
        setActionError({
          message: `Couldn't approve ${failedIds.length} ${failedIds.length === 1 ? 'person' : 'people'}.`,
          retry: () => handleBulkApprove(failedIds),
        });
      } else {
        setSelected(new Set());
      }
      await fetchWaitlistData();
    } catch (err) {
      console.error('Bulk approve failed:', err);
      setActionError({
        message: `Couldn't approve ${ids.length} ${ids.length === 1 ? 'person' : 'people'}.`,
        retry: () => handleBulkApprove(ids),
      });
    } finally {
      inFlight.current = false;
      setBulkApproving(false);
    }
  };

  const toggleSelect = (id: number) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (!data) return;
    const pendingIds = data.entries
      .filter(e => e.status === 'pending')
      .map(e => e.id);

    if (pendingIds.every(id => selected.has(id))) {
      setSelected(new Set());
    } else {
      setSelected(new Set(pendingIds));
    }
  };

  // Access denied
  if (isLoaded && !isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <AlertCircle className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
          <h1 className="mb-2 font-display text-xl font-bold text-foreground">
            Access denied
          </h1>
          <p className="text-muted-foreground">Admin access required.</p>
          <Link
            href="/dashboard"
            className={buttonClasses('secondary', 'md', 'mt-4')}
          >
            Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  // Hold everything, including the Users request, until the admin check has resolved.
  if (!isAdmin) {
    return (
      <AppShell>
        <main className="flex-1 overflow-auto">
          <div className="py-12 text-center text-muted-foreground">Loading...</div>
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <main className="flex-1 overflow-auto">
      <div className="max-w-6xl mx-auto px-6 py-8">
        <PageHeader
          className="px-0 pb-6 pt-0"
          leading={
            <Link href="/dashboard" aria-label="Back to dashboard" className="rounded-lg p-2 text-muted-foreground transition-colors">
              <ChevronLeft className="h-5 w-5" />
            </Link>
          }
          title="Admin"
          subtitle="Users and beta access"
        />

        {/* Tab bar */}
        <div className="inline-flex gap-1 mb-8 p-1 rounded-lg bg-muted border border-border">
          {([
            { key: 'users' as AdminTab, label: 'Users', icon: Users },
            { key: 'waitlist' as AdminTab, label: 'Waitlist', icon: ClipboardList },
          ]).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors',
                activeTab === key ? 'bg-card text-foreground' : 'bg-transparent text-muted-foreground'
              )}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>

        {/* Users tab */}
        {activeTab === 'users' && (
          <AdminUsersTab getAuthToken={getAuthToken} />
        )}

        {/* Waitlist tab */}
        {activeTab === 'waitlist' && (
          <>
            {/* Stats */}
            {data?.stats && (
              <div className="grid grid-cols-3 gap-4 mb-8">
                {[
                  { label: 'Pending', value: data.stats.pending, icon: Clock, color: 'text-muted-foreground' },
                  { label: 'Approved', value: data.stats.approved, icon: Check, color: 'text-muted-foreground' },
                  { label: 'Signed up', value: data.stats.claimed, icon: UserCheck, color: 'text-muted-foreground' },
                ].map(({ label, value, icon: Icon, color }) => (
                  <div
                    key={label}
                    className="rounded-card border border-border bg-card p-4"
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <Icon className={cn('w-4 h-4', color)} />
                      <span className="text-sm text-muted-foreground">{label}</span>
                    </div>
                    <span className="text-2xl font-bold text-foreground">
                      {value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Filter tabs */}
            <div className="flex gap-2 mb-6">
              {(['all', 'pending', 'approved', 'claimed'] as StatusFilter[]).map((tab) => (
                <button
                  key={tab}
                  onClick={() => { setFilter(tab); setSelected(new Set()); }}
                  className={cn(
                    'px-4 py-2 rounded-lg text-sm font-medium transition-colors capitalize',
                    filter === tab ? 'border border-input bg-secondary text-foreground' : 'border border-border bg-card text-foreground'
                  )}
                >
                  {tab}
                </button>
              ))}
            </div>

            {/* Bulk actions */}
            {selected.size > 0 && (
              <div className="flex items-center gap-4 mb-4 p-3 rounded-lg bg-muted border border-border">
                <span className="text-sm font-medium text-foreground">
                  {selected.size} selected
                </span>
                <Button variant="primary" onClick={() => handleBulkApprove()} disabled={bulkApproving}>
                  {bulkApproving ? 'Approving...' : 'Approve selected'}
                </Button>
                <button
                  onClick={() => setSelected(new Set())}
                  className="text-sm text-muted-foreground"
                >
                  Clear
                </button>
              </div>
            )}

            {actionError && (
              <div role="alert" className="mb-4 flex items-center gap-3 text-body-sm text-status-wait">
                <span>{actionError.message}</span>
                <Button size="sm" onClick={actionError.retry} disabled={bulkApproving || approving.size > 0}>Try again</Button>
              </div>
            )}

            {/* Loading */}
            {loading && (
              <div className="text-center py-12 text-muted-foreground">
                Loading...
              </div>
            )}

            {/* Error */}
            {error && (
              <div className="mb-4 flex items-center gap-3 text-body-sm text-status-wait">
                <span>{error}</span>
                <Button size="sm" onClick={() => { setLoading(true); fetchWaitlistData(); }}>Try again</Button>
              </div>
            )}

            {/* Table */}
            {data && !loading && (
              <div className="overflow-x-auto border-t border-border">
                <table className="w-full min-w-[640px]">
                  <thead>
                    <tr className="border-b border-border">
                      {(filter === 'all' || filter === 'pending') && (
                        <th scope="col" className="w-10 px-4 py-3 text-left">
                          <input
                            type="checkbox"
                            aria-label="Select all"
                            onChange={toggleSelectAll}
                            checked={
                              data.entries.filter(e => e.status === 'pending').length > 0 &&
                              data.entries.filter(e => e.status === 'pending').every(e => selected.has(e.id))
                            }
                          />
                        </th>
                      )}
                      <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground">
                        Email
                      </th>
                      <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground">
                        Name
                      </th>
                      <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground">
                        Requested
                      </th>
                      <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground">
                        Status
                      </th>
                      <th scope="col" className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.entries.map((entry) => (
                      <tr
                        key={entry.id}
                        className="border-b border-border"
                      >
                        {(filter === 'all' || filter === 'pending') && (
                          <td className="px-4 py-3">
                            {entry.status === 'pending' && (
                              <input
                                type="checkbox"
                                aria-label={`Select ${entry.email}`}
                                checked={selected.has(entry.id)}
                                onChange={() => toggleSelect(entry.id)}
                              />
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3 text-sm text-foreground">
                          {entry.email}
                        </td>
                        <td className="px-4 py-3 text-sm text-muted-foreground">
                          {entry.name || '-'}
                        </td>
                        <td className="px-4 py-3 text-sm text-muted-foreground">
                          {shortDate(entry.created_at)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={entry.status} date={entry.approved_at || entry.claimed_at} />
                        </td>
                        <td className="px-4 py-3">
                          {entry.status === 'pending' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              aria-label={`Approve ${entry.email}`}
                              onClick={() => handleApprove(entry.id)}
                              disabled={approving.has(entry.id) || bulkApproving}
                            >
                              {approving.has(entry.id) ? 'Sending...' : 'Approve'}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {data.entries.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-4 py-12 text-center text-sm text-muted-foreground"
                        >
                          <Users className="w-8 h-8 mx-auto mb-2 text-border" />
                          No entries found
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
      </main>
    </AppShell>
  );
}

function StatusBadge({ status, date }: { status: string; date?: string | null }) {
  const styles: Record<string, { tone: BadgeTone; label: string }> = {
    pending: { tone: 'neutral', label: 'Pending' },
    approved: { tone: 'success', label: 'Invited' },
    claimed: { tone: 'success', label: 'Signed up' },
    rejected: { tone: 'danger', label: 'Rejected' },
  };

  const s = styles[status] || styles.pending;

  return (
    <div className="flex items-center gap-2">
      <Badge tone={s.tone}>{s.label}</Badge>
      {date && (
        <span className="text-xs text-muted-foreground">
          {shortDate(date)}
        </span>
      )}
    </div>
  );
}
