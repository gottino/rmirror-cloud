'use client';

import { useState, useEffect, useCallback } from 'react';
import { Users, Download, Wifi, BookOpen, FileText, ArrowUpDown } from 'lucide-react';
import {
  getAdminUsers,
  type AdminUser,
  type AdminUsersResponse,
} from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { parseServerDate } from '@/lib/serverDate';
import { formatDay } from '@/lib/dates';
import { planLabel } from '@/lib/plan';
import { Badge, Button, type BadgeTone } from '@/components/ui';
import { cn } from '@/lib/cn';

interface AdminUsersTabProps {
  getAuthToken: () => Promise<string | null>;
}

type SortField = 'created_at' | 'email' | 'onboarding_state';
type SortDir = 'asc' | 'desc';

function ago(value: string): string {
  const d = parseServerDate(value);
  return d ? timeAgo(d.toISOString()) : '\u2014';
}

function when(value: string): string {
  const d = parseServerDate(value);
  if (!d) return '';
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${formatDay(d, new Date(), { year: 'always' })}, ${time}`;
}

function MilestoneCell({ date }: { date: string | null }) {
  if (!date) {
    return (
      <span className="text-muted-foreground opacity-40">&mdash;</span>
    );
  }
  return (
    <span title={when(date)} className="text-caption text-status-sent">
      &#10003; {ago(date)}
    </span>
  );
}

function TierBadge({ tier }: { tier: string }) {
  const label = planLabel(tier, false);
  const tone: BadgeTone = label === 'Pro' ? 'success' : label === 'Enterprise' ? 'brand' : 'neutral';
  return <Badge tone={tone}>{label}</Badge>;
}

export default function AdminUsersTab({ getAuthToken }: AdminUsersTabProps) {
  const [data, setData] = useState<AdminUsersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortField>('created_at');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [page, setPage] = useState(0);
  const pageSize = 50;

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const token = await getAuthToken();
      if (!token) return;

      const result = await getAdminUsers(token, page * pageSize, pageSize, sortBy, sortDir);
      setData(result);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [getAuthToken, sortBy, sortDir, page]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const toggleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
    setPage(0);
  };

  const totalPages = data ? Math.ceil(data.total / pageSize) : 0;

  return (
    <div>
      {/* Stats */}
      {data?.stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-8">
          {[
            { label: 'Total users', value: data.stats.total_users, icon: Users, color: 'text-foreground' },
            { label: 'Agent downloaded', value: data.stats.agent_downloaded, icon: Download, color: 'text-muted-foreground' },
            { label: 'Connected', value: data.stats.agent_connected, icon: Wifi, color: 'text-muted-foreground' },
            { label: 'First sync', value: data.stats.first_notebook_synced, icon: BookOpen, color: 'text-muted-foreground' },
            { label: 'Transcribed', value: data.stats.first_ocr_completed, icon: FileText, color: 'text-muted-foreground' },
            { label: 'Notion', value: data.stats.notion_connected, icon: () => <span className="text-base">N</span>, color: 'text-foreground' },
          ].map(({ label, value, icon: Icon, color }) => (
            <div
              key={label}
              className="rounded-card border border-border bg-card p-3"
            >
              <div className="flex items-center gap-1.5 mb-1">
                <Icon className={cn('w-3.5 h-3.5', color)} />
                <span className="text-xs text-muted-foreground">{label}</span>
              </div>
              <span className="text-xl font-bold text-foreground">
                {value}
              </span>
            </div>
          ))}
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
          <Button size="sm" onClick={fetchData}>Try again</Button>
        </div>
      )}

      {/* Table */}
      {data && !loading && (
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full min-w-[900px]">
            <thead>
              <tr className="border-b border-border">
                {[
                  { label: 'Email', field: 'email' as SortField, sortable: true },
                  { label: 'Signed up', field: 'created_at' as SortField, sortable: true },
                  { label: 'Agent downloaded', field: null, sortable: false },
                  { label: 'Connected', field: null, sortable: false },
                  { label: 'First notebook', field: null, sortable: false },
                  { label: 'First transcribed', field: null, sortable: false },
                  { label: 'Notion', field: null, sortable: false },
                  { label: 'Notebooks', field: null, sortable: false },
                  { label: 'Pages', field: null, sortable: false },
                  { label: 'Quota', field: null, sortable: false },
                  { label: 'Tier', field: null, sortable: false },
                  { label: 'Last active', field: null, sortable: false },
                ].map(({ label, field, sortable }) => (
                  <th
                    key={label}
                    scope="col"
                    aria-sort={sortable && field && sortBy === field ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                    className="whitespace-nowrap px-3 py-3 text-left text-xs font-semibold text-muted-foreground"
                  >
                    {sortable && field ? (
                      <button type="button" onClick={() => toggleSort(field)} className="flex items-center gap-1 font-semibold">
                        {label}
                        {sortBy === field && <ArrowUpDown className="h-3 w-3 text-foreground" />}
                      </button>
                    ) : (
                      label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <tr
                  key={user.id}
                  className="border-b border-border"
                >
                  <td className="px-3 py-2.5 text-sm text-foreground">
                    {user.email}
                  </td>
                  <td className="px-3 py-2.5 text-sm whitespace-nowrap text-muted-foreground" title={when(user.created_at)}>
                    {ago(user.created_at)}
                  </td>
                  <td className="px-3 py-2.5"><MilestoneCell date={user.agent_downloaded_at} /></td>
                  <td className="px-3 py-2.5"><MilestoneCell date={user.agent_first_connected_at} /></td>
                  <td className="px-3 py-2.5"><MilestoneCell date={user.first_notebook_synced_at} /></td>
                  <td className="px-3 py-2.5"><MilestoneCell date={user.first_ocr_completed_at} /></td>
                  <td className="px-3 py-2.5"><MilestoneCell date={user.notion_connected_at} /></td>
                  <td className="px-3 py-2.5 text-sm text-center text-foreground">
                    {user.notebook_count}
                  </td>
                  <td className="px-3 py-2.5 text-sm text-center text-foreground">
                    {user.page_count}
                  </td>
                  <td className="px-3 py-2.5 text-sm whitespace-nowrap text-muted-foreground">
                    {user.quota_used}/{user.quota_limit}
                  </td>
                  <td className="px-3 py-2.5">
                    <TierBadge tier={user.subscription_tier} />
                  </td>
                  <td className="px-3 py-2.5 text-sm whitespace-nowrap text-muted-foreground" title={user.last_active_at ? when(user.last_active_at) : ''}>
                    {user.last_active_at ? ago(user.last_active_at) : '\u2014'}
                  </td>
                </tr>
              ))}
              {data.users.length === 0 && (
                <tr>
                  <td
                    colSpan={12}
                    className="px-4 py-12 text-center text-sm text-muted-foreground"
                  >
                    <Users className="w-8 h-8 mx-auto mb-2 text-border" />
                    No users found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <span className="text-sm text-muted-foreground">
            Showing {page * pageSize + 1}&ndash;{Math.min((page + 1) * pageSize, data?.total || 0)} of {data?.total}
          </span>
          <div className="flex gap-2">
            <Button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0}>
              Previous
            </Button>
            <Button onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))} disabled={page >= totalPages - 1}>
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
