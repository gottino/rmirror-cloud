'use client';

import { useAuth } from '@clerk/nextjs';
import { Suspense, useEffect, useState, useRef, useCallback } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Loader2, X } from 'lucide-react';
import { getNotebook, getNotebookPages, getNotebooksTree, getIntegrations, getPagePdf, exportNotebook, QuotaExceededError, searchNotebooks, type NotebookWithPages, type QuotaStatus, type SearchResponse } from '@/lib/api';
import { useNotebookPages, useLoadMoreSentinel, type FetchPagesWindow } from '@/lib/useNotebookPages';
import { folderChainOf } from '@/lib/folders';
import { targetPageNumber } from '@/lib/pageMeta';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { AppShell } from '@/components/shell/AppShell';
import { QuotaExceededModal } from '@/components/QuotaExceededModal';
import { DeleteNotebookModal } from '@/components/DeleteNotebookModal';
import { NotebookHeader } from '@/components/notebook/NotebookHeader';
import { NotSyncedNotice } from '@/components/notebook/NotSyncedNotice';
import { NotebookPageEntry } from '@/components/notebook/NotebookPageEntry';
import { Skeleton } from '@/components/Skeleton';
import { Snippet } from '@/components/search/SearchHit';
import { Button, LoadError, Modal } from '@/components/ui';

function NotebookPageContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isSignedIn, isLoaded } = useAuth();
  const getToken = useApiToken();
  const [notebook, setNotebook] = useState<NotebookWithPages | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Incremented by "Try again" after the notebook failed to load
  const [attempt, setAttempt] = useState(0);
  const [folders, setFolders] = useState<{ uuid: string; name: string }[]>([]);
  const [exporting, setExporting] = useState(false);
  const [quotaModalOpen, setQuotaModalOpen] = useState(false);
  const [quotaModalData, setQuotaModalData] = useState<QuotaStatus | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [hasNotion, setHasNotion] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Target page from URL query param (for search result navigation)
  const targetPage = searchParams.get('page');
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);

  // In-notebook search state
  const [notebookSearchQuery, setNotebookSearchQuery] = useState('');
  const [notebookSearchResults, setNotebookSearchResults] = useState<SearchResponse | null>(null);
  const [notebookSearchLoading, setNotebookSearchLoading] = useState(false);
  const [isNotebookSearchMode, setIsNotebookSearchMode] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchDebounceTimer = useRef<NodeJS.Timeout>();

  // Development mode: use JWT token from localStorage. Otherwise wait for Clerk: before it has
  // loaded isSignedIn is undefined. The middleware protects the route, so there is no redirect here.
  const isDevelopmentMode = isDevAuthMode();
  const effectiveIsSignedIn = isDevelopmentMode || (isLoaded && isSignedIn);

  // Always fetch a fresh token at the point of use (Clerk tokens are short-lived)
  const getFreshToken = useCallback(async (): Promise<string> => {
    const token = await getToken();
    if (!token) {
      throw new Error('Failed to get authentication token');
    }
    return token;
  }, [getToken]);

  useEffect(() => {
    // Not signed in yet (or Clerk still loading): stay on the loading fallback
    if (!effectiveIsSignedIn) return;

    let cancelled = false;
    const fetchNotebook = async () => {
      try {
        // In dev mode, get JWT token from env var or localStorage
        const token = await getFreshToken();

        const id = Number(params.id);
        if (isNaN(id)) {
          throw new Error('Invalid notebook ID');
        }

        // Metadata and page counts only; pages are loaded in windows below
        const data = await getNotebook(id, token, { includePages: false });
        setNotebook(data);

        // Folder names and Notion status are not needed for first paint: fetch them in the background
        void (async () => {
          try {
            const { tree } = await getNotebooksTree(token);
            if (!cancelled) setFolders(folderChainOf(tree, data.id));
          } catch {
            // No folder crumbs; the notebook itself still shows
          }
          try {
            const integrations = await getIntegrations(token);
            if (!cancelled) setHasNotion(integrations.some(i => i.target_name === 'notion' && i.is_enabled));
          } catch {
            // Non-critical: just leave hasNotion as false
          }
        })();
      } catch (err) {
        if (err instanceof QuotaExceededError) {
          setQuotaModalData(err.quota);
          setQuotaModalOpen(true);
        }
        console.error('Error fetching notebook:', err);
        setError(err instanceof Error ? err.message : 'Failed to fetch notebook');
      } finally {
        setLoading(false);
      }
    };

    fetchNotebook();
    return () => { cancelled = true; };
  }, [params.id, effectiveIsSignedIn, getFreshToken, attempt]);

  // Pages are loaded incrementally, newest (highest page number) first
  const notebookId = notebook?.id ?? null;
  const fetchPagesWindow = useCallback<FetchPagesWindow>(async (offset, limit) => {
    const token = await getFreshToken();
    return getNotebookPages(Number(params.id), token, { offset, limit, order: 'desc' });
  }, [getFreshToken, params.id]);
  const {
    pages: loadedPages,
    total: loadedTotal,
    hasMore: hasMorePages,
    loading: pagesLoading,
    error: pagesError,
    loadMore: loadMorePages,
    loadUntil: loadPagesUntil,
  } = useNotebookPages(notebookId, fetchPagesWindow);
  const loadMoreOnScroll = useCallback(() => {
    if (!pagesError) void loadMorePages();
  }, [loadMorePages, pagesError]);
  const sentinelRef = useLoadMoreSentinel(loadMoreOnScroll, {
    enabled: hasMorePages && !pagesLoading,
    root: scrollRoot,
    watchKey: loadedPages.length,
  });

  const loadPdf = useCallback(
    async (pageId: number) => getPagePdf(await getFreshToken(), pageId),
    [getFreshToken]
  );

  // Scroll to a specific page
  const scrollToPage = useCallback((pageNumber: number) => {
    const pageEl = document.getElementById(`page-${pageNumber}`);
    if (pageEl) {
      pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      pageEl.classList.add('highlight-pulse');
      setTimeout(() => pageEl.classList.remove('highlight-pulse'), 2000);
    }
  }, []);

  // Load windows until the page is loaded, then scroll to it
  const goToPage = useCallback(async (pageNumber: number) => {
    const found = await loadPagesUntil((p) => p.page_number === pageNumber);
    // Small delay to ensure DOM is rendered
    if (found) setTimeout(() => scrollToPage(pageNumber), 100);
  }, [loadPagesUntil, scrollToPage]);

  // Scroll to target page when navigating from search results (?page=N), clamped to the notebook
  const knownTotal = notebook?.page_counts?.total_pages ?? null;
  useEffect(() => {
    if (notebookId === null) return;
    const pageNum = targetPageNumber(targetPage, knownTotal);
    if (pageNum !== null) void goToPage(pageNum);
  }, [notebookId, targetPage, knownTotal, goToPage]);

  // Handle export
  const handleExport = async (format: 'markdown' | 'pdf') => {
    if (!notebook) return;

    setExporting(true);

    try {
      const token = await getFreshToken();
      const { blob, filename: suggested } = await exportNotebook(token, notebook.id, format);
      const filename = suggested
        || `${notebook.visible_name || 'notebook'}.${format === 'markdown' ? 'md' : 'pdf'}`;

      // Download the file
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      // Quota exhausted: show the upgrade modal instead of an error
      if (err instanceof QuotaExceededError) {
        setQuotaModalData(err.quota);
        setQuotaModalOpen(true);
        return;
      }
      console.error('Export error:', err);
      setExportError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  // Handle in-notebook search
  const handleNotebookSearch = useCallback(async (query: string) => {
    // Clear previous timer
    if (searchDebounceTimer.current) clearTimeout(searchDebounceTimer.current);

    if (query.length < 2) {
      setIsNotebookSearchMode(false);
      setNotebookSearchResults(null);
      return;
    }

    // Debounce API call by 300ms
    searchDebounceTimer.current = setTimeout(async () => {
      setNotebookSearchLoading(true);
      setIsNotebookSearchMode(true);

      try {
        const token = await getToken();

        if (!token || !notebook) return;

        const results = await searchNotebooks(token, query, {
          notebookId: notebook.id,
          limit: 50,
        });
        setNotebookSearchResults(results);
      } catch (err) {
        console.error('Notebook search error:', err);
        setNotebookSearchResults(null);
      } finally {
        setNotebookSearchLoading(false);
      }
    }, 300);
  }, [getToken, notebook]);

  const clearNotebookSearch = () => {
    setNotebookSearchQuery('');
    setIsNotebookSearchMode(false);
    setNotebookSearchResults(null);
  };

  const closeNotebookSearch = () => {
    clearNotebookSearch();
    setSearchOpen(false);
  };

  if (loading) return <NotebookSkeleton />;

  if (error || !notebook) {
    return (
      <AppShell>
        <h1 className="sr-only">Notebook</h1>
        <LoadError
          message="Couldn’t load this notebook."
          onRetry={() => {
            setError(null);
            setLoading(true);
            setAttempt((n) => n + 1);
          }}
        />
        <Link href="/dashboard" className="mt-4 inline-block text-sm underline underline-offset-4 hover:text-muted-foreground">
          Back to notebooks
        </Link>
      </AppShell>
    );
  }

  // Counts come from the API, not from the pages loaded so far
  const totalPages = notebook.page_counts?.total_pages ?? loadedTotal ?? 0;
  const notSyncedCount = notebook.page_counts?.not_synced_pages ?? 0;
  const name = notebook.visible_name || notebook.title || 'Untitled';

  return (
    <AppShell mainRef={setScrollRoot}>
        <div className="max-w-[720px]">
          <NotebookHeader
            name={name}
            folders={folders}
            totalPages={totalPages}
            lastSyncedAt={notebook.last_synced_at}
            createdAt={notebook.created_at}
            destinations={notebook.destinations ?? []}
            exporting={exporting}
            searchOpen={searchOpen}
            onExport={handleExport}
            onSearch={() => (searchOpen ? closeNotebookSearch() : setSearchOpen(true))}
          />

          {searchOpen && (
            <div className="relative mt-4">
              <input
                type="search"
                autoFocus
                aria-label="Search in this notebook"
                onKeyDown={(e) => { if (e.key === 'Escape') closeNotebookSearch(); }}
                placeholder="Search in this notebook"
                value={notebookSearchQuery}
                onChange={(e) => {
                  setNotebookSearchQuery(e.target.value);
                  handleNotebookSearch(e.target.value);
                }}
                className="w-full rounded-control border border-input bg-card py-2 pl-3 pr-16 text-sm text-foreground"
              />
              {notebookSearchLoading && (
                <Loader2 aria-hidden="true" className="absolute right-9 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
              )}
              <button
                type="button"
                aria-label="Close search"
                onClick={closeNotebookSearch}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            </div>
          )}

          <NotSyncedNotice totalPages={totalPages} notSyncedCount={notSyncedCount} />

          {isNotebookSearchMode && notebookSearchResults ? (
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  {notebookSearchResults.total_results > 0 ? (
                    <>{notebookSearchResults.results[0]?.matched_pages.length || 0} matches in this notebook</>
                  ) : (
                    <>No matches for “{notebookSearchQuery}”</>
                  )}
                </p>
                <button type="button" onClick={closeNotebookSearch} className="text-sm underline underline-offset-4">
                  Show all pages
                </button>
              </div>
              <div className="border-t border-border">
                {notebookSearchResults.results[0]?.matched_pages.map((matchedPage) => (
                  <button
                    type="button"
                    key={matchedPage.page_id}
                    onClick={() => {
                      closeNotebookSearch();
                      void goToPage(matchedPage.page_number);
                    }}
                    className="block w-full border-b border-border py-3 text-left hover:bg-muted"
                  >
                    <span className="block font-display text-base font-bold text-foreground">Page {matchedPage.page_number}</span>
                    <span className="block text-sm text-muted-foreground"><Snippet snippet={matchedPage.snippet} /></span>
                  </button>
                ))}
              </div>
            </div>
          ) : loadedPages.length === 0 && (pagesLoading || hasMorePages) && !pagesError ? (
            <div aria-busy="true">
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="border-b border-border py-7">
                  <Skeleton className="mb-3 h-5 w-20" />
                  <Skeleton className="mb-2 h-3.5 w-full" />
                  <Skeleton className="h-3.5 w-[85%]" />
                </div>
              ))}
            </div>
          ) : loadedPages.length === 0 && !pagesError ? (
            <div className="py-12">
              <h2 className="mb-1 font-display text-xl font-bold text-foreground">No pages yet</h2>
              <p className="text-muted-foreground">This notebook doesn’t have any pages yet.</p>
            </div>
          ) : (
            <div>
              {/* Pages load in windows; more load near the end of the list */}
              {loadedPages.map((page) => (
                <NotebookPageEntry key={page.id} page={page} loadPdf={loadPdf} />
              ))}

              {hasMorePages && (
                <div ref={sentinelRef} className="flex flex-col items-center gap-2 py-4">
                  {pagesError && !pagesLoading ? (
                    <LoadError message="Couldn’t load more pages." onRetry={() => void loadMorePages()} />
                  ) : (
                    <Button onClick={() => void loadMorePages()} disabled={pagesLoading}>
                      {pagesLoading && <Loader2 aria-hidden="true" className="animate-spin" />}
                      {pagesLoading ? 'Loading pages' : 'Load more pages'}
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground" aria-live="polite">
                    Showing {loadedPages.length} of {totalPages} pages
                  </p>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setDeleteModalOpen(true)}
            className="mt-11 block text-[14.5px] text-status-wait underline underline-offset-4"
          >
            Delete this notebook
          </button>
        </div>

      <QuotaExceededModal
        isOpen={quotaModalOpen}
        onClose={() => setQuotaModalOpen(false)}
        quota={quotaModalData}
      />

      {/* Export Error Modal */}
      <Modal
        open={!!exportError}
        onClose={() => setExportError(null)}
        className="text-center"
        title="Export failed"
        actions={
          <Button variant="primary" className="w-full" onClick={() => setExportError(null)}>
            Close
          </Button>
        }
      >
        {exportError}
      </Modal>

      {/* Delete Notebook Modal */}
      <DeleteNotebookModal
        isOpen={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        notebook={{
          id: notebook.id,
          visible_name: name,
          page_count: totalPages,
        }}
        hasNotion={hasNotion}
        getToken={getToken}
        onDeleted={() => router.replace('/dashboard')}
      />
    </AppShell>
  );
}

// Placeholder for the notebook page, inside the shell so the sidebar does not pop in
function NotebookSkeleton() {
  return (
    <AppShell busy>
        <div className="max-w-[720px]">
          <p role="status" className="sr-only">Loading notebook</p>
          <Skeleton className="mb-6 h-4 w-[180px]" />
          <Skeleton className="mb-4 h-10 w-[300px]" />
          <Skeleton className="mb-8 h-3.5 w-[200px]" />
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="border-b border-border py-7">
              <Skeleton className="mb-3 h-5 w-20" />
              <Skeleton className="mb-2 h-3.5 w-full" />
              <Skeleton className="mb-2 h-3.5 w-[90%]" />
              <Skeleton className="h-3.5 w-[70%]" />
            </div>
          ))}
        </div>
    </AppShell>
  );
}

// Wrap in Suspense for useSearchParams
export default function NotebookPage() {
  return (
    <Suspense fallback={<NotebookSkeleton />}>
      <NotebookPageContent />
    </Suspense>
  );
}
