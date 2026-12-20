import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { QuotaExceededModal } from '../../components/QuotaExceededModal';
import { formatQuotaDate } from '../../lib/plan';

const RESET = formatQuotaDate('2026-02-01T12:00:00Z');

const quota = {
  quota_type: 'ocr',
  used: 30,
  limit: 30,
  remaining: 0,
  percentage_used: 100,
  is_near_limit: true,
  is_exhausted: true,
  reset_at: '2026-02-01T12:00:00Z',
  period_start: '2026-01-01T00:00:00Z',
} as any;

describe('QuotaExceededModal', () => {
  it('says what keeps working and what waits, in the new words', () => {
    render(<QuotaExceededModal isOpen onClose={vi.fn()} quota={quota} />);

    expect(screen.getByText('Your notebooks keep syncing.')).toBeInTheDocument();
    expect(screen.getByText('Original pages stay available.')).toBeInTheDocument();
    expect(screen.getByText(`Transcription waits until ${RESET}.`)).toBeInTheDocument();
    expect(screen.getByText('Sending to Notion, Obsidian and Todoist waits too.')).toBeInTheDocument();
    expect(screen.queryByText(/Readwise|OCR/)).toBeNull();
    expect(screen.getByRole('link', { name: /see plans/i })).toHaveAttribute('href', '/billing');
  });

  it('can be closed while quota is exhausted', () => {
    const onClose = vi.fn();
    render(<QuotaExceededModal isOpen onClose={onClose} quota={quota} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('copes with a missing reset date', () => {
    render(<QuotaExceededModal isOpen onClose={vi.fn()} quota={{ ...quota, reset_at: undefined }} />);
    expect(screen.getByText('Transcription waits until the month resets.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/undefined|Invalid|NaN/);
  });

  it('never claims the pages are used up on an unlimited plan, even when opened by a 402', () => {
    render(<QuotaExceededModal isOpen onClose={vi.fn()} quota={{ ...quota, limit: -1, used: 40, is_exhausted: true }} />);
    expect(screen.queryByText(/used up/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Pages and transcription' })).toBeInTheDocument();
  });

  it('copes with an unlimited plan', () => {
    render(<QuotaExceededModal isOpen onClose={vi.fn()} quota={{ ...quota, limit: -1, used: 40 }} />);
    expect(document.body.textContent).not.toMatch(/undefined|NaN|-1|of 30/);
    expect(screen.getByText('That couldn’t be done on your current plan.')).toBeInTheDocument();
  });

  it('shows the counts at and over the limit', () => {
    render(<QuotaExceededModal isOpen onClose={vi.fn()} quota={{ ...quota, used: 35, is_exhausted: false }} />);
    expect(screen.getByText('35 of 30 pages transcribed this month.')).toBeInTheDocument();
  });

  it.each([
    ['unlimited', { limit: -1, used: 40, is_exhausted: true }],
    ['unknown', { limit: 0, used: 0, is_exhausted: false }],
  ])('says only what is known when the state is %s', (_n, o) => {
    render(<QuotaExceededModal isOpen onClose={vi.fn()} quota={{ ...quota, ...o }} />);
    expect(screen.getByText('That couldn’t be done on your current plan.')).toBeInTheDocument();
    expect(screen.queryByText(/waits|keep syncing|Notion/)).toBeNull();
    expect(document.body.textContent).not.toContain(RESET as string);
    expect(screen.getByRole('link', { name: /see plans/i })).toHaveAttribute('href', '/billing');
  });
});
