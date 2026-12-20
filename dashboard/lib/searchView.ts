import type { SearchResult } from '@/lib/api';

export type SearchRange = 'any' | 'week' | 'month' | 'year';

export const RANGES: { key: SearchRange; label: string }[] = [
  { key: 'any', label: 'Any time' },
  { key: 'week', label: 'Last week' },
  { key: 'month', label: 'Last month' },
  { key: 'year', label: 'Last year' },
];

export const PAGES_PER_HIT = 5;
export const NAME_LIST_CAP = 8;

const RANGE_DAYS: Record<Exclude<SearchRange, 'any'>, number> = { week: 7, month: 30, year: 365 };
const DAY_MS = 24 * 60 * 60 * 1000;

export function parseRange(param: string | null): SearchRange {
  return RANGES.some((r) => r.key === param) ? (param as SearchRange) : 'any';
}

export function rangeStart(range: SearchRange, now: Date = new Date()): string | undefined {
  if (range === 'any') return undefined;
  return new Date(now.getTime() - RANGE_DAYS[range] * DAY_MS).toISOString();
}

export type Segment = { text: string; mark: boolean };

const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;

/**
 * Split text into marked and plain segments. Safe on any input: ranges are
 * sorted, clamped, snapped out of surrogate pairs, merged and stripped of empties.
 */
export function markRanges(text: string, ranges: [number, number][]): Segment[] {
  const len = text.length;
  const clean: [number, number][] = [];
  for (const [rawStart, rawEnd] of ranges) {
    if (Number.isNaN(rawStart) || Number.isNaN(rawEnd)) continue;
    let start = Math.max(0, Math.min(len, Math.floor(rawStart)));
    let end = Math.max(0, Math.min(len, Math.ceil(rawEnd)));
    if (end <= start) continue;
    if (start > 0 && isLow(text.charCodeAt(start)) && isHigh(text.charCodeAt(start - 1))) start -= 1;
    if (end < len && isLow(text.charCodeAt(end)) && isHigh(text.charCodeAt(end - 1))) end += 1;
    clean.push([start, end]);
  }
  clean.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: [number, number][] = [];
  for (const [start, end] of clean) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }

  const segments: Segment[] = [];
  let pos = 0;
  for (const [start, end] of merged) {
    if (start > pos) segments.push({ text: text.slice(pos, start), mark: false });
    segments.push({ text: text.slice(start, end), mark: true });
    pos = end;
  }
  if (pos < len) segments.push({ text: text.slice(pos), mark: false });
  return segments;
}

/** Case-insensitive, non-overlapping occurrences of query in text (no RegExp). */
export function findRanges(text: string, query: string): [number, number][] {
  if (query.length < 1) return [];
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  // Lower-casing can change length for a few characters; fall back to no marks then.
  if (haystack.length !== text.length || needle.length !== query.length) return [];
  const found: [number, number][] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;
    found.push([at, at + needle.length]);
    from = at + needle.length;
  }
  return found;
}

export function splitResults(results: SearchResult[]): { withPages: SearchResult[]; nameOnly: SearchResult[] } {
  const withPages: SearchResult[] = [];
  const nameOnly: SearchResult[] = [];
  for (const r of results) (r.matched_pages.length > 0 ? withPages : nameOnly).push(r);
  return { withPages, nameOnly };
}

/**
 * 'House/Renovation/Kitchen' -> 'House / Renovation' (the folders above the notebook).
 * The backend's full_path ends in the notebook's own name, so a top-level notebook has no folder.
 * Null, empty, a leading slash and empty segments are tolerated.
 */
export function folderOf(fullPath: string | null): string {
  if (!fullPath) return '';
  return fullPath.split('/').filter(Boolean).slice(0, -1).join(' / ');
}

const WHEN: Record<SearchRange, string> = {
  any: '',
  week: ' from the last week',
  month: ' from the last month',
  year: ' from the last year',
};

const notebooks = (n: number) => `${n} ${n === 1 ? 'notebook' : 'notebooks'}`;

export function searchLead(input: {
  results: SearchResult[];
  hasMore: boolean;
  query: string;
  folderName: string | null;
  range: SearchRange;
}): { headline: string; line: string; empty: boolean } {
  const { results, hasMore, query, folderName, range } = input;
  const where = folderName ? ` in ${folderName}` : '';
  const when = WHEN[range];
  const q = `“${query}”`;

  if (results.length === 0) {
    return {
      headline: `Nothing mentions ${q}${where}${when}.`,
      line: 'Search looks at notebook names and transcribed text. Pages still waiting to be transcribed can’t be found yet.',
      empty: true,
    };
  }

  const pages = results.reduce((sum, r) => sum + r.total_matched_pages, 0);
  const more = hasMore ? 'More than ' : '';

  if (pages > 0) {
    const withPages = results.filter((r) => r.matched_pages.length > 0).length;
    const named = results.filter((r) => r.name_match).length;
    const headline = hasMore
      ? `More than ${pages} pages mention ${q}.`
      : `${pages} ${pages === 1 ? 'page mentions' : 'pages mention'} ${q}.`;
    let line = `In ${notebooks(withPages)}${where}${when}.`;
    if (named > 0) line += ` ${named === 1 ? '1 notebook has' : `${named} notebooks have`} it in the name.`;
    return { headline, line, empty: false };
  }

  const n = results.length;
  return {
    headline: `${more}${notebooks(n)} named ${q}.`,
    line: `Searched${where || ' all notebooks'}${when}.`,
    empty: false,
  };
}
