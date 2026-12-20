import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotebookPageEntry } from '../../../components/notebook/NotebookPageEntry';
import type { Page } from '../../../lib/api';

function page(over: Partial<Page> = {}): Page {
  return {
    id: 7,
    notebook_id: 1,
    page_number: 3,
    ocr_status: 'completed',
    ocr_text: 'Oak worktop, **matt** finish',
    ocr_error: null,
    title: null,
    written_on: null,
    sent_to: [],
    pdf_s3_key: 'pages/7.pdf',
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-01T10:00:00Z',
    ...over,
  };
}

describe('NotebookPageEntry', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:test/1');
    URL.revokeObjectURL = vi.fn();
  });

  it('shows the transcript and no original until asked', () => {
    const { container } = render(<NotebookPageEntry page={page()} loadPdf={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Page 3' })).toBeInTheDocument();
    expect(screen.getByText(/Oak worktop/)).toBeInTheDocument();
    expect(container.querySelector('iframe, object')).toBeNull();
    expect(screen.getByRole('button', { name: 'Original page' })).toBeInTheDocument();
  });

  it('"Original page" loads the PDF once and toggles it', async () => {
    const loadPdf = vi.fn().mockResolvedValue(new Blob(['x']));
    const { container } = render(<NotebookPageEntry page={page()} loadPdf={loadPdf} />);
    fireEvent.click(screen.getByRole('button', { name: 'Original page' }));
    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Hide original page' }));
    expect(container.querySelector('iframe')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Original page' }));
    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    expect(loadPdf).toHaveBeenCalledTimes(1);
  });

  it('copies the Markdown source', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<NotebookPageEntry page={page()} loadPdf={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument());
    expect(writeText).toHaveBeenCalledWith('Oak worktop, **matt** finish');
  });

  it('a failed page shows its line and no transcript', () => {
    render(<NotebookPageEntry page={page({ ocr_status: 'failed', ocr_text: null })} loadPdf={vi.fn()} />);
    expect(screen.getByText('Couldn’t be transcribed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy as Markdown' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Original page' })).toBeInTheDocument();
  });

  it('offers no original for a page that is not synced', () => {
    render(<NotebookPageEntry page={page({ ocr_status: 'not_synced', ocr_text: null, pdf_s3_key: null })} loadPdf={vi.fn()} />);
    expect(screen.getByText('Not synced from your reMarkable yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Original page' })).not.toBeInTheDocument();
  });

  it('carries id="page-N" for ?page=N', () => {
    const { container } = render(<NotebookPageEntry page={page()} loadPdf={vi.fn()} />);
    expect(container.querySelector('#page-3')).not.toBeNull();
  });
});
