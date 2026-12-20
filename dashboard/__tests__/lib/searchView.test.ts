import { describe, it, expect } from 'vitest';
import {
  markRanges, findRanges, splitResults, folderOf, searchLead, parseRange, rangeStart,
  RANGES, PAGES_PER_HIT, NAME_LIST_CAP,
} from '@/lib/searchView';
import type { SearchResult, MatchedPage } from '@/lib/api';

function page(n: number): MatchedPage {
  return {
    page_id: n, page_uuid: `p${n}`, page_number: n, score: 1, title: null, written_on: null,
    snippet: { text: 'oak', highlights: [[0, 3]] },
  } as MatchedPage;
}

function result(name: string, pages: number, nameMatch: boolean, total = pages): SearchResult {
  return {
    notebook_id: 1, notebook_uuid: `u-${name}`, visible_name: name, document_type: 'notebook',
    full_path: null, name_match: nameMatch, name_score: 0, best_score: 0, updated_at: '2026-01-01T00:00:00Z',
    matched_pages: Array.from({ length: pages }, (_, i) => page(i + 1)),
    total_matched_pages: total,
  };
}
const hit = (name: string, pages: number, nameMatch: boolean) => result(name, pages, nameMatch);
const nameOnly = (name: string) => result(name, 0, true);

describe('constants', () => {
  it('exposes ranges and caps', () => {
    expect(RANGES.map((r) => r.label)).toEqual(['Any time', 'Last week', 'Last month', 'Last year']);
    expect(PAGES_PER_HIT).toBe(5);
    expect(NAME_LIST_CAP).toBe(8);
  });
});

describe('markRanges', () => {
  it('marks API ranges in order, merging overlaps and clamping', () => {
    expect(markRanges('oak and Oak', [[8, 11], [0, 3], [1, 2], [9, 40]])).toEqual([
      { text: 'oak', mark: true }, { text: ' and ', mark: false }, { text: 'Oak', mark: true },
    ]);
    expect(markRanges('plain', [])).toEqual([{ text: 'plain', mark: false }]);
  });
  it('merges touching ranges and drops empty, negative and inverted ones', () => {
    expect(markRanges('abcdef', [[0, 2], [2, 4], [5, 5], [4, 3], [-5, -1]])).toEqual([
      { text: 'abcd', mark: true }, { text: 'ef', mark: false },
    ]);
  });
  it('never splits a surrogate pair', () => {
    const text = 'a😀b';
    for (const r of [[2, 3], [1, 2], [0, 2], [2, 4]] as [number, number][]) {
      const segs = markRanges(text, [r]);
      expect(segs.map((s) => s.text).join('')).toBe(text);
      for (const s of segs) {
        expect(s.text).not.toMatch(/^[\uDC00-\uDFFF]/);
        expect(s.text).not.toMatch(/[\uD800-\uDBFF]$/);
      }
    }
  });
  it('handles empty text and junk input without throwing', () => {
    expect(markRanges('', [[0, 3]])).toEqual([]);
    expect(markRanges('abc', [[NaN, 2], [1, Infinity]] as [number, number][]).map((s) => s.text).join('')).toBe('abc');
  });
});

describe('findRanges', () => {
  it('finds a query with regex characters, case-insensitively', () => {
    expect(findRanges('Draft C++ (draft)', 'c++ (draft)')).toEqual([[6, 17]]);
    expect(findRanges('Oak oak', 'OAK')).toEqual([[0, 3], [4, 7]]);
  });
  it('is non-overlapping and empty for an empty query', () => {
    expect(findRanges('aaaa', 'aa')).toEqual([[0, 2], [2, 4]]);
    expect(findRanges('abc', '')).toEqual([]);
  });
});

