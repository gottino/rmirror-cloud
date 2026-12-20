import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { LibraryTabs } from '@/components/library/LibraryTabs';

describe('LibraryTabs', () => {
  it('puts Stream first and selects it by default', () => {
    render(<LibraryTabs view="stream" onChange={vi.fn()} />);
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Stream', 'Cards', 'List']);
    expect(screen.getByRole('tab', { name: 'Stream' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Cards' })).toHaveAttribute('aria-selected', 'false');
  });

  it('choosing Cards calls onChange("cards")', () => {
    const onChange = vi.fn();
    render(<LibraryTabs view="stream" onChange={onChange} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Cards' }));
    expect(onChange).toHaveBeenCalledWith('cards');
  });

  it('marks List selected and moves with the arrow keys', () => {
    const onChange = vi.fn();
    render(<LibraryTabs view="list" onChange={onChange} />);
    expect(screen.getByRole('tab', { name: 'List' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'List' }), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('stream');
  });
});
