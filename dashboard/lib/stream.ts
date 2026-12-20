import type { FirstSyncNotebook, RecentPage } from '@/lib/api';
import { formatDay, formatWrittenOn } from '@/lib/dates';
import { parseServerDate } from '@/lib/serverDate';

export type StreamRun = { notebookId: number; notebookName: string; pages: RecentPage[] };
export type StreamDay = { key: string; label: string; runs: StreamRun[] };

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Whole local calendar days from `day` to `now` (DST-safe: compares calendar dates). */
function daysBetween(day: Date, now: Date): number {
  const a = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((b - a) / 86_400_000);
}

function localKey(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 'Today', 'Yesterday', 'Friday, 14 November', or with the year when it is not now's year. */
export function dayLabel(day: Date, now: Date = new Date()): string {
  const diff = daysBetween(day, now);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return `${DAY_NAMES[day.getDay()]}, ${formatDay(day, now, { long: true })}`;
}

/** Keeps the server order, buckets by the viewer's local day, and starts a new run whenever the notebook changes. */
export function groupStream(items: RecentPage[], now: Date = new Date()): StreamDay[] {
  const days: StreamDay[] = [];
  for (const item of items) {
    const arrived = parseServerDate(item.arrived_at) ?? new Date(NaN);
    const key = localKey(arrived);
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      day = { key, label: dayLabel(startOfLocalDay(arrived), now), runs: [] };
      days.push(day);
    }
    const last = day.runs[day.runs.length - 1];
    if (last && last.notebookId === item.notebook_id) {
      last.pages.push(item);
    } else {
      day.runs.push({ notebookId: item.notebook_id, notebookName: item.notebook_name, pages: [item] });
    }
  }
  return days;
}

export function entryHeading(
  run: StreamRun,
  now: Date = new Date()
): { notebook: string; title: string | null; meta: string | null } {
  const notebook = run.notebookName;
  if (run.pages.length > 1) return { notebook, title: null, meta: `${run.pages.length} pages` };
  const page = run.pages[0];
  if (page.title) {
    return { notebook, title: page.title, meta: page.written_on ? formatWrittenOn(page.written_on, now) : null };
  }
  return { notebook, title: null, meta: `page ${page.page_number}` };
}

/** '18:42' in the viewer's local time. */
export function timeOfDay(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(parseServerDate(iso) ?? new Date(NaN));
}

export function lead(input: {
  todayCount: number;
  latest: { arrived_at: string; notebook_name: string } | null;
  folderName: string | null;
  now?: Date;
}): { headline: string; line: string | null } {
  const { todayCount, latest, folderName } = input;
  const now = input.now ?? new Date();
  if (todayCount > 0) {
    const in_ = folderName ? ` in ${folderName}` : '';
    return { headline: `${plural(todayCount, 'page', 'pages')} today${in_}.`, line: null };
  }
  if (!latest) {
    return folderName
      ? { headline: `No pages in ${folderName} yet.`, line: null }
      : { headline: 'No pages yet.', line: 'Install the Mac app and open it. Pages show up here as they sync.' };
  }
  const arrived = parseServerDate(latest.arrived_at) ?? new Date(NaN);
  const diff = daysBetween(arrived, now);
  let since: string;
  if (diff <= 0) since = 'today';
  else if (diff === 1) since = 'yesterday';
  else if (diff < 7) since = DAY_NAMES[arrived.getDay()];
  else {
    since = formatDay(arrived, now, { long: true });
  }
  const headline = diff <= 0 ? 'Nothing new today.' : `Nothing new since ${since}.`;
  return { headline, line: `The last page came from ${latest.notebook_name}.` };
}

/** The first-sync status line of a notebook; null when nothing waits (show SentTo instead). */
export function firstSyncLine(n: FirstSyncNotebook, resetDate?: string | null): string | null {
  if (n.waiting <= 0) return null;
  // The quota's real reset date: periods are rolling 30-day windows, not calendar months
  const allowance = `for your next allowance${resetDate ? ` on ${resetDate}` : ''}`;
  if (n.transcribed <= 0) {
    return n.waiting === 1 ? `1 page waits ${allowance}` : `All ${n.waiting} wait ${allowance}`;
  }
  return `${n.transcribed} transcribed, ${n.waiting} ${n.waiting === 1 ? 'waits' : 'wait'} ${allowance}`;
}
