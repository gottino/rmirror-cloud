'use client';

import { useEffect, useRef } from 'react';
import { useQuota } from '@/lib/quota-context';
import { formatQuotaDate, quotaFigures } from '@/lib/plan';
import { AlertTriangle, CheckCircle } from 'lucide-react';
import { cn } from '@/lib/cn';

const QUOTA_MODAL_SEEN_KEY = 'rmirror_quota_modal_shown';

interface QuotaDisplayProps {
  variant?: 'compact' | 'full';
  onQuotaExceeded?: () => void;
}

export function QuotaDisplay({ variant = 'compact', onQuotaExceeded }: QuotaDisplayProps) {
  const { quota, loading } = useQuota();
  const isExhausted = !!quota?.is_exhausted;
  const callbackRef = useRef(onQuotaExceeded);
  callbackRef.current = onQuotaExceeded;

  // Notify once per browser session when quota transitions to exhausted, so the
  // modal can be closed without being reopened by later renders or polls.
  useEffect(() => {
    if (!isExhausted || !callbackRef.current) return;
    try {
      if (sessionStorage.getItem(QUOTA_MODAL_SEEN_KEY)) return;
      sessionStorage.setItem(QUOTA_MODAL_SEEN_KEY, '1');
    } catch {
      // Storage unavailable: fall through and notify (effect still runs only on transition)
    }
    callbackRef.current();
  }, [isExhausted]);

  if (loading || !quota) {
    return null;
  }

  const figures = quotaFigures(quota);
  const overLimit = figures.limit !== null && figures.used >= figures.limit;
  const state: 'ok' | 'near' | 'used-up' =
    quota.is_exhausted || overLimit ? 'used-up' : quota.is_near_limit ? 'near' : 'ok';
  const percentage = figures.percent;

  const tone = {
    ok: { text: 'text-status-sent', bar: 'bg-status-sent' },
    near: { text: 'text-status-wait', bar: 'bg-status-wait' },
    'used-up': { text: 'text-status-wait', bar: 'bg-status-wait' },
  }[state];

  const icon =
    state === 'ok' ? <CheckCircle className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />;

  const statusText = { ok: 'Available', near: 'Almost used up', 'used-up': 'Used up' }[state];

  const resetDate = formatQuotaDate(quota.reset_at);
  const ofLimit = figures.limit !== null ? ` / ${figures.limit}` : '';

  if (variant === 'compact') {
    return (
      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-muted border border-border text-body-sm">
        <div className={tone.text}>{icon}</div>
        <div className="flex items-center gap-1">
          <span className="font-semibold text-foreground">{figures.used}</span>
          <span className="text-muted-foreground">
            {figures.limit !== null ? `/ ${figures.limit} pages transcribed` : 'pages transcribed'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 rounded-lg bg-card border border-border">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <div className={tone.text}>{icon}</div>
          <h3 className="text-body-sm font-semibold text-foreground m-0">Pages transcribed</h3>
        </div>
        <span className={cn('text-caption font-medium', tone.text)}>{statusText}</span>
      </div>

      {/* Usage bar: only when there is a limit to measure against */}
      {figures.limit !== null && (
        <div className="mb-3">
          <div className="h-2 rounded-full overflow-hidden bg-muted">
            <div
              className={cn('h-full transition-all duration-300', tone.bar)}
              style={{ width: `${percentage}%` }}
            />
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="flex items-center justify-between">
        <div>
          <div className="text-2xl font-semibold text-foreground">
            {figures.used}
            {ofLimit && <span className="text-body-sm text-muted-foreground font-normal">{ofLimit}</span>}
          </div>
          <div className="text-caption text-muted-foreground mt-1">transcribed this month</div>
        </div>
        <div className="text-right">
          {figures.left !== null && (
            <div className="text-body-sm font-medium text-foreground">{figures.left} left</div>
          )}
          {figures.unlimited && <div className="text-body-sm font-medium text-foreground">Unlimited</div>}
          {resetDate && <div className="text-caption text-muted-foreground mt-1">Resets {resetDate}</div>}
        </div>
      </div>
    </div>
  );
}
