import { describe, it, expect } from 'vitest';
import type { FirstSyncNotebook, RecentPage } from '../../lib/api';
import {
  dayLabel,
  entryHeading,
  firstSyncLine,
  groupStream,
  lead,
  startOfLocalDay,
  timeOfDay,
  type StreamRun,
} from '../../lib/stream';

const now = new Date(2026, 10, 16, 20, 0);

let nextId = 1;
function page(over: Partial<RecentPage> = {}): RecentPage {
  return {
    id: nextId++,
    page_number: 1,
    notebook_id: 1,
    notebook_uuid: 'nb-1',
    notebook_name: 'Kitchen',
    full_path: null,
    ocr_status: 'completed',
    ocr_text: null,
    title: null,
    written_on: null,
    sent_to: [],
    has_pdf: true,
    arrived_at: new Date(2026, 10, 16, 18, 42).toISOString(),
    ...over,
  };
}
const ids: Record<string, number> = { Kitchen: 1, Journal: 2, Ideas: 3 };
const p = (name: string, pageNumber: number) =>
  page({ notebook_name: name, notebook_id: ids[name], page_number: pageNumber });
const titled = (name: string, title: string, writtenOn: string) =>
  page({ notebook_name: name, notebook_id: ids[name], title, written_on: writtenOn });
const untitled = (name: string, pageNumber: number) => p(name, pageNumber);
const run = (pages: RecentPage[]): StreamRun => ({
  notebookId: pages[0].notebook_id,
  notebookName: pages[0].notebook_name,
  pages,
});
const fs = (over: Partial<FirstSyncNotebook>): FirstSyncNotebook => ({
  notebook_id: 1,
  notebook_uuid: 'nb-1',
  name: 'Kitchen',
  pages: 1,
  transcribed: 1,
  waiting: 0,
  sent_to: [],
  arrived_at: new Date(2026, 10, 16, 18, 0).toISOString(),
  ...over,
});

const l = { arrived_at: new Date(2026, 10, 16, 18, 42).toISOString(), notebook_name: 'Kitchen' };
const fri = new Date(2026, 10, 13, 17, 0).toISOString();
const threeWeeksAgo = new Date(2026, 9, 26, 10, 0).toISOString();

