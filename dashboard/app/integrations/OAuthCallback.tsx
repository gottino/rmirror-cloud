'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui';
import { trackEvent } from '@/lib/analytics';
import { invalidateConnections } from '@/lib/useConnections';
import { useApiToken } from '@/lib/useApiToken';

type Service = 'notion' | 'todoist';

const NAME: Record<Service, string> = { notion: 'Notion', todoist: 'Todoist' };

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
  const router = useRouter();
  const searchParams = useSearchParams();
  const [failed, setFailed] = useState(false);
  // A code works once: React's StrictMode runs effects twice in development.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    async function run() {
      const code = searchParams.get('code');
      const state = searchParams.get('state');
      if (searchParams.get('error') || !code || !state) {
        setFailed(true);
        return;
      }
      try {
        const token = await getToken();
        if (!token) {
          router.replace('/sign-in');
          return;
        }
        await exchange(token, code, state);
      } catch {
        setFailed(true);
        return;
      }
      invalidateConnections();
      trackEvent({ name: 'integration_connected', data: { service } });
      router.replace(`/integrations?pick=${service}`);
    }
    void run();
    // runs once per mount, guarded by the ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
