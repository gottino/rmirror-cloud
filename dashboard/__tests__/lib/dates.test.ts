import { describe, it, expect } from 'vitest';
import { formatDay, formatWrittenOn } from '@/lib/dates';

const now = new Date(2026, 10, 20, 12, 0);

describe('formatDay', () => {
  it('puts the day before the month, the year only in another year', () => {
    expect(formatDay(new Date(2026, 10, 14), now)).toBe('14 Nov');
    expect(formatDay(new Date(2025, 10, 14), now)).toBe('14 Nov 2025');
    expect(formatDay(new Date(2026, 8, 3), now)).toBe('3 Sep');
  });

  it('has a long form', () => {
    expect(formatDay(new Date(2026, 10, 14), now, { long: true, year: 'always' })).toBe('14 November 2026');
    expect(formatDay(new Date(2026, 10, 14), now, { long: true })).toBe('14 November');
  });

  it('reads the date in a given zone', () => {
    // 23:30 UTC on 31 Jan is 1 Feb in Zurich
    const d = new Date(Date.UTC(2026, 0, 31, 23, 30));
    expect(formatDay(d, now)).toBe('1 Feb');
    expect(formatDay(d, now, { timeZone: 'UTC' })).toBe('31 Jan');
  });
});

describe('formatWrittenOn', () => {
  it('formats a date-only string without shifting it', () => {
    expect(formatWrittenOn('2026-01-01', now)).toBe('1 Jan');
    expect(formatWrittenOn('2025-12-03', now)).toBe('3 Dec 2025');
  });
});
