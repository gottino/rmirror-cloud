import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QuotaDisplay } from '../../components/QuotaDisplay';

// Mock the quota context
vi.mock('@/lib/quota-context', () => ({
  useQuota: vi.fn(),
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

describe('QuotaDisplay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('renders nothing while loading', () => {
    mockUseQuota.mockReturnValue({
      quota: null,
      loading: true,
      error: null,
      refetch: vi.fn(),
    });

    const { container } = render(<QuotaDisplay />);
    expect(container.firstChild).toBeNull();
  });

  it('renders quota information when data loads', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota() as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaDisplay />);

    expect(screen.getByText('15')).toBeInTheDocument();
    expect(screen.getByText(/\/ 30 pages transcribed/)).toBeInTheDocument();
  });

  it('shows green status when quota is under 67%', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 10, remaining: 20, percentage_used: 33.33 }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaDisplay variant="full" />);

    expect(screen.getByText('Available')).toBeInTheDocument();
  });

  it('shows yellow/warning status when quota is between 67% and 90%', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 25, remaining: 5, percentage_used: 83.33, is_near_limit: true }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaDisplay variant="full" />);

    expect(screen.getByText('Almost used up')).toBeInTheDocument();
  });

  it('shows red/exhausted status when quota is at 100%', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 30, remaining: 0, percentage_used: 100, is_near_limit: true, is_exhausted: true }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaDisplay variant="full" />);

    expect(screen.getByText('Used up')).toBeInTheDocument();
  });

  const exhausted = () =>
    mockQuota({ used: 30, remaining: 0, percentage_used: 100, is_near_limit: true, is_exhausted: true }) as any;

  it('calls onQuotaExceeded from an effect when quota is exhausted', () => {
    const onQuotaExceeded = vi.fn();
    mockUseQuota.mockReturnValue({ quota: exhausted(), loading: false, error: null, refetch: vi.fn() });

    render(<QuotaDisplay onQuotaExceeded={onQuotaExceeded} />);

    expect(onQuotaExceeded).toHaveBeenCalledTimes(1);
  });

  it('does not call onQuotaExceeded again on re-render or poll update', () => {
    const onQuotaExceeded = vi.fn();
    mockUseQuota.mockReturnValue({ quota: exhausted(), loading: false, error: null, refetch: vi.fn() });

    const { rerender } = render(<QuotaDisplay onQuotaExceeded={onQuotaExceeded} />);
    mockUseQuota.mockReturnValue({ quota: exhausted(), loading: false, error: null, refetch: vi.fn() });
    act(() => {
      rerender(<QuotaDisplay onQuotaExceeded={onQuotaExceeded} />);
      rerender(<QuotaDisplay onQuotaExceeded={() => onQuotaExceeded()} />);
    });

    expect(onQuotaExceeded).toHaveBeenCalledTimes(1);
  });

  it('does not call onQuotaExceeded when quota is not exhausted', () => {
    const onQuotaExceeded = vi.fn();
    mockUseQuota.mockReturnValue({ quota: mockQuota() as any, loading: false, error: null, refetch: vi.fn() });

    render(<QuotaDisplay onQuotaExceeded={onQuotaExceeded} />);

    expect(onQuotaExceeded).not.toHaveBeenCalled();
  });

  it('renders nothing when quota is null', () => {
    mockUseQuota.mockReturnValue({
      quota: null,
      loading: false,
      error: 'API Error',
      refetch: vi.fn(),
    });

    const { container } = render(<QuotaDisplay />);
    expect(container.firstChild).toBeNull();
  });

  it('renders compact variant correctly', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota() as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaDisplay variant="compact" />);

    expect(screen.getByText('15')).toBeInTheDocument();
    expect(screen.getByText(/\/ 30 pages transcribed/)).toBeInTheDocument();

    // Should NOT show "Available" in compact mode
    expect(screen.queryByText('Available')).not.toBeInTheDocument();
  });

  it('renders full variant with reset date', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota() as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaDisplay variant="full" />);

    expect(screen.getByText('15 left')).toBeInTheDocument();
    expect(screen.getByText(/Resets/)).toBeInTheDocument();
  });

  it('handles NaN percentage gracefully', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: NaN, remaining: NaN, percentage_used: NaN }) as any,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<QuotaDisplay variant="compact" />);

    // Should render without crashing
    expect(screen.getByText(/transcribed/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|undefined|-\d/);
  });

  it('shows unlimited without a bar, a limit or a left count', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 120, limit: -1, remaining: -1, percentage_used: 0 }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    const { container } = render(<QuotaDisplay variant="full" />);
    expect(screen.getByText('Unlimited')).toBeInTheDocument();
    expect(screen.getByText('Available')).toBeInTheDocument();
    expect(container.querySelector('.h-2')).toBeNull();
    expect(container.textContent).not.toMatch(/undefined|NaN|-1| left/);
  });

  it.each([
    ['at the limit', 30],
    ['over the limit', 35],
  ])('says used up %s with the flag false, and 0 left', (_n, used) => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used, percentage_used: 100, is_exhausted: false, is_near_limit: false }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    render(<QuotaDisplay variant="full" />);
    expect(screen.getByText('Used up')).toBeInTheDocument();
    expect(screen.getByText('0 left')).toBeInTheDocument();
  });

  it('never fills the bar while pages are left', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 299, limit: 300, percentage_used: 99.67, is_near_limit: true }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    const { container } = render(<QuotaDisplay variant="full" />);
    expect((container.querySelector('.h-full') as HTMLElement).style.width).toBe('99%');
    expect(screen.getByText('1 left')).toBeInTheDocument();
  });

  it('opens the dialog at the limit with the flag false, as with the flag true', () => {
    const onQuotaExceeded = vi.fn();
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ used: 30, percentage_used: 100, is_exhausted: false }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    render(<QuotaDisplay onQuotaExceeded={onQuotaExceeded} />);
    expect(onQuotaExceeded).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['unlimited with the flag set', { limit: -1, used: 40, is_exhausted: true }],
    ['unknown limit', { limit: 0, used: 0, percentage_used: NaN }],
  ])('does not open the dialog for %s', (_n, o) => {
    const onQuotaExceeded = vi.fn();
    mockUseQuota.mockReturnValue({ quota: mockQuota(o) as any, loading: false, error: null, refetch: vi.fn() });
    render(<QuotaDisplay onQuotaExceeded={onQuotaExceeded} />);
    expect(onQuotaExceeded).not.toHaveBeenCalled();
  });

  it('shows an unknown limit neutrally: no Available, no bar, no figures', () => {
    mockUseQuota.mockReturnValue({
      quota: mockQuota({ limit: 0, used: 0, percentage_used: NaN }) as any,
      loading: false, error: null, refetch: vi.fn(),
    });
    const { container } = render(<QuotaDisplay variant="full" />);
    expect(screen.queryByText('Available')).toBeNull();
    expect(container.querySelector('.h-2')).toBeNull();
    expect(container.querySelector('.text-status-sent')).toBeNull();
    expect(container.textContent).not.toMatch(/\d/);
  });
});
