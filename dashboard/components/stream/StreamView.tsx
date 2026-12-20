'use client';

import { useCallback, useMemo } from 'react';
import { getPagePdf, getRecentPages } from '@/lib/api';
import { useApiToken } from '@/lib/useApiToken';
import { useRecentPages } from '@/lib/useRecentPages';
import { useLoadMoreSentinel } from '@/lib/useNotebookPages';
import { groupStream, lead, startOfLocalDay } from '@/lib/stream';
import { Skeleton } from '@/components/Skeleton';
import { StreamEntry } from '@/components/stream/StreamEntry';
import { FirstSyncRows } from '@/components/stream/FirstSyncRows';
import { LoadError } from '@/components/ui';

export function StreamView({ folder, folderName }: { folder: string | null; folderName: string | null }) {
  const getToken = useApiToken();

  const fetchWindow = useCallback(
    async (cursor: string | null) => {
      const token = await getToken();
      if (!token) throw new Error('Failed to get authentication token');
      return getRecentPages(token, { cursor, folder, todayStart: startOfLocalDay(new Date()) });
    },
    [getToken, folder]
  );
  const loadPdf = useCallback(
    async (pageId: number) => {
      const token = await getToken();
      if (!token) throw new Error('Failed to get authentication token');
      return getPagePdf(token, pageId);
    },
    [getToken]
  );

  const { items, firstSync, todayCount, hasMore, loading, error, loaded, loadMore } = useRecentPages(folder ?? 'all', fetchWindow);

  // An error leaves hasMore true; auto-loading again would retry in a loop, so only the button retries.
  const loadMoreOnScroll = useCallback(() => {
    if (!error) void loadMore();
  }, [loadMore, error]);
  const sentinelRef = useLoadMoreSentinel(loadMoreOnScroll, {
    enabled: hasMore && !loading && !error && loaded,
    watchKey: items.length,
  });

  const days = useMemo(() => groupStream(items), [items]);
  const head = lead({
    todayCount: todayCount ?? 0,
    latest: items[0] ?? null,
    folderName,
  });

  const retry = error && (
    <div className="mt-8">
      <p role="alert" className="text-sm text-status-wait">Earlier pages couldn’t be loaded.</p>
      <button type="button" onClick={() => void loadMore()} className="mt-2 text-sm underline underline-offset-4 hover:text-muted-foreground">
        Show earlier pages
      </button>
    </div>
  );

  if (!loaded) {
    if (error) return (
      <div className="max-w-[860px]">
        <h1 className="sr-only">Recent pages</h1>
        <LoadError message="Couldn’t load your pages." onRetry={() => void loadMore()} />
      </div>
    );
    return (
      <div role="status" aria-label="Loading pages" aria-busy="true" className="max-w-[860px]">
        <h1 className="sr-only">Recent pages</h1>
        <Skeleton className="mb-3 h-11 w-2/3 max-w-md" />
        <Skeleton className="mb-10 h-5 w-1/2 max-w-sm" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="mb-6 h-24 w-full" />
        ))}
      </div>
    );
  }

  return (
    <div className="max-w-[860px]">
      <div>
        <h1 className="mb-2 font-display text-[32px] font-bold leading-none tracking-[-0.035em] text-foreground sm:text-[44px]">
          {head.headline}
        </h1>
        {head.line && <p className="mb-2 text-[16.5px] text-muted-foreground sm:text-lg">{head.line}</p>}
      </div>

      {days.map((day) => (
        <div key={day.key}>
          <h2 className="mb-3 mt-[30px] font-display text-[15px] font-medium leading-none text-muted-foreground sm:mt-10">{day.label}</h2>
          {day.runs.map((run) => (
            <StreamEntry key={run.pages[0].id} run={run} loadPdf={loadPdf} />
          ))}
        </div>
      ))}

      {!hasMore && firstSync && <FirstSyncRows firstSync={firstSync} />}
      {hasMore && !error && <div ref={sentinelRef} aria-hidden="true" className="h-px" />}
      {hasMore && loading && !error && (
        <p role="status" className="mt-6 text-sm text-muted-foreground">Loading earlier pages</p>
      )}
      {retry}
    </div>
  );
}
