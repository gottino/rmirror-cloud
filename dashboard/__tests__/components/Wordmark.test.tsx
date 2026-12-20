import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { Wordmark } from '@/components/Wordmark';

describe('Wordmark', () => {
  it('is one image named rMirror', () => {
    render(<Wordmark />);
    expect(screen.getByRole('img', { name: 'rMirror' })).toBeInTheDocument();
  });
  it('typesets only "irror"', () => {
    const { container } = render(<Wordmark />);
    expect(container.textContent).toBe('irror');
  });
});