describe('stream', () => {
  it('labels days', () => {
    expect(dayLabel(new Date(2026, 10, 16), now)).toBe('Today');
    expect(dayLabel(new Date(2026, 10, 15), now)).toBe('Yesterday');
    expect(dayLabel(new Date(2026, 10, 13), now)).toBe('Friday, 13 November');
    expect(dayLabel(new Date(2025, 11, 3), now)).toBe('Wednesday, 3 December 2025');
  });

  it('starts the local day at midnight', () => {
    expect(startOfLocalDay(now)).toEqual(new Date(2026, 10, 16, 0, 0, 0, 0));
  });

  it('formats the local time of day', () => {
    expect(timeOfDay(new Date(2026, 10, 16, 18, 42).toISOString())).toBe('18:42');
    expect(timeOfDay(new Date(2026, 10, 16, 7, 5).toISOString())).toBe('07:05');
  });

  it('groups by local day, not by the UTC date', () => {
    const days = groupStream([page({ arrived_at: new Date(2026, 10, 15, 23, 30).toISOString() })], now);
    expect(days[0].label).toBe('Yesterday');
    expect(days[0].key).toBe('2026-11-15');
  });

  it('makes a new run when the notebook changes, even back to an earlier one', () => {
    const days = groupStream([p('Kitchen', 14), p('Kitchen', 13), p('Journal', 120), p('Kitchen', 12)], now);
    expect(days[0].runs.map((r) => [r.notebookName, r.pages.length])).toEqual([
      ['Kitchen', 2],
      ['Journal', 1],
      ['Kitchen', 1],
    ]);
  });

  it('keeps server order across days', () => {
    const days = groupStream(
      [p('Kitchen', 2), page({ arrived_at: new Date(2026, 10, 15, 9, 0).toISOString() })],
      now
    );
    expect(days.map((d) => d.label)).toEqual(['Today', 'Yesterday']);
  });

  it('heads entries', () => {
    expect(entryHeading(run([titled('Kitchen', 'Worktop samples', '2026-11-16')]), now)).toEqual({
      notebook: 'Kitchen',
      title: 'Worktop samples',
      meta: '16 Nov',
    });
    expect(entryHeading(run([untitled('Ideas', 52)]), now)).toEqual({ notebook: 'Ideas', title: null, meta: 'page 52' });
    expect(entryHeading(run([untitled('Kitchen', 14), untitled('Kitchen', 13)]), now).meta).toBe('2 pages');
  });

  it('gives a titled page without a written date no meta', () => {
    expect(entryHeading(run([page({ title: 'Plan', written_on: null })]), now).meta).toBeNull();
  });

  it('writes the lead', () => {
    expect(lead({ todayCount: 12, latest: l, folderName: null, now }).headline).toBe('12 pages today.');
    expect(lead({ todayCount: 1, latest: l, folderName: 'Renovation', now }).headline).toBe('1 page today in Renovation.');
    expect(lead({ todayCount: 0, latest: { arrived_at: fri, notebook_name: 'Kitchen' }, folderName: null, now })).toEqual({
      headline: 'Nothing new since Friday.',
      line: 'The last page came from Kitchen.',
    });
    expect(
      lead({ todayCount: 0, latest: { arrived_at: threeWeeksAgo, notebook_name: 'Garden' }, folderName: null, now }).headline
    ).toBe('Nothing new since 26 October.');
    expect(lead({ todayCount: 0, latest: null, folderName: null, now })).toEqual({
      headline: 'No pages yet.',
      line: 'Install the Mac app and open it. Pages show up here as they sync.',
    });
    expect(lead({ todayCount: 0, latest: null, folderName: 'Garden', now })).toEqual({
      headline: 'No pages in Garden yet.',
      line: null,
    });
  });

  it('describes a first-sync notebook', () => {
    expect(firstSyncLine(fs({ pages: 31, transcribed: 0, waiting: 31 }), now)).toBe('All 31 wait for December’s allowance');
    expect(firstSyncLine(fs({ pages: 120, transcribed: 30, waiting: 90 }), now)).toBe(
      '30 transcribed, 90 wait for December’s allowance'
    );
    expect(firstSyncLine(fs({ pages: 9, transcribed: 9, waiting: 0 }), now)).toBeNull();
  });

  it('writes midnight as 00:05, not 24:05', () => {
    expect(timeOfDay(new Date(2026, 10, 16, 0, 5).toISOString())).toBe('00:05');
  });

  it('calls an arrival at 23:30 "Yesterday" when seen at 00:05', () => {
    const justAfterMidnight = new Date(2026, 10, 17, 0, 5);
    const days = groupStream([page({ arrived_at: new Date(2026, 10, 16, 23, 30).toISOString() })], justAfterMidnight);
    expect(days[0].label).toBe('Yesterday');
  });

  it('says "Nothing new today." when the latest page arrived today but nothing counts as today', () => {
    expect(
      lead({ todayCount: 0, latest: { arrived_at: new Date(2026, 10, 16, 9, 0).toISOString(), notebook_name: 'Kitchen' }, folderName: null, now })
    ).toEqual({ headline: 'Nothing new today.', line: 'The last page came from Kitchen.' });
  });

  it('wraps December to January in the first-sync line', () => {
    const dec = new Date(2026, 11, 20, 12, 0);
    expect(firstSyncLine(fs({ pages: 31, transcribed: 0, waiting: 31 }), dec)).toBe('All 31 wait for January’s allowance');
  });

  it('is grammatical for one waiting page', () => {
    expect(firstSyncLine(fs({ pages: 1, transcribed: 0, waiting: 1 }), now)).toBe('1 page waits for December’s allowance');
    expect(firstSyncLine(fs({ pages: 6, transcribed: 5, waiting: 1 }), now)).toBe(
      '5 transcribed, 1 waits for December’s allowance'
    );
  });
});
