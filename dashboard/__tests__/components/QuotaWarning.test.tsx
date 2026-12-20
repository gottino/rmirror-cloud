import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QuotaWarning } from '../../components/QuotaWarning';
import { formatQuotaDate } from '../../lib/plan';

// Mock the quota context
vi.mock('@/lib/quota-context', () => ({
  useQuota: vi.fn(),
}));

// Mock analytics
vi.mock('@/lib/analytics', () => ({
  trackEvent: vi.fn(),
}));

import { useQuota } from '@/lib/quota-context';

const mockUseQuota = vi.mocked(useQuota);

function mockQuota(overrides: Record<string, unknown> = {}) {
  const defaults = {
    quota_type: 'ocr',
    used: 15,
    limit: 30,
    remaining: 15,
    percentage_used: 50,
    is_near_limit: false,
    is_exhausted: false,
    reset_at: '2026-02-01T12:00:00Z',
    period_start: '2026-01-01T00:00:00Z',
  };
  return { ...defaults, ...overrides };
}

describe('QuotaWarning', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when quota is below 80%', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ percentage_used: 50, is_near_limit: false }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    const { container } = render(<QuotaWarning />);
    expect(container.firstChild).toBeNull();
  });

  it('shows warning banner at 80%+ quota', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 24, remaining: 6, percentage_used: 80, is_near_limit: true }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaWarning />);
    // Space between the banner and the Stream / Cards / List tabs below it
    expect(screen.getByRole('region', { name: 'Pages transcribed this month' })).toHaveClass('mb-6');

    expect(screen.getByText('Most of this month’s pages are used')).toBeInTheDocument();
    expect(screen.getByText('24 of 30 pages transcribed this month. 6 left.')).toBeInTheDocument();
  });

  it('shows exhausted state at 100% quota', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 30, remaining: 0, percentage_used: 100, is_near_limit: true, is_exhausted: true }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaWarning />);

    expect(screen.getByText('This month’s pages are used up')).toBeInTheDocument();
    expect(
      screen.getByText(`New pages still sync and wait. They are transcribed and sent on from ${formatQuotaDate('2026-02-01T12:00:00Z')}.`),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/OCR/);
  });

  it('can be dismissed', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 24, remaining: 6, percentage_used: 80, is_near_limit: true }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    const { container } = render(<QuotaWarning />);

    expect(screen.getByText('Most of this month’s pages are used')).toBeInTheDocument();

    // Find and click dismiss button
    const dismissButton = container.querySelector('button');
    expect(dismissButton).toBeInTheDocument();
    fireEvent.click(dismissButton!);

    // Should be dismissed
    expect(screen.queryByText('Most of this month’s pages are used')).not.toBeInTheDocument();
  });

  it('has a see plans link', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 24, remaining: 6, percentage_used: 80, is_near_limit: true }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaWarning />);

    expect(screen.getByText('See plans')).toBeInTheDocument();
    const upgradeLink = screen.getByText('See plans').closest('a');
    expect(upgradeLink).toHaveAttribute('href', '/billing');
  });

  it('says see plans when exhausted too', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 30, remaining: 0, percentage_used: 100, is_near_limit: true, is_exhausted: true }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaWarning />);

    expect(screen.getByText('See plans').closest('a')).toHaveAttribute('href', '/billing');
  });

  it('upgrade button links to billing page', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 24, remaining: 6, percentage_used: 80, is_near_limit: true }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaWarning />);

    const upgradeLink = screen.getByText('See plans');
    expect(upgradeLink).toBeInTheDocument();
    expect(upgradeLink.closest('a')).toHaveAttribute('href', '/billing');
  });

  it('says 1 left, not 1 lefts or a negative, near the end', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 29, remaining: 1, percentage_used: 96.7, is_near_limit: true }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    render(<QuotaWarning />);
    expect(screen.getByText('29 of 30 pages transcribed this month. 1 left.')).toBeInTheDocument();
  });

  it('shows nothing for an unlimited plan', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 900, limit: -1, remaining: -1, percentage_used: 0 }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    const { container } = render(<QuotaWarning />);
    expect(container.firstChild).toBeNull();
  });

  it('handles NaN percentage gracefully', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 0, limit: 0, remaining: 0, percentage_used: NaN, is_near_limit: false }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    const { container } = render(<QuotaWarning />);
    // Should not render when percentage is NaN
    expect(container.firstChild).toBeNull();
  });

  it('has only one link to the billing page', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 24, remaining: 6, percentage_used: 80, is_near_limit: true }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    render(<QuotaWarning />);
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByRole('region', { name: /pages transcribed/i })).toBeInTheDocument();
  });

  it.each([
    ['at the limit', 30],
    ['over the limit', 35],
  ])('says used up %s even when the backend flag is false', (_n, used) => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used, remaining: 0, percentage_used: 100, is_exhausted: false, is_near_limit: false }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    render(<QuotaWarning />);
    expect(screen.getByText('This month’s pages are used up')).toBeInTheDocument();
    expect(screen.queryByText(/0 left/)).toBeNull();
  });

  it('says when pages are transcribed even without a reset date', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 30, percentage_used: 100, is_exhausted: true, reset_at: undefined }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    render(<QuotaWarning />);
    expect(screen.getByText(/sent on once the month resets\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/undefined|Invalid|NaN/);
  });
});
