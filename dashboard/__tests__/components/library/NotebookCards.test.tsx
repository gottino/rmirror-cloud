import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { NotebookCards } from '@/components/library/NotebookCards';
import { NotebookList } from '@/components/library/NotebookList';
import { LibraryTabs } from '@/components/library/LibraryTabs';
import type { NotebookTreeNode } from '@/lib/api';

// The global Link mock drops className; the stretched-link test needs it
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) =>
    React.createElement('a', { href, ...rest }, children),
}));

function nb(id: number, over: Partial<NotebookTreeNode> = {}): NotebookTreeNode {
  return {
    id,
    notebook_uuid: `uuid-${id}`,
    visible_name: `Notebook ${id}`,
    document_type: 'notebook',
    parent_uuid: null,
    full_path: null,
    created_at: null,
    last_synced_at: '2025-12-01T08:00:00Z',
    last_opened: null,
    is_folder: false,
    preview: null,
    sync_progress: null,
    latest_title: null,
    destinations: [],
    children: [],
    ...over,
  };
}
const forty = Array.from({ length: 40 }, (_, i) => nb(i + 1));

describe.each([
  ['NotebookCards', NotebookCards],
  ['NotebookList', NotebookList],
])('%s', (_name, Component) => {
  it('shows 12 of a 40-notebook group and a control for the rest', () => {
    render(<Component groups={[{ label: 'Last year', notebooks: forty }]} />);
    expect(screen.getAllByRole('article')).toHaveLength(12);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 40 in last year' }));
    expect(screen.getAllByRole('article')).toHaveLength(40);
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
  });

  it('shows everything when a group is only slightly over the cap', () => {
    render(<Component groups={[{ label: 'Today', notebooks: forty.slice(0, 13) }]} />);
    expect(screen.getAllByRole('article')).toHaveLength(13);
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
  });

  it('shows the group name with its count', () => {
    render(<Component groups={[{ label: 'Last year', notebooks: forty }]} />);
    const heading = screen.getByRole('heading', { name: /Last year/ });
    expect(heading).toHaveTextContent('Last year');
    expect(within(heading).getByText('40')).toBeInTheDocument();
  });

  it('links each notebook name to its page', () => {
    render(<Component groups={[{ label: 'Today', notebooks: [nb(7), nb(8)] }]} />);
    expect(screen.getByRole('link', { name: 'Notebook 7' })).toHaveAttribute('href', '/notebooks/7');
    expect(screen.getByRole('link', { name: 'Notebook 8' })).toHaveAttribute('href', '/notebooks/8');
  });

  it('stretches the link over the whole item and keeps delete above it', () => {
    render(<Component groups={[{ label: 'Today', notebooks: [nb(7)] }]} onDelete={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Notebook 7' })).toHaveClass('after:absolute', 'after:inset-0');
    expect(screen.getByRole('article')).toHaveClass('relative');
    const del = screen.getByRole('button', { name: 'Delete notebook' });
    expect(del).toHaveClass('relative', 'z-10', '[@media(hover:none)]:opacity-100');
  });

  it('says what to do when there are no notebooks', () => {
    render(<Component groups={[]} />);
    expect(screen.getByText(/Nothing here yet/)).toBeInTheDocument();
  });

  it('names the folder when a filtered folder is empty', () => {
    render(<Component groups={[]} folderName="Kitchen" />);
    expect(screen.getByText('No notebooks in Kitchen.')).toBeInTheDocument();
  });

  it('shows the excerpt as plain text and the state line', () => {
    const n = nb(1, {
      preview: '**Date: 16-11-2026**\n## Worktop samples',
      sync_progress: { total_pages: 5, synced_pages: 2, not_synced_pages: 3, pending_quota_pages: 0 },
    });
    render(<Component groups={[{ label: 'Today', notebooks: [n] }]} />);
    expect(screen.getByText('Worktop samples')).toBeInTheDocument();
    expect(screen.getByText('3 pages not synced yet')).toBeInTheDocument();
  });

  it('shows the latest title in bold before the excerpt', () => {
    const n = nb(1, { latest_title: 'Worktop samples', preview: '## Worktop samples\nThree oak' });
    render(<Component groups={[{ label: 'Today', notebooks: [n] }]} />);
    const b = screen.getByText('Worktop samples');
    expect(b.tagName).toBe('B');
    expect(b.parentElement).toHaveTextContent('Worktop samplesThree oak');
  });

  it('shows where the notebook was sent, or "Stays here"', () => {
    const sent = nb(1, { destinations: ['Notion', 'Obsidian'] });
    const { unmount } = render(<Component groups={[{ label: 'Today', notebooks: [sent] }]} />);
    expect(screen.getByText('Notion, Obsidian')).toHaveClass('text-status-sent');
    unmount();
    render(<Component groups={[{ label: 'Today', notebooks: [nb(2)] }]} />);
    expect(screen.getByText('Stays here')).toBeInTheDocument();
  });

  it('an untitled notebook shows the excerpt only', () => {
    const n = nb(1, { preview: 'Slept badly' });
    render(<Component groups={[{ label: 'Today', notebooks: [n] }]} />);
    expect(screen.getByText('Slept badly').querySelector('b')).toBeNull();
  });

  it('omits the state line when everything is transcribed', () => {
    const n = nb(1, { sync_progress: { total_pages: 5, synced_pages: 5, not_synced_pages: 0, pending_quota_pages: 0 } });
    render(<Component groups={[{ label: 'Today', notebooks: [n] }]} />);
    expect(screen.queryByText(/not synced|allowance/)).not.toBeInTheDocument();
  });

  it('deletes through onDelete', () => {
    const onDelete = vi.fn();
    render(<Component groups={[{ label: 'Today', notebooks: [nb(3)] }]} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete notebook' }));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }));
  });
});

describe('LibraryTabs', () => {
  it('has Cards and List tabs, marks the active one and reports a change', () => {
    const onChange = vi.fn();
    render(<LibraryTabs view="cards" onChange={onChange} />);
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Cards' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'List' })).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByRole('tab', { name: 'List' }));
    expect(onChange).toHaveBeenCalledWith('list');
  });
});
