'use client';

import { Suspense, useEffect, useState } from 'react';
import { useApiToken } from '@/lib/useApiToken';
import { useRouter, useSearchParams } from 'next/navigation';
import { todoistOAuthCallback } from '@/lib/api';
import { trackEvent } from '@/lib/analytics';
import { Button } from '@/components/ui';

function TodoistCallbackContent() {
  const getToken = useApiToken();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    handleCallback();
  }, []);

  async function handleCallback() {
    try {
      const code = searchParams.get('code');
      const state = searchParams.get('state');

      if (!code || !state) {
        setError('Missing OAuth parameters');
        setStatus('error');
        return;
      }

      const token = await getToken();
      if (!token) {
        router.push('/sign-in');
        return;
      }

      await todoistOAuthCallback(token, code, state);
      trackEvent({ name: 'integration_connected', data: { service: 'todoist' } });
      setStatus('success');

      // Redirect to project setup page after 2 seconds
      setTimeout(() => {
        router.push('/integrations/todoist/setup');
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to complete OAuth');
      setStatus('error');
    }
  }

  return (
    <div className="flex items-center justify-center min-h-screen bg-muted">
      <div className="rounded-lg shadow-lg p-8 max-w-md w-full bg-card border border-border">
        {status === 'loading' && (
          <>
            <div className="flex justify-center mb-4">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-terracotta"></div>
            </div>
            <h2
              className="text-xl font-semibold text-center mb-2 text-foreground"
            >
              Connecting to Todoist...
            </h2>
            <p className="text-center text-muted-foreground">
              Please wait while we complete the authentication
            </p>
          </>
        )}

        {status === 'success' && (
          <>
            <div className="flex justify-center mb-4">
              <div className="rounded-full p-3 bg-sage-green-light">
                <svg
                  className="w-12 h-12 text-success"

                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              </div>
            </div>
            <h2
              className="text-xl font-semibold text-center mb-2 text-success"
            >
              Successfully Connected!
            </h2>
            <p className="text-center text-muted-foreground">
              Redirecting to project setup...
            </p>
          </>
        )}

        {status === 'error' && (
          <>
            <div className="flex justify-center mb-4">
              <div className="rounded-full p-3 bg-destructive-bg">
                <svg
                  className="w-12 h-12 text-destructive-text"

                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </div>
            </div>
            <h2
              className="text-xl font-semibold text-center mb-2 text-destructive-text"
            >
              Connection Failed
            </h2>
            <p className="text-center mb-4 text-muted-foreground">
              {error}
            </p>
            <Button
              onClick={() => router.push('/integrations')}
              variant="primary"
              className="w-full"
            >
              Back to Integrations
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export default function TodoistCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-screen bg-muted">
          <div className="rounded-lg shadow-lg p-8 max-w-md w-full bg-card border border-border">
            <div className="flex justify-center mb-4">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-terracotta"></div>
            </div>
            <h2
              className="text-xl font-semibold text-center mb-2 text-foreground"
            >
              Loading...
            </h2>
          </div>
        </div>
      }
    >
      <TodoistCallbackContent />
    </Suspense>
  );
}
