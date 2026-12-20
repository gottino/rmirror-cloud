import { StrictMode } from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  getToken: vi.fn(),
  notionCallback: vi.fn(),
  todoistCallback: vi.fn(),
  invalidate: vi.fn(),
  track: vi.fn(),
  redirect: vi.fn(),
  auth: { isLoaded: true, isSignedIn: true },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  useSearchParams: () => h.params,
  redirect: (url: string) => h.redirect(url),
}));
vi.mock('@clerk/nextjs', () => ({ useAuth: () => h.auth }));
vi.mock('@/lib/useApiToken', () => ({ isDevAuthMode: () => false, useApiToken: () => h.getToken }));
vi.mock('@/lib/api', () => ({
  notionOAuthCallback: (...a: unknown[]) => h.notionCallback(...a),
  todoistOAuthCallback: (...a: unknown[]) => h.todoistCallback(...a),
}));
vi.mock('@/lib/useConnections', () => ({ invalidateConnections: () => h.invalidate() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: (e: unknown) => h.track(e) }));

import NotionCallbackPage from '@/app/integrations/notion/callback/page';
import TodoistCallbackPage from '@/app/integrations/todoist/callback/page';
import NotionSetupPage from '@/app/integrations/notion/setup/page';
import { setupRedirect } from '@/lib/setupRedirect';
import TodoistSetupPage from '@/app/integrations/todoist/setup/page';

let n = 0;
beforeEach(() => {
  vi.clearAllMocks();
  h.auth = { isLoaded: true, isSignedIn: true };
  h.params = new URLSearchParams(`code=abc${++n}&state=xyz`);
  h.getToken.mockResolvedValue('tok');
  h.notionCallback.mockResolvedValue({});
  h.todoistCallback.mockResolvedValue({});
});

describe('setup redirects', () => {
  it.each([
    [{ type: 'todos' }, '/integrations?pick=notion-todos'],
    [{ type: 'notebooks' }, '/integrations?pick=notion'],
    [{}, '/integrations?pick=notion'],
    [{ type: ['todos', 'notebooks'] }, '/integrations?pick=notion-todos'],
    [{ type: '<script>' }, '/integrations?pick=notion'],
  ])('notion setup redirects %j', (params, url) => expect(setupRedirect(params)).toBe(url));

  it('the pages call redirect with that url', async () => {
    await NotionSetupPage({ searchParams: Promise.resolve({ type: 'todos' }) });
    expect(h.redirect).toHaveBeenCalledWith('/integrations?pick=notion-todos');
    await TodoistSetupPage();
    expect(h.redirect).toHaveBeenCalledWith('/integrations?pick=todoist');
  });
});

describe('OAuth callbacks', () => {
  it('the Notion callback returns to the database picker', async () => {
    render(<NotionCallbackPage />);
    expect(screen.getByText('Connecting to Notion…')).toBeInTheDocument();
    await waitFor(() => expect(h.router.replace).toHaveBeenCalledWith('/integrations?pick=notion'));
    expect(h.notionCallback).toHaveBeenCalledWith('tok', expect.stringMatching(/^abc\d+$/), 'xyz');
    expect(h.invalidate).toHaveBeenCalled();
    expect(h.track).toHaveBeenCalledWith({ name: 'integration_connected', data: { service: 'notion' } });
    expect(h.router.push).not.toHaveBeenCalled();
  });

  it('the Todoist callback returns to the project picker', async () => {
    render(<TodoistCallbackPage />);
    expect(screen.getByText('Connecting to Todoist…')).toBeInTheDocument();
    await waitFor(() => expect(h.router.replace).toHaveBeenCalledWith('/integrations?pick=todoist'));
    expect(h.todoistCallback).toHaveBeenCalledWith('tok', expect.stringMatching(/^abc\d+$/), 'xyz');
    expect(h.track).toHaveBeenCalledWith({ name: 'integration_connected', data: { service: 'todoist' } });
  });

  it('exchanges the code once under StrictMode', async () => {
    render(
      <StrictMode>
        <NotionCallbackPage />
      </StrictMode>,
    );
    await waitFor(() => expect(h.router.replace).toHaveBeenCalled());
    expect(h.notionCallback).toHaveBeenCalledTimes(1);
    expect(h.router.replace).toHaveBeenCalledTimes(1);
  });

  it('a failed callback offers the way back, without the server text', async () => {
    h.notionCallback.mockRejectedValue(new Error('invalid_grant: secret detail'));
    render(<NotionCallbackPage />);
    expect(await screen.findByText('Couldn’t connect to Notion.')).toBeInTheDocument();
    expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Connections' }));
    expect(h.router.push).toHaveBeenCalledWith('/integrations');
    expect(h.invalidate).not.toHaveBeenCalled();
  });

  it.each([
    ['missing code', 'state=xyz'],
    ['missing state', 'code=abc'],
    ['an error parameter', 'error=access_denied&state=xyz&code=abc'],
  ])('%s fails without calling the backend', async (_n, qs) => {
    h.params = new URLSearchParams(qs);
    render(<TodoistCallbackPage />);
    expect(await screen.findByText('Couldn’t connect to Todoist.')).toBeInTheDocument();
    expect(h.todoistCallback).not.toHaveBeenCalled();
  });

  it('never renders or logs query values', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.params = new URLSearchParams('error=<img src=x>&state=STATE123&code=CODE123');
    const { container } = render(<NotionCallbackPage />);
    await screen.findByText('Couldn’t connect to Notion.');
    expect(container.innerHTML).not.toMatch(/CODE123|STATE123|img src/);
    expect(JSON.stringify([...log.mock.calls, ...warn.mock.calls])).not.toMatch(/CODE123|STATE123/);
    log.mockRestore();
    warn.mockRestore();
  });

  it('fails without calling the backend when no token can be had', async () => {
    h.getToken.mockResolvedValue(null);
    render(<NotionCallbackPage />);
    expect(await screen.findByText('Couldn’t connect to Notion.')).toBeInTheDocument();
    expect(h.notionCallback).not.toHaveBeenCalled();
  });

  it('waits for Clerk to load, then exchanges exactly once', async () => {
    h.auth = { isLoaded: false, isSignedIn: false };
    const { rerender } = render(<NotionCallbackPage />);
    await act(async () => { await Promise.resolve(); });
    expect(h.notionCallback).not.toHaveBeenCalled();
    expect(h.router.replace).not.toHaveBeenCalled();
    h.auth = { isLoaded: true, isSignedIn: true };
    rerender(<NotionCallbackPage />);
    await waitFor(() => expect(h.router.replace).toHaveBeenCalledWith('/integrations?pick=notion'));
    rerender(<NotionCallbackPage />);
    expect(h.notionCallback).toHaveBeenCalledTimes(1);
  });

  it('sends a visitor who is signed out after Clerk loaded to sign in', async () => {
    h.auth = { isLoaded: true, isSignedIn: false };
    render(<NotionCallbackPage />);
    await waitFor(() => expect(h.router.replace).toHaveBeenCalledWith('/sign-in'));
    expect(h.notionCallback).not.toHaveBeenCalled();
  });

  it('does not exchange the same code again after a remount', async () => {
    h.params = new URLSearchParams('code=samecode&state=xyz');
    const first = render(<NotionCallbackPage />);
    await waitFor(() => expect(h.router.replace).toHaveBeenCalledTimes(1));
    first.unmount();
    render(<NotionCallbackPage />);
    await waitFor(() => expect(h.router.replace).toHaveBeenCalledTimes(2));
    expect(h.notionCallback).toHaveBeenCalledTimes(1);
  });
});
