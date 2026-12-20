import type { Page } from '@/lib/api';

export type PageState =
  | { kind: 'text' }
  | { kind: 'unsynced' | 'busy' | 'waits' | 'failed' | 'empty'; line: string };

const EMPTY_LINE = 'No handwriting found on this page';

/**
 * What a page shows in place of (or beside) its transcript. `text` means the
 * transcript is shown; every other kind carries the one line to show instead.
 * `resetDate` is the quota's real reset date, formatted ("14 Jan"); quota periods are
 * rolling 30-day windows, so no date is guessed when it is unknown.
 */
export function pageState(page: Pick<Page, 'ocr_status' | 'ocr_text'>, resetDate?: string | null): PageState {
  switch (page.ocr_status) {
    case 'not_synced':
      return { kind: 'unsynced', line: 'Not synced from your reMarkable yet' };
    case 'pending':
    case 'processing':
    case 'pending_retry':
      return { kind: 'busy', line: 'Being transcribed' };
    case 'pending_quota':
      return {
        kind: 'waits',
        line: resetDate
          ? `Waits for your next allowance. It will be transcribed on ${resetDate}.`
          : 'Waits for your next allowance.',
      };
    case 'failed':
      return { kind: 'failed', line: 'Couldn’t be transcribed' };
    case 'skipped':
      return { kind: 'empty', line: EMPTY_LINE };
    case 'completed':
      return page.ocr_text && page.ocr_text.trim() ? { kind: 'text' } : { kind: 'empty', line: EMPTY_LINE };
    default:
      return { kind: 'busy', line: 'Being transcribed' };
  }
}
