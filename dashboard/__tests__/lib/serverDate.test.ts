import { describe, it, expect } from 'vitest';
import { parseServerDate } from '@/lib/serverDate';

describe('parseServerDate', () => {
  it('reads timestamps without an offset as UTC', () => {
    expect(parseServerDate('2026-11-23T10:00:00')?.toISOString()).toBe('2026-11-23T10:00:00.000Z');
    expect(parseServerDate('2026-11-23T10:00:00.123456')?.toISOString()).toBe('2026-11-23T10:00:00.123Z');
  });
  it('keeps explicit offsets', () => {
    expect(parseServerDate('2026-11-23T10:00:00Z')?.toISOString()).toBe('2026-11-23T10:00:00.000Z');
    expect(parseServerDate('2026-11-23T11:00:00+01:00')?.toISOString()).toBe('2026-11-23T10:00:00.000Z');
  });
  it('returns null for anything invalid', () => {
    for (const bad of ['', '  ', 'garbage', null, undefined]) expect(parseServerDate(bad)).toBeNull();
  });
});
