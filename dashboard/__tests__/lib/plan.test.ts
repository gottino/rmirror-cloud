import { describe, it, expect } from 'vitest';
import { planLabel, knownPlanLabel, quotaFigures, quotaState, formatQuotaDate } from '../../lib/plan';

describe('planLabel', () => {
  it.each([
    ['free', true, 'Beta'],
    ['free', false, 'Free'],
    [null, true, 'Beta'],
    [undefined, undefined, 'Free'],
    ['pro', true, 'Pro'],
    ['Enterprise', false, 'Enterprise'],
    ['PRO', undefined, 'Pro'],
    ['something-else', true, 'Beta'],
  ])('planLabel(%s, %s) is %s', (tier, beta, label) => {
    expect(planLabel(tier, beta)).toBe(label);
  });
});

describe('quotaFigures', () => {
  const base = { used: 6, limit: 30 };

  it('computes what is left', () => {
    expect(quotaFigures(base)).toMatchObject({ used: 6, limit: 30, left: 24, unlimited: false, percent: 20 });
  });

  it('handles unlimited (limit -1) without a negative number', () => {
    const f = quotaFigures({ used: 12, limit: -1 });
    expect(f).toMatchObject({ used: 12, limit: null, left: null, unlimited: true, percent: 0 });
  });

  it('handles zero used', () => {
    expect(quotaFigures({ used: 0, limit: 30 })).toMatchObject({ used: 0, left: 30, percent: 0 });
  });

  it('handles exactly at the limit', () => {
    expect(quotaFigures({ used: 30, limit: 30 })).toMatchObject({ left: 0, percent: 100 });
  });

  it('never reports a negative left or more than 100 percent when over the limit', () => {
    expect(quotaFigures({ used: 35, limit: 30 })).toMatchObject({ used: 35, left: 0, percent: 100 });
  });

  it('turns NaN, undefined and a missing limit into safe numbers', () => {
    const f = quotaFigures({ used: NaN, limit: undefined as unknown as number });
    expect(f.used).toBe(0);
    expect(f.limit).toBeNull();
    expect(f.left).toBeNull();
    expect(f.percent).toBe(0);
    expect(f.unlimited).toBe(false);
  });
});

describe('knownPlanLabel', () => {
  it('is null until the tier is known', () => {
    expect(knownPlanLabel(undefined, { is_beta: true }, false)).toBeNull();
  });
  it('names a paid tier without waiting for the quota', () => {
    expect(knownPlanLabel('pro', null, true)).toBe('Pro');
    expect(knownPlanLabel('enterprise', null, true)).toBe('Enterprise');
  });
  it('waits for the quota before choosing between Free and Beta', () => {
    expect(knownPlanLabel('free', null, true)).toBeNull();
    expect(knownPlanLabel('free', { is_beta: true }, false)).toBe('Beta');
    expect(knownPlanLabel('free', { is_beta: false }, false)).toBe('Free');
  });
  it('is null when the tier could not be loaded: an unknown plan is not "Free"', () => {
    expect(knownPlanLabel(null, { is_beta: true }, false)).toBeNull();
    expect(knownPlanLabel(null, { is_beta: false }, false)).toBeNull();
  });
  it('is null for the free tier when the quota could not be loaded', () => {
    expect(knownPlanLabel('free', null, false)).toBeNull();
  });
});

describe('formatQuotaDate', () => {
  it('reads a naive backend string as UTC', () => {
    expect(formatQuotaDate('2026-02-01T12:00:00', { timeZone: 'UTC', now: new Date(2026, 0, 5) })).toBe('1 Feb');
  });

  it('puts the day first and adds the year only when it is not this year', () => {
    expect(formatQuotaDate('2027-01-14T12:00:00', { now: new Date(2026, 11, 20) })).toBe('14 Jan 2027');
    expect(formatQuotaDate('2026-12-24T12:00:00', { now: new Date(2026, 11, 20) })).toBe('24 Dec');
  });

  it('reads a naive midnight string as UTC, not as local time', () => {
    // Read as local time in Europe/Zurich this would be Jan 31 in UTC.
    expect(formatQuotaDate('2026-02-01T00:00:00', { timeZone: 'UTC', now: new Date(2026, 0, 5) })).toBe('1 Feb');
  });

  it('returns null for a missing or broken date', () => {
    expect(formatQuotaDate(undefined)).toBeNull();
    expect(formatQuotaDate('nonsense')).toBeNull();
  });
});

describe('numeric strings from JSON', () => {
  it('are read as numbers in figures and state', () => {
    expect(quotaFigures({ used: '35', limit: '30' })).toMatchObject({ used: 35, limit: 30, left: 0 });
    expect(quotaState({ used: '35', limit: '30' })).toBe('used-up');
    expect(quotaState({ used: 3, limit: '-1' })).toBe('unlimited');
  });

  it('accept plain decimals only, not hex or exponent forms', () => {
    expect(quotaFigures({ used: '0x1E', limit: '1e1' })).toMatchObject({ used: 0, limit: null });
    expect(quotaFigures({ used: ' 7 ', limit: '30.0' })).toMatchObject({ used: 7, limit: 30 });
  });

  it('leave anything else unknown', () => {
    expect(quotaFigures({ used: 'abc', limit: '' })).toMatchObject({ used: 0, limit: null });
    expect(quotaState({ used: 'x', limit: 'y' })).toBe('unknown');
  });
});

describe('quotaFigures percent', () => {
  it('is never 100 while pages are left', () => {
    expect(quotaFigures({ used: 299, limit: 300 }).percent).toBe(99);
  });
});

describe('quotaState', () => {
  it.each([
    [{ used: 5, limit: 30, percentage_used: 16 }, 'ok'],
    [{ used: 25, limit: 30, percentage_used: 83, is_near_limit: true }, 'near'],
    [{ used: 24, limit: 30, percentage_used: 80 }, 'near'],
    [{ used: 30, limit: 30, percentage_used: 100 }, 'used-up'],
    [{ used: 35, limit: 30, percentage_used: 100 }, 'used-up'],
    [{ used: 3, limit: 30, is_exhausted: true }, 'used-up'],
    [{ used: 90, limit: -1 }, 'unlimited'],
    [{ used: 0, limit: 0, percentage_used: NaN }, 'unknown'],
    [{}, 'unknown'],
  ])('%j is %s', (q, expected) => {
    expect(quotaState(q)).toBe(expected);
  });
});
