'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui';
import { trackEvent } from '@/lib/analytics';
import { invalidateConnections } from '@/lib/useConnections';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { useAuth } from '@clerk/nextjs';

type Service = 'notion' | 'todoist';

const NAME: Record<Service, string> = { notion: 'Notion', todoist: 'Todoist' };

// Codes whose exchange has started in this page life (keyed by the code, which is never logged or rendered).
const exchanges = new Map<string, Promise<boolean>>();

/**
 * The page the provider sends the user back to. It exchanges the code once, then replaces
 * this history entry with Connections, where the picker for the new connection is open.
 * Query values are only passed to the backend: never rendered, linked or logged, and a
 * failure shows one fixed line instead of the server's text.
 */
export function OAuthCallback({
  service,
  exchange,
}: {
  service: Service;
  exchange: (token: string, code: string, state: string) => Promise<unknown>;
}) {
  const getToken = useApiToken();
  const { isLoaded, isSignedIn } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [failed, setFailed] = useState(false);
  // A code works once: React's StrictMode runs effects twice in development.
  const started = useRef(false);

  // Development mode bypass, as on the other pages
  const ready = isDevAuthMode() || isLoaded;
  const signedIn = isDevAuthMode() || isSignedIn;

  useEffect(() => {
    if (started.current) return;
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    if (searchParams.get('error') || !code || !state) {
      setFailed(true);
      return;
    }
    // Clerk has not loaded yet: its token would be null and the code would be lost.
    if (!ready) return;
    if (!signedIn) {
      router.replace('/sign-in');
      return;
    }
    started.current = true;

    // The same code is never exchanged twice in one page life, even across a remount.
    let exchanged = exchanges.get(code);
    if (!exchanged) {
      exchanged = (async () => {
        try {
          const token = await getToken();
          if (!token) return false;
          await exchange(token, code, state);
        } catch {
          return false;
        }
        invalidateConnections();
        trackEvent({ name: 'integration_connected', data: { service } });
        return true;
      })();
      exchanges.set(code, exchanged);
    }
    void exchanged.then((ok) => {
      if (ok) router.replace(`/integrations?pick=${service}`);
      else setFailed(true);
    });
    // the search params and callbacks are read once; the ref and the map guard repeats
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, signedIn]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="max-w-md text-center">
        {failed ? (
          <>
            <h1 className="mb-2 font-display text-[28px] font-bold leading-tight tracking-[-0.03em] text-foreground">
              Couldn’t connect to {NAME[service]}.
            </h1>
            <p className="mb-6 text-body-sm text-muted-foreground">Nothing was changed. You can try again from Connections.</p>
            <Button variant="primary" onClick={() => router.push('/integrations')}>
              Back to Connections
            </Button>
          </>
        ) : (
          <div role="status" className="flex items-center justify-center gap-3 text-foreground">
            <Loader2 aria-hidden="true" className="h-5 w-5 motion-safe:animate-spin" />
            <span className="font-display text-xl font-bold tracking-[-0.02em]">Connecting to {NAME[service]}…</span>
          </div>
        )}
      </div>
    </main>
  );
}
