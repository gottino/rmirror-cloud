import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { PageBody } from '../../../components/notebook/PageBody';

const base = { id: 7, ocr_status: 'completed' as const, ocr_text: 'Oak worktop' };

describe('PageBody', () => {
  afterEach(() => vi.useRealTimers());

  it('treats a missing sent_to as an empty list', () => {
    render(<PageBody page={base} />);
    expect(screen.getByText('Stays here, not sent to any app')).toBeInTheDocument();
  });

  it('shows "Couldn’t copy" in place of the label for two seconds when the copy is refused', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<PageBody page={base} />);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
    });
    expect(screen.getByRole('button', { name: 'Couldn’t copy' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('button', { name: 'Copy as Markdown' })).toBeInTheDocument();
    spy.mockRestore();
  });

  it('pushes "Copy as Markdown" right from sm:', () => {
    render(<PageBody page={base} />);
    expect(screen.getByRole('button', { name: 'Copy as Markdown' }).className).toContain('sm:ml-auto');
  });

  it('offers the original only when it can load one', () => {
    const { rerender } = render(<PageBody page={base} />);
    expect(screen.queryByRole('button', { name: 'Original page' })).toBeNull();
    rerender(<PageBody page={{ ...base, pdf_s3_key: 'pdfs/7.pdf' }} loadPdf={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Original page' })).toBeInTheDocument();
    rerender(<PageBody page={{ ...base, has_pdf: false }} loadPdf={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Original page' })).toBeNull();
  });
});
