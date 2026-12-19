'use client';

import { useEffect, useRef } from 'react';
import { useQuota } from '@/lib/quota-context';
import { QUOTA_THRESHOLDS } from '@/lib/constants';
import { AlertTriangle, CheckCircle, XCircle } from 'lucide-react';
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

  const percentage = isNaN(quota.percentage_used) ? 0 : quota.percentage_used;
  const remaining = quota.limit - quota.used;

  const getColor = () => {
    if (percentage >= QUOTA_THRESHOLDS.CRITICAL) return { text: 'text-destructive-text', bar: 'bg-destructive' };
    if (percentage >= QUOTA_THRESHOLDS.WARNING) return { text: 'text-amber-deep', bar: 'bg-amber-gold' };
    return { text: 'text-success', bar: 'bg-sage-green' };
  };

  const getIcon = () => {
    if (percentage >= QUOTA_THRESHOLDS.CRITICAL) return <XCircle className="w-4 h-4" />;
    if (percentage >= QUOTA_THRESHOLDS.WARNING) return <AlertTriangle className="w-4 h-4" />;
    return <CheckCircle className="w-4 h-4" />;
  };

  const getStatusText = () => {
    if (quota.is_exhausted) return 'Quota exhausted';
    if (quota.is_near_limit) return 'Near limit';
    return 'Available';
  };

  const formatResetDate = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  if (variant === 'compact') {
    return (
      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-muted border border-border text-body-sm">
        <div className={getColor().text}>
          {getIcon()}
        </div>
        <div className="flex items-center gap-1">
          <span className="font-semibold text-foreground">
            {quota.used}
          </span>
          <span className="text-muted-foreground">
            / {quota.limit} pages used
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
          <div className={getColor().text}>
            {getIcon()}
          </div>
          <h3 className="text-body-sm font-semibold text-foreground m-0">
            OCR Quota
          </h3>
        </div>
        <span className={cn('text-caption font-medium uppercase tracking-wider', getColor().text)}>
          {getStatusText()}
        </span>
      </div>

      {/* Usage bar */}
      <div className="mb-3">
        <div className="h-2 rounded-full overflow-hidden bg-muted">
          <div
            className={cn('h-full transition-all duration-300', getColor().bar)}
            style={{ width: `${Math.min(percentage, 100)}%` }}
          />
        </div>
      </div>

      {/* Stats */}
      <div className="flex items-center justify-between">
        <div>
          <div className="text-2xl font-semibold text-foreground">
            {quota.used} <span className="text-body-sm text-muted-foreground font-normal">
              / {quota.limit}
            </span>
          </div>
          <div className="text-caption text-muted-foreground mt-1">
            pages used this month
          </div>
        </div>
        <div className="text-right">
          <div className="text-body-sm font-medium text-foreground">
            {remaining} remaining
          </div>
          <div className="text-caption text-muted-foreground mt-1">
            Resets {formatResetDate(quota.reset_at)}
          </div>
        </div>
      </div>
    </div>
  );
}
