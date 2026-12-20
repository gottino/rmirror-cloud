import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { ProTierInfoCard } from '../../components/ProTierInfoCard';

describe('ProTierInfoCard', () => {
  it('is informational only: no email input or waitlist form', () => {
    const { container } = render(<ProTierInfoCard />);

    expect(screen.getByRole('heading', { name: 'Pro' })).toBeInTheDocument();
    expect(screen.getByText('Not available yet')).toBeInTheDocument();
    expect(screen.queryByText(/Launching|Coming Soon|OCR/)).toBeNull();
    expect(screen.getByText('Expected price')).toBeInTheDocument();
    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('form')).toBeNull();
    expect(screen.queryByText(/waitlist/i)).toBeNull();
  });
});
