import { parseServerDate } from '@/lib/serverDate';

export type PlanLabel = 'Beta' | 'Free' | 'Pro' | 'Enterprise';

/**
 * The one place that names a plan. `pro` and `enterprise` (any case) name
 * themselves; every other tier is the free plan, shown as Beta for beta users.
 */
export function planLabel(tier: string | null | undefined, isBeta: boolean | undefined): PlanLabel {
  const t = typeof tier === 'string' ? tier.trim().toLowerCase() : '';
  if (t === 'pro') return 'Pro';
  if (t === 'enterprise') return 'Enterprise';
  return isBeta ? 'Beta' : 'Free';
}

export interface QuotaFigures {
  /** Pages used, never negative, 0 when the backend sent nothing usable. */
  used: number;
  /** The monthly limit, or null when unlimited or unknown. */
  limit: number | null;
  /** Pages left, never negative; null when unlimited or the limit is unknown. */
  left: number | null;
  /** The backend sends a limit of -1 for an unlimited plan. */
  unlimited: boolean;
  /** 0 to 100, whole number; 0 when there is no limit to measure against. */
  percent: number;
}

/** Safe numbers from a quota object: no NaN, no negatives, no division by zero. */
export function quotaFigures(quota: { used?: number; limit?: number }): QuotaFigures {
  const used = Number.isFinite(quota.used) ? Math.max(0, quota.used as number) : 0;
  const rawLimit = quota.limit;
  const unlimited = rawLimit === -1;
  const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : null;
  if (limit === null) return { used, limit: null, left: null, unlimited, percent: 0 };
  return {
    used,
    limit,
    left: Math.max(0, limit - used),
    unlimited: false,
    percent: Math.min(100, Math.round((used / limit) * 100)),
  };
}

/**
 * A quota reset date for running text ("Feb 1, 2026"), from the backend's naive
 * UTC string. Null when the date is missing or unreadable.
 */
export function formatQuotaDate(value: string | null | undefined, options: { timeZone?: string } = {}): string | null {
  const date = parseServerDate(value);
  if (!date) return null;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...options });
}
