/**
 * The one date formatter: day before month everywhere ("14 Nov", "14 Nov 2025", "14 November 2026").
 * Server timestamps go through parseServerDate before they reach it; date-only strings ("2026-11-14")
 * go through formatWrittenOn, which never parses them as UTC.
 */

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface DayOptions {
  /** "14 November" instead of "14 Nov". */
  long?: boolean;
  /** 'auto' (default): the year only when it is not now's year. */
  year?: 'auto' | 'always';
  /** Read the date in this zone instead of the viewer's (tests, UTC display). */
  timeZone?: string;
}

function parts(d: Date, timeZone?: string): { day: number; month: number; year: number } {
  if (!timeZone) return { day: d.getDate(), month: d.getMonth(), year: d.getFullYear() };
  const out = new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric', month: 'numeric', year: 'numeric' })
    .formatToParts(d)
    .reduce<Record<string, number>>((acc, p) => (p.type === 'literal' ? acc : { ...acc, [p.type]: Number(p.value) }), {});
  return { day: out.day, month: out.month - 1, year: out.year };
}

/** "14 Nov"; "14 Nov 2025" in another year; "14 November 2026" with `long` and `year: 'always'`. */
export function formatDay(d: Date, now: Date = new Date(), options: DayOptions = {}): string {
  const { day, month, year } = parts(d, options.timeZone);
  const text = `${day} ${(options.long ? MONTHS_LONG : MONTHS_SHORT)[month]}`;
  const withYear = options.year === 'always' || year !== parts(now, options.timeZone).year;
  return withYear ? `${text} ${year}` : text;
}

/** A date-only string ('2026-11-16') as '16 Nov', with the year when not now's. Never new Date(iso). */
export function formatWrittenOn(isoDate: string, now: Date = new Date()): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return formatDay(new Date(year, month - 1, day), now);
}
