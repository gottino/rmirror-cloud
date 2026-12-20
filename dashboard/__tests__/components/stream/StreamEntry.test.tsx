import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { StreamEntry } from '../../../components/stream/StreamEntry';
import type { RecentPage } from '../../../lib/api';
import type { StreamRun } from '../../../lib/stream';

const now = new Date(2026, 10, 16, 20, 0);
let nextId = 1;

function page(over: Partial<RecentPage> = {}): RecentPage {
  return {
    id: nextId++,
    page_number: 14,
    notebook_id: 7,
    notebook_uuid: 'nb-7',
    notebook_name: 'Kitchen',
    full_path: null,
    ocr_status: 'completed',
    ocr_text: 'Oak worktop, matt finish',
    title: null,
    written_on: null,
    sent_to: [],
    has_pdf: true,
    arrived_at: new Date(2026, 10, 16, 18, 42).toISOString(),
    ...over,
  };
}

const run = (pages: RecentPage[]): StreamRun => ({ notebookId: pages[0].notebook_id, notebookName: pages[0].notebook_name, pages });

describe('StreamEntry', () => {
  it('heads a single titled page with notebook, title and written date', () => {
    render(<StreamEntry run={run([page({ title: 'Worktop samples', written_on: '2026-11-16' })])} now={now} />);
    const h2 = screen.getByRole('heading', { level: 3 });
    expect(within(h2).getByText('Kitchen')).toBeInTheDocument();
    expect(within(h2).getByText('Worktop samples')).toBeInTheDocument();
    expect(within(h2).getByText('16 Nov')).toBeInTheDocument();
    expect(screen.getByText('18:42')).toBeInTheDocument();
  });

  it('heads an untitled page "Notebook page N"', () => {
    render(<StreamEntry run={run([page({ notebook_name: 'Notebook', page_number: 52 })])} now={now} />);
    expect(screen.getByRole('heading', { level: 3, name: 'Notebook page 52' })).toBeInTheDocument();
  });

  it('groups a run under "Kitchen, 3 pages" with one section per page', () => {
    const pages = [
      page({ page_number: 16, title: 'Tiles', written_on: '2026-11-16' }),
      page({ page_number: 15 }),
      page({ page_number: 14, title: 'Worktop samples' }),
    ];
    render(<StreamEntry run={run(pages)} now={now} />);
    expect(screen.getByRole('heading', { level: 3, name: 'Kitchen 3 pages' })).toBeInTheDocument();
    const subs = screen.getAllByRole('heading', { level: 4 });
    expect(subs).toHaveLength(3);
    expect(subs[0]).toHaveTextContent('Tiles');
    expect(subs[0]).toHaveTextContent('16 Nov');
    expect(subs[1]).toHaveTextContent('Page 15');
    expect(subs[2]).toHaveTextContent('Worktop samples');
  });

  it('ends a transcribed page on where it was sent', () => {
    const { rerender } = render(<StreamEntry run={run([page({ sent_to: ['Notion'] })])} now={now} />);
    expect(screen.getByText('Sent to')).toBeInTheDocument();
    expect(screen.getByText('Notion')).toBeInTheDocument();
    rerender(<StreamEntry run={run([page({ sent_to: [] })])} now={now} />);
    expect(screen.getByText('Stays here, not sent to any app')).toBeInTheDocument();
  });

  it('shows a waiting page’s line and no transcript', () => {
    const { container } = render(
      <StreamEntry run={run([page({ ocr_status: 'pending_quota', ocr_text: null })])} now={now} />
    );
    expect(screen.getByText(/^Waits for December’s allowance\. It will be transcribed on 1 December\./)).toBeInTheDocument();
    expect(screen.queryByText('Copy as Markdown')).toBeNull();
    expect(container.querySelector('article')?.className).toContain('py-4');
  });

  it('links the notebook name to the page', () => {
    render(<StreamEntry run={run([page({ page_number: 14 })])} now={now} />);
    expect(screen.getByRole('link', { name: 'Kitchen' })).toHaveAttribute('href', '/notebooks/7?page=14');
  });

  it('links a run to its newest page', () => {
    render(<StreamEntry run={run([page({ page_number: 16 }), page({ page_number: 15 })])} now={now} />);
    expect(screen.getByRole('link', { name: 'Kitchen' })).toHaveAttribute('href', '/notebooks/7?page=16');
  });

  it('offers the original page only for a page with a PDF, framed with its number', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:test/1');
    URL.revokeObjectURL = vi.fn();
    const loadPdf = vi.fn().mockResolvedValue(new Blob(['x']));
    const { container, rerender } = render(<StreamEntry run={run([page({ page_number: 14 })])} now={now} loadPdf={loadPdf} />);
    fireEvent.click(screen.getByRole('button', { name: 'Original page' }));
    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    expect(container.querySelector('iframe')).toHaveAttribute('title', 'Original of page 14');
    rerender(<StreamEntry run={run([page({ page_number: 14, has_pdf: false })])} now={now} loadPdf={loadPdf} />);
    expect(screen.queryByRole('button', { name: /original page/i })).toBeNull();
  });
});
