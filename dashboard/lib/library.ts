import type { NotebookTreeNode, SyncProgress } from '@/lib/api';
import { stripMarkers } from '@/lib/markdownText';
import { parseServerDate } from '@/lib/serverDate';
import { formatDay } from '@/lib/dates';

export type LibraryView = 'stream' | 'cards' | 'list';

/** Value of ?view=; anything else, or no value, is 'stream'. */
export function parseView(param: string | null): LibraryView {
  return param === 'cards' || param === 'list' ? param : 'stream';
}

/** Notebooks shown per date group before "Show all". */
export const GROUP_CAP = 12;
/** A group only slightly over the cap shows everything; a control for two more would be silly. */
const CAP_SLACK = 2;

export type DateGroupLabel = 'Today' | 'Last week' | 'Last month' | 'Last year' | 'Older';
export type DateGroup = { label: DateGroupLabel; notebooks: NotebookTreeNode[] };

const DAY_MS = 24 * 60 * 60 * 1000;
const ORDER: DateGroupLabel[] = ['Today', 'Last week', 'Last month', 'Last year', 'Older'];

/** The date a notebook is filed and shown under. */
export function notebookDate(n: NotebookTreeNode): string | null {
  return n.last_opened || n.last_synced_at;
}

/** Same buckets and order as the old groupNotebooksByDate; empty groups are dropped. */
export function groupByDate(notebooks: NotebookTreeNode[], now: Date = new Date()): DateGroup[] {
  const buckets: Record<DateGroupLabel, NotebookTreeNode[]> = {
    Today: [],
    'Last week': [],
    'Last month': [],
    'Last year': [],
    Older: [],
  };

  for (const n of notebooks) {
    const dateStr = notebookDate(n);
    if (!dateStr) {
      buckets.Older.push(n);
      continue;
    }
    const when = parseServerDate(dateStr);
    if (!when) {
      buckets.Older.push(n);
      continue;
    }
    const days = Math.floor((now.getTime() - when.getTime()) / DAY_MS);
    if (days === 0) buckets.Today.push(n);
    else if (days <= 7) buckets['Last week'].push(n);
    else if (days <= 30) buckets['Last month'].push(n);
    else if (days <= 365) buckets['Last year'].push(n);
    else buckets.Older.push(n);
  }

  const time = (n: NotebookTreeNode) => {
    return parseServerDate(notebookDate(n))?.getTime() ?? null;
  };
  for (const list of Object.values(buckets)) {
    list.sort((a, b) => {
      const ta = time(a);
      const tb = time(b);
      if (ta === null) return 1;
      if (tb === null) return -1;
      return tb - ta;
    });
  }

  return ORDER.filter((label) => buckets[label].length > 0).map((label) => ({ label, notebooks: buckets[label] }));
}

/** The notebooks of a group to show now. */
export function visibleNotebooks(notebooks: NotebookTreeNode[], showAll: boolean): NotebookTreeNode[] {
  return showAll || notebooks.length <= GROUP_CAP + CAP_SLACK ? notebooks : notebooks.slice(0, GROUP_CAP);
}

/** Markdown excerpt as one line of plain text. */
export function plainExcerpt(markdown: string | null): string {
  if (!markdown) return '';
  const lines = markdown.split('\n');
  // The first line of a transcript is its **Date: ...** stamp
  if (lines.length > 0 && /^\s*\*{0,2}Date:.*$/.test(lines[0])) lines.shift();
  return lines
    .filter((line) => !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line))
    .map((line) =>
      line
        .replace(/^\s*(>\s*)+/, '')
        .replace(/^\s*#{1,6}\s*/, '')
        .replace(/^\s*[-*+]\s+(\[[ xX]\]\s*)?/, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
        // _em_ and __strong__, but not the underscores inside snake_case words
        .replace(/(^|\W)(_{1,2})(?=\S)([^_]+?)\2(?!\w)/g, '$1$3')
        .replace(/`([^`]+)`/g, '$1')
    )
    // Whatever a cut-off preview leaves unclosed (`**Date: …`, a heading run mid-line)
    .map((line) => stripMarkers(line).text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a notebook's status line says, or null when everything is transcribed. */
export function notebookState(
  p: SyncProgress | null,
  /** The quota's real reset date, formatted; quota periods are rolling, not calendar months. */
  resetDate?: string | null
): { text: string; tone: 'wait' | 'soft' } | null {
  if (!p) return null;
  const notSynced = p.not_synced_pages > 0 ? `${plural(p.not_synced_pages, 'page', 'pages')} not synced yet` : null;
  let quota: string | null = null;
  if (p.pending_quota_pages > 0) {
    quota = `${plural(p.pending_quota_pages, 'page waits', 'pages wait')} for your next allowance${resetDate ? ` on ${resetDate}` : ''}`;
  }
  if (notSynced && quota) return { text: `${notSynced}, ${quota}`, tone: 'wait' };
  if (notSynced) return { text: notSynced, tone: 'wait' };
  if (quota) return { text: quota, tone: 'soft' };
  return null;
}

/** Short date for a card or row ("14 Nov"); the year only when it is not this one. */
export function formatNotebookDate(dateStr: string | null, now: Date = new Date()): string {
  const d = parseServerDate(dateStr);
  return d ? formatDay(d, now) : 'No date';
}

export type HomeContent = 'search' | 'searching' | 'search-error' | 'wizard' | 'stream' | 'cards' | 'list';

/**
 * What the home page's main area shows. While a search is active neither the Stream nor
 * Cards / List mount (the Stream would fetch and flash under the search).
 */
export function homeContent(s: {
  isSearchMode: boolean;
  hasResults: boolean;
  searchLoading: boolean;
  searchFailed: boolean;
  showWizard: boolean;
  view: LibraryView;
}): HomeContent {
  if (s.isSearchMode) {
    if (s.hasResults) return 'search';
    if (!s.searchLoading && s.searchFailed) return 'search-error';
    return 'searching';
  }
  return s.showWizard ? 'wizard' : s.view;
}
