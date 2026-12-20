'use client';

import { createContext, useContext, useEffect, useState, useCallback, useRef, type ReactNode } from 'react';
import { useAuth } from '@clerk/nextjs';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { getQuotaStatus, type QuotaStatus } from '@/lib/api';
import { QUOTA_POLL_INTERVAL_MS } from '@/lib/constants';
import { formatQuotaDate } from '@/lib/plan';

interface QuotaContextValue {
  quota: QuotaStatus | null;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}

const QuotaContext = createContext<QuotaContextValue>({
  quota: null,
  loading: true,
  error: null,
  refetch: async () => {},
});

export function useQuota() {
  return useContext(QuotaContext);
}

/** The quota's next reset date for running text ("14 Jan"), or null while unknown. */
export function useResetDate(now?: Date): string | null {
  const { quota } = useQuota();
  return formatQuotaDate(quota?.reset_at, { now });
}

interface QuotaProviderProps {
  children: ReactNode;
}

export function QuotaProvider({ children }: QuotaProviderProps) {
  const { isLoaded, isSignedIn } = useAuth();
  const getToken = useApiToken();
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval>>();

  const isDevelopmentMode = isDevAuthMode();
  // Until Clerk has loaded nobody is known to be signed in or out: keep loading
  const authReady = isDevelopmentMode || isLoaded;
  const effectiveIsSignedIn = isDevelopmentMode || (isLoaded && isSignedIn === true);

  const fetchQuota = useCallback(async () => {
    if (!effectiveIsSignedIn) {
      setLoading(false);
      return;
    }

    try {
      setError(null);
      const token = await getToken();

      if (!token) {
        setLoading(false);
        return;
      }

      const data = await getQuotaStatus(token);
      setQuota(data);
    } catch (err) {
      console.error('Error fetching quota:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch quota');
    } finally {
      setLoading(false);
    }
  }, [effectiveIsSignedIn, getToken]);

  // Poll only while someone is signed in and the tab is visible. A hidden tab
  // stops polling and fetches once when it becomes visible again.
  // `loading` stays true until the first answer (or error), so no one reads
  // "no quota" as "the free plan" before the quota is known
  useEffect(() => {
    if (!authReady) return;
    if (!effectiveIsSignedIn) {
      setLoading(false);
      return;
    }

    const stop = () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      intervalRef.current = undefined;
    };
    const start = () => {
      stop();
      fetchQuota();
      intervalRef.current = setInterval(fetchQuota, QUOTA_POLL_INTERVAL_MS);
    };
    const handleVisibility = () => {
      if (document.hidden) stop();
      else start();
    };

    if (!document.hidden) start();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      stop();
    };
  }, [authReady, effectiveIsSignedIn, fetchQuota]);

  return (
    <QuotaContext.Provider value={{ quota, loading, error, refetch: fetchQuota }}>
      {children}
    </QuotaContext.Provider>
  );
}
