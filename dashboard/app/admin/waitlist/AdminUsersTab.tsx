'use client';

import { useState, useEffect, useCallback } from 'react';
import { Users, Download, Wifi, BookOpen, FileText, ArrowUpDown } from 'lucide-react';
import {
  getAdminUsers,
  type AdminUser,
  type AdminUsersResponse,
} from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { Badge, Button, type BadgeTone } from '@/components/ui';
import { cn } from '@/lib/cn';

interface AdminUsersTabProps {
  getAuthToken: () => Promise<string | null>;
}

type SortField = 'created_at' | 'email' | 'onboarding_state';
type SortDir = 'asc' | 'desc';

function MilestoneCell({ date }: { date: string | null }) {
  if (!date) {
    return (
      <span className="text-muted-foreground opacity-40">&mdash;</span>
    );
  }
  return (
    <span title={new Date(date).toLocaleString()} className="text-success text-caption">
      &#10003; {timeAgo(date)}
    </span>
  );
}

function TierBadge({ tier }: { tier: string }) {
  const tones: Record<string, { tone: BadgeTone; solid: boolean }> = {
    free: { tone: 'neutral', solid: false },
    pro: { tone: 'success', solid: true },
    enterprise: { tone: 'brand', solid: true },
  };
  const s = tones[tier] || tones.free;
  return (
    <Badge tone={s.tone} solid={s.solid} className="capitalize">
      {tier}
    </Badge>
  );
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
            { label: 'Total Users', value: data.stats.total_users, icon: Users, color: 'text-foreground' },
            { label: 'Agent DL\'d', value: data.stats.agent_downloaded, icon: Download, color: 'text-amber-deep' },
            { label: 'Connected', value: data.stats.agent_connected, icon: Wifi, color: 'text-success' },
            { label: 'First Sync', value: data.stats.first_notebook_synced, icon: BookOpen, color: 'text-success' },
            { label: 'OCR Done', value: data.stats.first_ocr_completed, icon: FileText, color: 'text-success' },
            { label: 'Notion', value: data.stats.notion_connected, icon: () => <span className="text-base">N</span>, color: 'text-foreground' },
          ].map(({ label, value, icon: Icon, color }) => (
            <div
              key={label}
              className="p-3 rounded-xl bg-card border border-border"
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
        <div className="p-4 rounded-lg mb-4 bg-muted border border-terracotta text-primary">
          {error}
        </div>
      )}

      {/* Table */}
      {data && !loading && (
        <div className="rounded-xl overflow-x-auto bg-card border border-border">
          <table className="w-full min-w-[900px]">
            <thead>
              <tr className="border-b border-border">
                {[
                  { label: 'Email', field: 'email' as SortField, sortable: true },
                  { label: 'Signed up', field: 'created_at' as SortField, sortable: true },
                  { label: 'Agent DL\'d', field: null, sortable: false },
                  { label: 'Connected', field: null, sortable: false },
                  { label: '1st Notebook', field: null, sortable: false },
                  { label: '1st OCR', field: null, sortable: false },
                  { label: 'Notion', field: null, sortable: false },
                  { label: 'Notebooks', field: null, sortable: false },
                  { label: 'Pages', field: null, sortable: false },
                  { label: 'Quota', field: null, sortable: false },
                  { label: 'Tier', field: null, sortable: false },
                  { label: 'Last active', field: null, sortable: false },
                ].map(({ label, field, sortable }) => (
                  <th
                    key={label}
                    className={`px-3 py-3 text-left text-xs font-semibold uppercase tracking-wider whitespace-nowrap ${sortable ? 'cursor-pointer select-none' : ''} text-muted-foreground`}

                    onClick={sortable && field ? () => toggleSort(field) : undefined}
                  >
                    <span className="flex items-center gap-1">
                      {label}
                      {sortable && field && sortBy === field && (
                        <ArrowUpDown className="w-3 h-3 text-primary" />
                      )}
                    </span>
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
                  <td className="px-3 py-2.5 text-sm whitespace-nowrap text-muted-foreground" title={new Date(user.created_at).toLocaleString()}>
                    {timeAgo(user.created_at)}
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
                  <td className="px-3 py-2.5 text-sm whitespace-nowrap text-muted-foreground" title={user.last_active_at ? new Date(user.last_active_at).toLocaleString() : ''}>
                    {user.last_active_at ? timeAgo(user.last_active_at) : '\u2014'}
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
