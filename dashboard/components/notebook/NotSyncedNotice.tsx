// Shown while some pages have not reached the cloud yet. Counts come from the
// API (page_counts), not from the pages loaded so far.
export function NotSyncedNotice({ totalPages, notSyncedCount }: { totalPages: number; notSyncedCount: number }) {
  if (totalPages === 0 || notSyncedCount === 0) return null;
  const synced = totalPages - notSyncedCount;
  return (
    <p className="mb-2 mt-4 max-w-[720px] text-sm text-muted-foreground" role="status">
      {notSyncedCount === 1 ? '1 page is' : `${notSyncedCount} pages are`} still on your reMarkable.
      {' '}{synced} of {totalPages} {totalPages === 1 ? 'page is' : 'pages are'} here.
    </p>
  );
}
