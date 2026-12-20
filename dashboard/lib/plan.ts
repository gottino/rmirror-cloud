import { QUOTA_THRESHOLDS } from '@/lib/constants';
import { parseServerDate } from '@/lib/serverDate';
import { formatDay } from '@/lib/dates';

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

/**
 * The plan label once it is known, else null: show nothing rather than a wrong plan
 * (never "Free" first and "Beta" a moment later).
 * `tier`: the account's subscription tier; undefined while it loads, null when it could not be loaded.
 * Free and Beta need the quota (`is_beta`); without a quota answer the plan is unknown.
 */
export function knownPlanLabel(
  tier: string | null | undefined,
  quota: { is_beta?: boolean } | null,
  quotaLoading: boolean,
): PlanLabel | null {
  if (tier === undefined || tier === null) return null;
  const label = planLabel(tier, undefined);
  if (label === 'Pro' || label === 'Enterprise') return label;
  if (quotaLoading || !quota) return null;
  return planLabel(tier, quota.is_beta);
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

/** A finite number, or a finite numeric string read as one; anything else is null. */
function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(value)) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Safe numbers from a quota object: no NaN, no negatives, no division by zero. */
export function quotaFigures(quota: { used?: number | string; limit?: number | string }): QuotaFigures {
  const rawUsed = toNumber(quota.used);
  const used = rawUsed === null ? 0 : Math.max(0, rawUsed);
  const rawLimit = toNumber(quota.limit);
  const unlimited = rawLimit === -1;
  const limit = rawLimit !== null && rawLimit > 0 ? rawLimit : null;
  if (limit === null) return { used, limit: null, left: null, unlimited, percent: 0 };
  return {
    used,
    limit,
    left: Math.max(0, limit - used),
    unlimited: false,
    // Never 100 while pages are left.
    percent: used >= limit ? 100 : Math.min(99, Math.floor((used / limit) * 100)),
  };
}

/**
 * A quota reset date for running text ("1 Feb", "14 Jan 2027" in another year), from the
 * backend's naive UTC string. Null when the date is missing or unreadable.
 */
export function formatQuotaDate(
  value: string | null | undefined,
  options: { timeZone?: string; now?: Date } = {},
): string | null {
  const date = parseServerDate(value);
  if (!date) return null;
  return formatDay(date, options.now ?? new Date(), { timeZone: options.timeZone });
}

export type QuotaState = 'ok' | 'near' | 'used-up' | 'unlimited' | 'unknown';

/**
 * The one reading of a quota object: every quota notice asks this, so they
 * cannot disagree. Used up when the backend says so or when used reaches the
 * limit; near at the backend's flag or from 80 percent; unknown without a
 * usable limit.
 */
export function quotaState(quota: {
  used?: number | string;
  limit?: number | string;
  is_exhausted?: boolean;
  is_near_limit?: boolean;
  percentage_used?: number;
}): QuotaState {
  const f = quotaFigures(quota);
  if (f.unlimited) return 'unlimited';
  if (quota.is_exhausted || (f.limit !== null && f.used >= f.limit)) return 'used-up';
  if (f.limit === null) return 'unknown';
  const pct = Number.isFinite(quota.percentage_used) ? (quota.percentage_used as number) : f.percent;
  return quota.is_near_limit || pct >= QUOTA_THRESHOLDS.WARNING_VISIBLE ? 'near' : 'ok';
}
