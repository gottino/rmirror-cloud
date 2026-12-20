import type { Page } from '@/lib/api';

export type PageState =
  | { kind: 'text' }
  | { kind: 'unsynced' | 'busy' | 'waits' | 'failed' | 'empty'; line: string };

const EMPTY_LINE = 'No handwriting found on this page';

/**
 * What a page shows in place of (or beside) its transcript. `text` means the
 * transcript is shown; every other kind carries the one line to show instead.
 */
export function pageState(page: Pick<Page, 'ocr_status' | 'ocr_text'>, now: Date = new Date()): PageState {
  switch (page.ocr_status) {
    case 'not_synced':
      return { kind: 'unsynced', line: 'Not synced from your reMarkable yet' };
    case 'pending':
    case 'processing':
    case 'pending_retry':
      return { kind: 'busy', line: 'Being transcribed' };
    case 'pending_quota': {
      const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const month = next.toLocaleString('en-US', { month: 'long' });
      return { kind: 'waits', line: `Waits for ${month}’s allowance. It will be transcribed on 1 ${month}.` };
    }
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
