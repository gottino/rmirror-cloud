import { render, screen, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { Landing } from '../../../components/landing/Landing';

vi.mock('next/font/google', () => ({ Caveat: () => ({ variable: 'font-hand' }) }));
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) =>
    React.createElement('a', { href, ...rest }, children),
}));

describe('Landing', () => {
  it('has one h1 and sends a visitor to sign up', () => {
    render(<Landing signedIn={false} />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const starts = screen.getAllByRole('link', { name: 'Start free' });
    expect(starts.length).toBeGreaterThan(1);
    for (const link of starts) expect(link).toHaveAttribute('href', '/sign-up');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
  });

  it('sends a signed-in visitor to the app and hides Sign in', () => {
    render(<Landing signedIn />);
    for (const link of screen.getAllByRole('link', { name: 'Open rMirror' })) expect(link).toHaveAttribute('href', '/dashboard');
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Start free' })).not.toBeInTheDocument();
  });

  it('describes every product shot for screen readers and says "transcribed", never "OCR"', () => {
    const { container } = render(<Landing signedIn={false} />);
    const shots = screen.getAllByRole('img').filter((el) => el.getAttribute('aria-label') !== 'rMirror');
    expect(shots).toHaveLength(5);
    for (const shot of shots) expect(shot.getAttribute('aria-label')!.length).toBeGreaterThan(40);
    expect(container.textContent).not.toMatch(/OCR/);
  });

  it('shows the plans with the allowances the backend enforces', () => {
    render(<Landing signedIn={false} />);
    const plans = document.getElementById('plans')!;
    expect(within(plans).getByText('200 pages transcribed a month')).toBeInTheDocument();
    expect(within(plans).getByText('500 pages transcribed a month')).toBeInTheDocument();
  });

  it('keeps the legal, support and source links in the footer', () => {
    render(<Landing signedIn={false} />);
    const footer = screen.getByRole('navigation', { name: 'Footer' });
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/legal/terms');
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/legal/privacy');
    expect(within(footer).getByRole('link', { name: 'Support' })).toHaveAttribute('href', 'mailto:support@rmirror.io');
  });
});
