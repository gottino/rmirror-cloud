import { render, screen, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { NotebookHeader, type NotebookHeaderProps } from '../../../components/notebook/NotebookHeader';

function props(over: Partial<NotebookHeaderProps> = {}): NotebookHeaderProps {
  return {
    name: 'Kitchen',
    folders: [],
    totalPages: 4,
    lastSyncedAt: null,
    createdAt: null,
    destinations: [],
    exporting: false,
    searchOpen: false,
    onExport: vi.fn(),
    onSearch: vi.fn(),
    ...over,
  };
}

describe('NotebookHeader', () => {
  it('shows the facts day first and reads naive server times as UTC', () => {
    // 23:30 UTC on 15 Nov 2025 is 00:30 on 16 Nov in Zurich
    render(<NotebookHeader {...props({ lastSyncedAt: '2025-11-15T23:30:00', createdAt: '2025-03-02T10:00:00' })} />);
    expect(within(screen.getByText('Last synced').parentElement as HTMLElement).getByText('16 Nov 2025')).toBeInTheDocument();
    expect(within(screen.getByText('Created').parentElement as HTMLElement).getByText('2 Mar 2025')).toBeInTheDocument();
  });

  it('lists where the notebook was sent', () => {
    render(<NotebookHeader {...props({ destinations: ['Notion', 'Obsidian'] })} />);
    const term = screen.getByText('Sent to');
    expect(within(term.parentElement as HTMLElement).getByText('Notion, Obsidian')).toBeInTheDocument();
  });

  it('says "Stays here" when sent nowhere', () => {
    render(<NotebookHeader {...props()} />);
    const term = screen.getByText('Sent to');
    expect(within(term.parentElement as HTMLElement).getByText('Stays here')).toBeInTheDocument();
  });

  it('the search toggle reports whether the search is open', () => {
    const { rerender } = render(<NotebookHeader {...props()} />);
    expect(screen.getByRole('button', { name: 'Search in this notebook' })).toHaveAttribute('aria-expanded', 'false');
    rerender(<NotebookHeader {...props({ searchOpen: true })} />);
    expect(screen.getByRole('button', { name: 'Search in this notebook' })).toHaveAttribute('aria-expanded', 'true');
  });
});