describe('splitResults', () => {
  it('splits page matches from name-only matches in API order', () => {
    const a = hit('A', 2, false);
    const b = nameOnly('B');
    const c = hit('C', 1, true);
    const d = nameOnly('D');
    const { withPages, nameOnly: names } = splitResults([a, b, c, d]);
    expect(withPages).toEqual([a, c]);
    expect(names).toEqual([b, d]);
  });
});

describe('folderOf', () => {
  it('shows the folder above a notebook', () => {
    expect(folderOf('House/Renovation/Kitchen')).toBe('House / Renovation');
    expect(folderOf('Journal')).toBe('');
    expect(folderOf(null)).toBe('');
  });
  it('is empty for a top-level notebook and an empty path', () => {
    expect(folderOf('')).toBe('');
    expect(folderOf('Journal')).toBe('');
  });
  it('tolerates a leading slash and empty segments', () => {
    expect(folderOf('/Test/Path')).toBe('Test');
    expect(folderOf('/Journal')).toBe('');
    expect(folderOf('House//Renovation/Kitchen')).toBe('House / Renovation');
    expect(folderOf('House/Kitchen/')).toBe('House');
  });
  it('keeps trash and orphan prefixes as folders', () => {
    expect(folderOf('🗑️ Trash/Old notes')).toBe('🗑️ Trash');
    expect(folderOf('📁 Orphan')).toBe('');
  });
});

describe('searchLead', () => {
  it('heads page matches', () => {
    const lead = searchLead({ results: [hit('Kitchen', 3, true), hit('Garden', 1, false)], hasMore: false,
      query: 'oak', folderName: 'House', range: 'month' });
    expect(lead).toEqual({ headline: '4 pages mention “oak”.',
      line: 'In 2 notebooks in House from the last month. 1 notebook has it in the name.', empty: false });
  });
  it('uses singular forms', () => {
    expect(searchLead({ results: [hit('Kitchen', 1, false)], hasMore: false, query: 'oak', folderName: null, range: 'any' }))
      .toEqual({ headline: '1 page mentions “oak”.', line: 'In 1 notebook.', empty: false });
  });
  it('never understates a partial window', () => {
    expect(searchLead({ results: [hit('Kitchen', 40, false)], hasMore: true, query: 'oak', folderName: null, range: 'any' }).headline)
      .toBe('More than 40 pages mention “oak”.');
  });
  it('heads name-only matches', () => {
    expect(searchLead({ results: [nameOnly('Oak floor')], hasMore: false, query: 'oak', folderName: null, range: 'any' }))
      .toEqual({ headline: '1 notebook named “oak”.', line: 'Searched all notebooks.', empty: false });
    expect(searchLead({ results: [nameOnly('A'), nameOnly('B')], hasMore: true, query: 'oak', folderName: 'House', range: 'year' }))
      .toEqual({ headline: 'More than 2 notebooks named “oak”.', line: 'Searched in House from the last year.', empty: false });
  });
  it('says nothing mentions the query, naming the filters', () => {
    expect(searchLead({ results: [], hasMore: false, query: 'oak', folderName: 'Garden', range: 'week' }))
      .toEqual({
        headline: 'Nothing mentions “oak” in Garden from the last week.',
        line: 'Search looks at notebook names and transcribed text. Pages still waiting to be transcribed can’t be found yet.',
        empty: true,
      });
  });
});

describe('parseRange', () => {
  it.each([[null, 'any'], ['week', 'week'], ['decade', 'any']])('parseRange(%s)', (p, r) => expect(parseRange(p)).toBe(r));
});

describe('rangeStart', () => {
  const now = new Date('2026-12-20T12:00:00.000Z');
  it('returns undefined for any and ISO strings N days back otherwise', () => {
    expect(rangeStart('any', now)).toBeUndefined();
    expect(rangeStart('week', now)).toBe('2026-12-13T12:00:00.000Z');
    expect(rangeStart('month', now)).toBe('2026-11-20T12:00:00.000Z');
    expect(rangeStart('year', now)).toBe('2025-12-20T12:00:00.000Z');
  });
});
