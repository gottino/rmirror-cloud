import { describe, it, expect } from 'vitest';
import { pageState } from '../../lib/pageState';
import type { Page } from '../../lib/api';

const now = new Date('2026-11-16T12:00:00');

function page(over: Partial<Page>): Page {
  return {
    id: 1,
    notebook_id: 1,
    page_number: 1,
    ocr_status: 'completed',
    ocr_text: null,
    ocr_error: null,
    title: null,
    written_on: null,
    sent_to: [],
    pdf_s3_key: null,
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-01T10:00:00Z',
    ...over,
  };
}

describe('pageState', () => {
  it.each([
    ['not_synced', null, 'unsynced', 'Not synced from your reMarkable yet'],
    ['pending', null, 'busy', 'Being transcribed'],
    ['processing', null, 'busy', 'Being transcribed'],
    ['pending_retry', null, 'busy', 'Being transcribed'],
    ['pending_quota', null, 'waits', 'Waits for December’s allowance. It will be transcribed on 1 December.'],
    ['failed', null, 'failed', 'Couldn’t be transcribed'],
    ['completed', '', 'empty', 'No handwriting found on this page'],
    ['completed', null, 'empty', 'No handwriting found on this page'],
    ['skipped', null, 'empty', 'No handwriting found on this page'],
  ] as const)('%s', (ocr_status, ocr_text, kind, line) => {
    expect(pageState(page({ ocr_status, ocr_text }), now)).toEqual({ kind, line });
  });

  it('rolls over the year for pending_quota in December', () => {
    expect(pageState(page({ ocr_status: 'pending_quota' }), new Date('2026-12-20T12:00:00'))).toEqual({
      kind: 'waits',
      line: 'Waits for January’s allowance. It will be transcribed on 1 January.',
    });
  });

  it('a transcribed page is text', () => {
    expect(pageState(page({ ocr_status: 'completed', ocr_text: 'Oak' }))).toEqual({ kind: 'text' });
  });
});
