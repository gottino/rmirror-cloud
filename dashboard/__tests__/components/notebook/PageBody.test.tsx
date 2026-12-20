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

  describe('markdown headings in a transcript', () => {
    const md = '# Feedback notes\n\nIntro\n\n# Big part\n\n## Smaller part\n\n### Smallest';

    it('never renders h1 or h2; levels start below the entry heading', () => {
      const { container } = render(<PageBody page={{ ...base, ocr_text: md }} headingLevel={3} />);
      expect(container.querySelectorAll('h1, h2, h3')).toHaveLength(0);
      expect(screen.getByRole('heading', { level: 4, name: 'Big part' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 5, name: 'Smaller part' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 6, name: 'Smallest' })).toBeInTheDocument();
    });

    it('stays at h6 or below however deep the entry is', () => {
      const { container } = render(<PageBody page={{ ...base, ocr_text: md }} headingLevel={5} />);
      expect(container.querySelectorAll('h1, h2, h3, h4, h5')).toHaveLength(0);
      expect(screen.getAllByRole('heading', { level: 6 }).length).toBeGreaterThan(0);
    });

    it('drops the first line when it repeats the page title, but copies the whole transcript', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText } });
      render(<PageBody page={{ ...base, ocr_text: md, title: 'Feedback notes' }} headingLevel={3} />);
      expect(screen.queryByText('Feedback notes')).toBeNull();
      expect(screen.getByText('Intro')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
      });
      expect(writeText).toHaveBeenCalledWith(md);
    });

    it('keeps a first line that differs from the title', () => {
      render(<PageBody page={{ ...base, ocr_text: md, title: 'Feedback' }} headingLevel={3} />);
      expect(screen.getByRole('heading', { name: 'Feedback notes' })).toBeInTheDocument();
    });
  });
});
