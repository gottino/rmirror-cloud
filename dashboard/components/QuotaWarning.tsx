'use client';

import { useRef, useState } from 'react';
import { useQuota } from '@/lib/quota-context';
import { formatQuotaDate, quotaFigures, quotaState } from '@/lib/plan';
import { AlertTriangle, X } from 'lucide-react';
import Link from 'next/link';
import { trackEvent } from '@/lib/analytics';
import { buttonClasses } from '@/components/ui';

interface QuotaWarningProps {
  onUpgradeClick?: () => void;
}

export function QuotaWarning({ onUpgradeClick }: QuotaWarningProps) {
  const { quota } = useQuota();
  const [dismissed, setDismissed] = useState(false);
  const trackedRef = useRef(false);

  // Don't show if dismissed, unlimited, or quota not near limit
  const state = quota ? quotaState(quota) : 'unknown';
  if (dismissed || !quota || (state !== 'near' && state !== 'used-up')) {
    return null;
  }

  const figures = quotaFigures(quota);

  // Track quota warning display (once per mount)
  if (!trackedRef.current) {
    trackEvent({ name: 'quota_warning_shown', data: { percent_used: Math.round(Number.isFinite(quota.percentage_used) ? quota.percentage_used : figures.percent) } });
    trackedRef.current = true;
  }

  const isExhausted = state === 'used-up';
  const resetDate = formatQuotaDate(quota.reset_at);

  return (
    <div role="region" aria-label="Pages transcribed this month" className="mb-6 rounded-card border border-border bg-muted px-5 py-4">
      <div className="max-w-full mx-auto flex items-start gap-3">
        <div className="text-status-wait">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div className="flex-1">
          <p className="text-body-sm text-foreground mb-1"><strong className="font-semibold">
            {isExhausted ? 'This month’s pages are used up' : 'Most of this month’s pages are used'}
          </strong></p>
          <p className="text-body-sm text-muted-foreground mb-2">
            {isExhausted
              ? `New pages still sync and wait. They are transcribed and sent on ${
                  resetDate ? `from ${resetDate}` : 'once the month resets'
                }.`
              : figures.limit !== null
                ? `${figures.used} of ${figures.limit} pages transcribed this month. ${figures.left} left.`
                : `${figures.used} pages transcribed this month.`}
          </p>
          <div className="flex items-center gap-3">
            <Link href="/billing" className={buttonClasses('secondary')} onClick={onUpgradeClick}>
              See plans
            </Link>
          </div>
        </div>
        <button
          aria-label="Dismiss"
          onClick={() => setDismissed(true)}
          className="p-1 rounded hover:bg-border transition-colors text-muted-foreground"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
}
