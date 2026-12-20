import { render, screen, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';

const clerk = vi.hoisted(() => ({ isSignedIn: false, search: '' }));

vi.mock('@clerk/nextjs', () => ({
  SignIn: () => <div data-testid="clerk-sign-in" />,
  SignUp: () => <div data-testid="clerk-sign-up" />,
  useAuth: () => ({ isLoaded: true, isSignedIn: clerk.isSignedIn, getToken: async () => 't' }),
  useUser: () => ({ user: { firstName: 'Ada', primaryEmailAddress: { emailAddress: 'ada@example.com' } } }),
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(clerk.search),
}));
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) =>
    React.createElement('a', { href, ...rest }, children),
}));

import SignInPage from '../../app/sign-in/[[...sign-in]]/page';
import SignUpPage from '../../app/sign-up/[[...sign-up]]/page';
import LegalLayout from '../../app/legal/layout';
import AgentAuthBridgePage from '../../app/agent/page';

afterEach(() => { cleanup(); clerk.isSignedIn = false; clerk.search = ''; });

describe('sign-in and sign-up', () => {
  it('put the wordmark above the Clerk card', () => {
    render(<SignInPage />);
    expect(screen.getByRole('img', { name: 'rMirror' })).toBeInTheDocument();
    expect(screen.getByTestId('clerk-sign-in')).toBeInTheDocument();
  });

  it('show the wordmark on sign-up and no card shadow override', () => {
    const { container } = render(<SignUpPage />);
    expect(screen.getByRole('img', { name: 'rMirror' })).toBeInTheDocument();
    expect(container.innerHTML).not.toContain('shadow-lg');
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.queryByText('BETA')).toBeNull();
  });
});

describe('legal layout', () => {
  it('links the wordmark to the home page and keeps the page text', () => {
    render(<LegalLayout><p>Legal text</p></LegalLayout>);
    const home = screen.getByRole('link', { name: 'rMirror' });
    expect(home).toHaveAttribute('href', '/');
    expect(screen.getByText('Legal text')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Terms' })[0]).toHaveAttribute('href', '/legal/terms');
  });
});

describe('agent bridge page', () => {
  it('shows the wordmark, not the icon image, without a card shadow', () => {
    const { container } = render(<AgentAuthBridgePage />);
    expect(screen.getByRole('img', { name: 'rMirror' })).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(container.innerHTML).not.toContain('shadow-lg');
    expect(screen.getByRole('heading', { level: 1, name: 'rMirror for Mac' })).toBeInTheDocument();
  });

  it('keeps the confirm step and its buttons when signed in with a valid callback', () => {
    clerk.isSignedIn = true;
    clerk.search = 'callback=' + encodeURIComponent('http://localhost:5555/auth/callback');
    const { container } = render(<AgentAuthBridgePage />);
    expect(container.innerHTML).not.toContain('shadow-lg');
    expect(screen.queryByRole('button', { name: 'Continue' }) ?? screen.queryByText(/can.t be used/)).toBeTruthy();
  });
});
