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
