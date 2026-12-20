import { describe, it, expect } from 'vitest';
import { targetPageNumber } from '@/lib/pageMeta';

describe('targetPageNumber', () => {
  it('reads a page number inside the notebook', () => {
    expect(targetPageNumber('4', 10)).toBe(4);
  });
  it('lands on the nearest valid page for 0, negative numbers and numbers past the end', () => {
    expect(targetPageNumber('0', 10)).toBe(1);
    expect(targetPageNumber('-3', 10)).toBe(1);
    expect(targetPageNumber('99', 10)).toBe(10);
  });
  it('ignores what is not a number, and an empty notebook', () => {
    expect(targetPageNumber('abc', 10)).toBeNull();
    expect(targetPageNumber('4x', 10)).toBeNull();
    expect(targetPageNumber(null, 10)).toBeNull();
    expect(targetPageNumber('3', 0)).toBeNull();
  });
  it('without a known total, only clamps from below', () => {
    expect(targetPageNumber('40', null)).toBe(40);
    expect(targetPageNumber('0', null)).toBe(1);
  });
});
