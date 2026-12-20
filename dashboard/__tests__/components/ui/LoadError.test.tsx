import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { LoadError } from '../../../components/ui';

describe('LoadError', () => {
  it('is one plain line with a secondary "Try again"', () => {
    const onRetry = vi.fn();
    render(<LoadError message="Couldn’t load your notebooks." onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/^Couldn’t load your notebooks\.$/);
    expect(screen.getByRole('alert')).toHaveClass('text-status-wait');
    const button = screen.getByRole('button', { name: 'Try again' });
    expect(button.className).not.toContain('bg-primary');
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
