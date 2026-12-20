import { describe, it, expect } from 'vitest';
import { formatWrittenOn, pageHeading, cardLead } from '@/lib/pageMeta';

const now = new Date('2026-11-16T12:00:00');

describe('formatWrittenOn', () => {
  it('formats a written date without a year in the current year', () => {
    expect(formatWrittenOn('2026-11-16', now)).toBe('16 Nov');
    expect(formatWrittenOn('2026-01-01', now)).toBe('1 Jan');
    expect(formatWrittenOn('2025-12-03', now)).toBe('3 Dec 2025');
  });
});

describe('pageHeading', () => {
  it('heads a titled, dated page', () => {
    expect(pageHeading({ page_number: 13, title: 'Worktop samples', written_on: '2026-11-16' }, now)).toEqual({
      title: 'Worktop samples',
      folio: 'Page 13, dated 16 Nov',
    });
  });
  it('falls back to the page number', () => {
    expect(pageHeading({ page_number: 4, title: null, written_on: '2026-11-16' }, now)).toEqual({ title: null, folio: 'Page 4' });
    expect(pageHeading({ page_number: 4, title: 'Sunday', written_on: null }, now)).toEqual({ title: 'Sunday', folio: 'Page 4' });
  });
});

describe('cardLead', () => {
  it('does not repeat the title in the excerpt', () => {
    expect(
      cardLead({ latest_title: 'Worktop samples', preview: '**Date: 16-11-2026**\n---\n## Worktop samples\nThree oak' })
    ).toEqual({ title: 'Worktop samples', text: 'Three oak' });
    expect(cardLead({ latest_title: null, preview: 'Slept badly' })).toEqual({ title: null, text: 'Slept badly' });
  });
  it('keeps the excerpt when it does not start with the title', () => {
    expect(cardLead({ latest_title: 'Sunday', preview: 'Slept badly' })).toEqual({ title: 'Sunday', text: 'Slept badly' });
    expect(cardLead({ latest_title: null, preview: null })).toEqual({ title: null, text: '' });
  });
});
