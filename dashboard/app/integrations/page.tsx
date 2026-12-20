'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/shell/AppShell';
import { ConnectionsView } from '@/components/connections/ConnectionsView';
import { Skeleton } from '@/components/Skeleton';
import { panelForPick, type Panel } from '@/lib/connections';
import { useConnections } from '@/lib/useConnections';

function ConnectionsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { states } = useConnections();
  const pick = searchParams.get('pick');
  const [initialPanel, setInitialPanel] = useState<Panel | null>(null);

  // ?pick= (from the setup redirects and the OAuth callbacks) opens a picker once the states
  // are known; the parameter is then dropped so a reload or Back does not open it again.
  useEffect(() => {
    if (!pick || !states) return;
    setInitialPanel(panelForPick(pick, states));
    router.replace('/integrations');
    // only the first time the states exist for this ?pick=
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, states !== null]);

  return (
    <AppShell>
      <ConnectionsView initialPanel={initialPanel} />
    </AppShell>
  );
}

function ConnectionsLoading() {
  return (
    <AppShell busy>
      <div className="max-w-[860px]">
        <Skeleton className="mb-3 h-11 w-2/3 max-w-md" />
        <Skeleton className="mb-10 h-5 w-1/2 max-w-sm" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="mb-6 h-24 w-full" />
        ))}
      </div>
    </AppShell>
  );
}

export default function IntegrationsPage() {
  return (
    <Suspense fallback={<ConnectionsLoading />}>
      <ConnectionsContent />
    </Suspense>
  );
}
