import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { SentTo } from '@/components/SentTo';

describe('SentTo', () => {
  it('lists where a page went', () => {
    render(<SentTo names={['Notion', 'Obsidian']} variant="line" />);
    expect(screen.getByText('Sent to')).toBeInTheDocument();
    expect(screen.getByText('Notion')).toHaveClass('text-status-sent', 'bg-status-sent-bg');
    expect(screen.getByText('Obsidian')).toBeInTheDocument();
  });
  it('says a page stays here', () => {
    render(<SentTo names={[]} variant="line" />);
    expect(screen.getByText('Stays here, not sent to any app')).toBeInTheDocument();
  });
  it('short form joins names or says "Stays here"', () => {
    const { rerender } = render(<SentTo names={['Notion', 'Obsidian']} variant="short" />);
    expect(screen.getByText('Notion, Obsidian')).toHaveClass('text-status-sent', 'font-semibold');
    rerender(<SentTo names={[]} variant="short" />);
    expect(screen.getByText('Stays here')).toHaveClass('font-normal');
  });
});
