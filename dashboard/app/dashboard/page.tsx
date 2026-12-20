'use client';

import { useAuth } from '@clerk/nextjs';
import { Suspense, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { findNodeByUuid, folderFilter, getAllNotebooks, getCurrentFolderNodes, pathForFolder, shouldDropFolderParam } from '@/lib/folders';
import SetupWizard from './components/SetupWizard';
import { getNotebooksTree, searchNotebooks, getOnboardingProgress, dismissOnboarding, getLegalStatus, acceptTerms, type NotebookTree as NotebookTreeData, NotebookTreeNode, type SearchResponse, type OnboardingProgress, type LegalStatus } from '@/lib/api';
import { useApiQuery } from '@/lib/useApiQuery';
import { useQuota } from '@/lib/quota-context';
import { QuotaWarning } from '@/components/QuotaWarning';
import { QuotaDisplay } from '@/components/QuotaDisplay';
import { QuotaExceededModal } from '@/components/QuotaExceededModal';
import { SearchResults } from '@/components/SearchResults';
import { OnboardingChecklist, getDefaultOnboardingSteps } from '@/components/OnboardingChecklist';
import { TermsAcceptanceModal } from '@/components/TermsAcceptanceModal';
import { DeleteNotebookModal } from '@/components/DeleteNotebookModal';
import { trackEvent } from '@/lib/analytics';
import { shouldShowSetupWizard } from '@/lib/setupWizard';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { Skeleton } from '@/components/Skeleton';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { groupByDate, homeContent, parseView, type LibraryView } from '@/lib/library';
import { LibraryTabs } from '@/components/library/LibraryTabs';
import { StreamView } from '@/components/stream/StreamView';
import { NotebookCards } from '@/components/library/NotebookCards';
import { NotebookList } from '@/components/library/NotebookList';

const SEARCH_PAGE_SIZE = 20;

function DashboardContent() {
  const { isSignedIn } = useAuth();
  const getToken = useApiToken();
  const router = useRouter();
  const searchParams = useSearchParams();
  // "Set up the Mac app" in the sidebar opens the wizard even when notebooks exist
  const setupRequested = searchParams.get('setup') === '1';
  const [searchQuery, setSearchQuery] = useState('');
  // The library view lives in the URL (?view=cards|list); no value is the Stream
  const view: LibraryView = parseView(searchParams.get('view'));
  const [showQuotaModal, setShowQuotaModal] = useState(false);

  // Delete notebook modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; visible_name: string; page_count: number } | null>(null);

  // Search state
  const [searchResults, setSearchResults] = useState<SearchResponse | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [isSearchMode, setIsSearchMode] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [dateRange, setDateRange] = useState<'any' | 'week' | 'month' | 'year'>('any');
  const debounceTimer = useRef<NodeJS.Timeout>();
  const initializedFromUrl = useRef(false);
  // Incremented per new search so a late "load more" for an old query is dropped
  const searchGeneration = useRef(0);
  // Parameters of the search currently shown, reused by "load more"
  const lastSearchParams = useRef<{ query: string; parentUuid?: string; dateFrom?: string } | null>(null);

  // Helper to convert date range to ISO date string
  const getDateFromRange = useCallback((range: 'any' | 'week' | 'month' | 'year'): string | undefined => {
    if (range === 'any') return undefined;
    const now = new Date();
    switch (range) {
      case 'week':
        return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
      case 'month':
        return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
      case 'year':
        return new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString();
      default:
        return undefined;
    }
  }, []);

  // Development mode bypass
  const isDevelopmentMode = isDevAuthMode();
  const effectiveIsSignedIn = isDevelopmentMode || isSignedIn;

  // Read-only data for the page. Each request gets a fresh token; a failed
  // token lookup counts as an error (shown only for the notebook tree).
  const authed = useCallback(async () => {
    const token = await getToken();
    if (!token) throw new Error('Failed to get authentication token');
    return token;
  }, [getToken]);
  const signedInKey = (name: string) => (effectiveIsSignedIn ? name : null);

  const notebooksQuery = useApiQuery<NotebookTreeData>(signedInKey('notebooks-tree'), async (signal) =>
    getNotebooksTree(await authed(), signal)
  );
  const tree = useMemo(() => notebooksQuery.data?.tree ?? [], [notebooksQuery.data]);
  const loading = notebooksQuery.loading;
  // The selected folder lives in the URL (?folder=<uuid>); an unknown uuid means the top level
  const folderParam = searchParams.get('folder');
  const currentFolderPath = useMemo(() => pathForFolder(tree, folderParam), [tree, folderParam]);
  const error = notebooksQuery.error
    ? notebooksQuery.error.message || 'Failed to fetch notebooks'
    : null;
  const reloadNotebooks = notebooksQuery.reload;
  // Until a page has actually been uploaded (a metadata-only sync creates
  // notebook rows first), or on ?setup=1, the main area is the setup wizard
  const showWizard = useMemo(() => shouldShowSetupWizard(tree, setupRequested), [tree, setupRequested]);

  // Quota comes from QuotaProvider, which already fetches and polls it
  const { quota } = useQuota();
  const { data: onboarding, setData: setOnboarding, loading: onboardingLoading } = useApiQuery<OnboardingProgress>(
    signedInKey('onboarding-progress'),
    async (signal) => getOnboardingProgress(await authed(), signal)
  );
  const { data: legalStatus, setData: setLegalStatus } = useApiQuery<LegalStatus>(
    signedInKey('legal-status'),
    async (signal) => getLegalStatus(await authed(), signal)
  );

  const openDeleteModal = (notebook: NotebookTreeNode) => {
    setDeleteTarget({
      id: notebook.id,
      visible_name: notebook.visible_name,
      page_count: notebook.sync_progress?.total_pages || 0,
    });
    setDeleteModalOpen(true);
  };

  const handleAcceptTerms = async () => {
    const token = await getToken();
    if (!token) return;

    const data = await acceptTerms(token);
    setLegalStatus(data);
  };

  const handleDismissOnboarding = async () => {
    setOnboarding(prev => prev ? { ...prev, onboarding_dismissed: true } : null);
    trackEvent({ name: 'onboarding_dismissed' });
    if (effectiveIsSignedIn) {
      const token = await getToken();
      if (token) {
        await dismissOnboarding(token);
      }
    }
  };

  // Update the URL without triggering navigation. Everything not named here (?view=, ?setup=)
  // stays; `folder` is the last uuid of `folderPath`, `null` for the top level.
  const updateUrlParams = useCallback((changes: { query?: string; range?: 'any' | 'week' | 'month' | 'year'; folderPath?: string[] }) => {
    // Read the live URL, not the render's searchParams: a debounced call must not undo a later change
    const params = new URLSearchParams(window.location.search);
    const set = (key: string, value: string | undefined) => (value ? params.set(key, value) : params.delete(key));
    if ('query' in changes) set('q', changes.query);
    if ('range' in changes) set('range', changes.range && changes.range !== 'any' ? changes.range : undefined);
    if (changes.folderPath) set('folder', changes.folderPath[changes.folderPath.length - 1]);

    router.replace(params.toString() ? `/dashboard?${params}` : '/dashboard', { scroll: false });
  }, [router]);

  const setCurrentFolderPath = (path: string[]) => updateUrlParams({ folderPath: path });

  // A uuid in ?folder= that is not a folder of this tree (stale link, deleted folder) is dropped
  useEffect(() => {
    // `data` is set only once the tree has been fetched (the query can be idle with no data)
    const treeLoaded = !loading && !error && notebooksQuery.data !== null && notebooksQuery.data !== undefined;
    if (!shouldDropFolderParam({ treeLoaded, folderParam, path: currentFolderPath })) return;
    updateUrlParams({ folderPath: [] });
  }, [loading, error, notebooksQuery.data, folderParam, currentFolderPath, updateUrlParams]);

  // Execute search (extracted for reuse)
  const executeSearch = useCallback(async (query: string, range?: 'any' | 'week' | 'month' | 'year') => {
    const generation = ++searchGeneration.current;
    setSearchLoading(true);
    setSearchFailed(false);
    setSearchLoadingMore(false);
    setIsSearchMode(true);

    try {
      const token = await getToken();

      if (!token) {
        console.error('No auth token available');
        return;
      }

      // Get current folder UUID for scoped search
      const currentFolderUuid = currentFolderPath.length > 0
        ? currentFolderPath[currentFolderPath.length - 1]
        : undefined;

      // Use provided range or current dateRange state
      const effectiveRange = range ?? dateRange;

      const searchParamsForQuery = {
        query,
        parentUuid: currentFolderUuid,
        dateFrom: getDateFromRange(effectiveRange),
      };
      const results = await searchNotebooks(token, query, {
        limit: SEARCH_PAGE_SIZE,
        parentUuid: searchParamsForQuery.parentUuid,
        dateFrom: searchParamsForQuery.dateFrom,
      });
      if (generation !== searchGeneration.current) return;
      lastSearchParams.current = searchParamsForQuery;
      setSearchResults(results);
      trackEvent({ name: 'search_performed', data: { query_length: query.length, results: results.total_results } });
    } catch (err) {
      console.error('Search error:', err);
      setSearchResults(null);
      if (generation === searchGeneration.current) setSearchFailed(true);
    } finally {
      setSearchLoading(false);
    }
  }, [getToken, currentFolderPath, dateRange, getDateFromRange]);

  // Fetch the next page of search results (same query, folder and date filter)
  const loadMoreSearchResults = useCallback(async () => {
    const params = lastSearchParams.current;
    if (!params || !searchResults?.has_more || searchLoadingMore) return;

    const generation = searchGeneration.current;
    setSearchLoadingMore(true);
    try {
      const token = await getToken();
      if (!token) return;

      const more = await searchNotebooks(token, params.query, {
        skip: searchResults.results.length,
        limit: SEARCH_PAGE_SIZE,
        parentUuid: params.parentUuid,
        dateFrom: params.dateFrom,
      });
      if (generation !== searchGeneration.current) return;
      setSearchResults((prev) => prev && {
        ...more,
        results: [
          ...prev.results,
          ...more.results.filter((r) => !prev.results.some((p) => p.notebook_id === r.notebook_id)),
        ],
      });
    } catch (err) {
      console.error('Search load more error:', err);
    } finally {
      if (generation === searchGeneration.current) setSearchLoadingMore(false);
    }
  }, [getToken, searchResults, searchLoadingMore]);

  const handleSearch = async (query: string) => {
    // Clear previous timer
    if (debounceTimer.current) clearTimeout(debounceTimer.current);

    // Short queries: client-side filter only
    if (query.length < 2) {
      setIsSearchMode(false);
      setSearchResults(null);
      updateUrlParams({ query: '', range: 'any' });
      return;
    }

    // Debounce API call by 300ms
    debounceTimer.current = setTimeout(async () => {
      updateUrlParams({ query, range: dateRange });
      await executeSearch(query);
    }, 300);
  };

  const clearSearch = () => {
    setSearchQuery('');
    setDateRange('any');
    setIsSearchMode(false);
    setSearchResults(null);
    updateUrlParams({ query: '', range: 'any' });
  };

  const setView = (next: LibraryView) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'stream') params.delete('view');
    else params.set('view', next);
    router.replace(`/dashboard?${params}`, { scroll: false });
  };

  // Handle date range filter change
  const handleDateRangeChange = (range: 'any' | 'week' | 'month' | 'year') => {
    setDateRange(range);
    if (searchQuery.length >= 2) {
      updateUrlParams({ query: searchQuery, range });
      executeSearch(searchQuery, range);
    }
  };

  // The search field lives in the sidebar. Emptying it clears the search like the old clear button did.
  const onSidebarSearch = (query: string) => {
    if (query === '') {
      clearSearch();
      return;
    }
    setSearchQuery(query);
    handleSearch(query);
  };

  // Restore search state from URL params (for back button navigation)
  useEffect(() => {
    const urlQuery = searchParams.get('q') || '';
    const urlRange = (searchParams.get('range') || 'any') as 'any' | 'week' | 'month' | 'year';

    // Only restore if URL has search params and we haven't initialized yet
    // or if URL params changed (back/forward navigation)
    if (urlQuery && urlQuery.length >= 2) {
      // Check if we need to restore (different from current state)
      const needsRestore = urlQuery !== searchQuery || urlRange !== dateRange || !initializedFromUrl.current;

      if (needsRestore) {
        setSearchQuery(urlQuery);
        setDateRange(urlRange);
        executeSearch(urlQuery, urlRange);
        initializedFromUrl.current = true;
      }
    } else if (!urlQuery && isSearchMode) {
      // URL cleared but we're in search mode - clear search
      setSearchQuery('');
      setDateRange('any');
      setIsSearchMode(false);
      setSearchResults(null);
    }
  }, [searchParams, executeSearch]);

  // A search is scoped to the selected folder: search again when the folder changes
  // (including when the tree arrives and resolves ?folder=)
  const currentFolderUuid = currentFolderPath[currentFolderPath.length - 1] ?? null;
  const previousFolderUuid = useRef(currentFolderUuid);
  useEffect(() => {
    if (previousFolderUuid.current === currentFolderUuid) return;
    previousFolderUuid.current = currentFolderUuid;
    if (isSearchMode && searchQuery.length >= 2) executeSearch(searchQuery);
  }, [currentFolderUuid, isSearchMode, searchQuery, executeSearch]);

  // Derived tree data is memoised: the tree walk only reruns when the tree or
  // folder changes, and the filter/grouping only when the query changes, not
  // on every unrelated state update (search results, loading flags, modals).
  const notebooks = useMemo(
    // All notebooks in current scope (current folder + all subfolders)
    () => getAllNotebooks(getCurrentFolderNodes(tree, currentFolderPath)),
    [tree, currentFolderPath],
  );

  // Filter notebooks by search query, then group by date
  const { filteredNotebooks, groupedNotebooks } = useMemo(() => {
    const needle = searchQuery.toLowerCase();
    const filtered = notebooks.filter((notebook) =>
      notebook.visible_name.toLowerCase().includes(needle)
    );
    return { filteredNotebooks: filtered, groupedNotebooks: groupByDate(filtered) };
  }, [notebooks, searchQuery]);

  // The Stream follows the folder filter: last uuid of the path and its name
  const streamFolder = currentFolderPath.at(-1) ?? null;
  const streamFolderName = useMemo(
    () => folderFilter(tree, currentFolderPath).crumbs.at(-1)?.name ?? null,
    [tree, currentFolderPath],
  );

  // Name of the folder being filtered (last one in the path)
  // A search is active from the first render of a ?q= deep link, before the restore effect runs
  const searchActive = isSearchMode || (searchParams.get('q') ?? '').length >= 2;
  const content = homeContent({
    isSearchMode: searchActive,
    hasResults: searchResults !== null,
    searchLoading,
    searchFailed,
    showWizard,
    view,
  });

  const folderName =
    currentFolderPath.length > 0
      ? findNodeByUuid(tree, currentFolderPath[currentFolderPath.length - 1])?.visible_name ?? ''
      : '';

  if (loading) {
    return (
      <AppShell
        filter={{ tree, path: currentFolderPath, onChange: setCurrentFolderPath }}
        search={{ value: searchQuery, onChange: onSidebarSearch, busy: searchLoading }}
      >
        <LibrarySkeleton />
      </AppShell>
    );
  }

  if (error) {
    return (
      <AppShell
        filter={{ tree, path: currentFolderPath, onChange: setCurrentFolderPath }}
        search={{ value: searchQuery, onChange: onSidebarSearch, busy: searchLoading }}
      >
        <div className="flex-1 flex items-center justify-center px-4">
          <div className="text-center max-w-md">
            <div className="text-destructive-text text-5xl mb-4">✗</div>
            <h2 className="text-2xl font-semibold mb-2">Error</h2>
            <p className="text-muted-foreground mb-6">{error}</p>
            <Button variant="primary" onClick={() => reloadNotebooks()}>
              Try Again
            </Button>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      filter={{ tree, path: currentFolderPath, onChange: setCurrentFolderPath }}
      search={{ value: searchQuery, onChange: onSidebarSearch, busy: searchLoading }}
    >
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Quota Warning Banner */}
        <QuotaWarning onUpgradeClick={() => setShowQuotaModal(true)} />

        {/* Header */}
        <header className="bg-card shadow-sm sticky top-0 z-30 border-b border-border">
          <div className="max-w-full mx-auto px-6 lg:px-8 py-4">
            <div className="flex min-h-10 items-center justify-between gap-4">
              {/* Date filter chips - shown when in search mode */}
              <div className="flex gap-2">
                {isSearchMode && (['any', 'week', 'month', 'year'] as const).map((range) => (
                  <button
                    key={range}
                    onClick={() => handleDateRangeChange(range)}
                    className={cn('px-3 py-1 rounded-full text-caption transition-colors font-medium', dateRange === range ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground border border-border')}
                  >
                    {range === 'any' ? 'Any time' : `Last ${range}`}
                  </button>
                ))}
              </div>

              {/* Quota Display */}
              <QuotaDisplay variant="compact" onQuotaExceeded={() => setShowQuotaModal(true)} />
            </div>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto px-6 lg:px-8 py-8">
          {/* Onboarding Checklist (only after first sync, trimmed to post-sync steps) */}
          {onboarding && !onboarding.onboarding_dismissed && !isSearchMode && !showWizard && notebooks.length > 0 && (
            <div className="mb-6">
              <OnboardingChecklist
                steps={getDefaultOnboardingSteps({
                  hasOcr: onboarding.has_ocr,
                  hasNotion: onboarding.has_notion,
                })}
                onDismiss={handleDismissOnboarding}
              />
            </div>
          )}

          {content === 'search' && searchResults ? (
            <SearchResults
              results={searchResults.results}
              query={searchResults.query}
              totalResults={searchResults.total_results}
              hasMore={searchResults.has_more}
              onLoadMore={loadMoreSearchResults}
              loadingMore={searchLoadingMore}
            />
          ) : content === 'searching' ? (
            <p role="status" className="text-muted-foreground">Searching…</p>
          ) : content === 'search-error' ? (
            <p role="alert" className="text-status-wait">
              The search didn’t work.{' '}
              <button type="button" onClick={clearSearch} className="underline underline-offset-4">
                Clear the search
              </button>
            </p>
          ) : content === 'wizard' && onboardingLoading ? (
            // Wait for onboarding progress so the wizard starts at the right step
            <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4" aria-busy="true">
              <Skeleton className="w-[280px] h-8" />
              <Skeleton className="w-[360px] h-[200px]" />
            </div>
          ) : content === 'wizard' ? (
            <SetupWizard
              getToken={getToken}
              onComplete={() => {
                if (setupRequested) router.replace('/dashboard', { scroll: false });
                reloadNotebooks();
              }}
              onboardingProgress={onboarding ? {
                agent_downloaded_at: onboarding.agent_downloaded_at,
                agent_first_connected_at: onboarding.agent_first_connected_at,
                first_notebook_synced_at: onboarding.first_notebook_synced_at,
              } : undefined}
            />
          ) : (
            <>
              <LibraryTabs view={view} onChange={setView} />

              {/* Mounted only on the Stream tab and outside search, so it fetches nothing otherwise */}
              {content === 'stream' && (
                <StreamView folder={streamFolder} folderName={streamFolderName} />
              )}

              {content !== 'stream' && (
                <div className="mb-6">
                  <h1 className="m-0 mb-1 font-display text-[30px] font-bold leading-none tracking-tight">
                    {filteredNotebooks.length === 1 ? '1 notebook' : `${filteredNotebooks.length} notebooks`}
                    {currentFolderPath.length > 0 ? ` in ${folderName}.` : '.'}
                  </h1>
                </div>
              )}

              {content !== 'stream' && (filteredNotebooks.length > 0 || !searchQuery) &&
                (view === 'list' ? (
                  <NotebookList
                    groups={groupedNotebooks}
                    onDelete={openDeleteModal}
                    folderName={currentFolderPath.length > 0 ? folderName : undefined}
                  />
                ) : (
                  <NotebookCards
                    groups={groupedNotebooks}
                    onDelete={openDeleteModal}
                    folderName={currentFolderPath.length > 0 ? folderName : undefined}
                  />
                ))}

              {content !== 'stream' && filteredNotebooks.length === 0 && searchQuery && (
                <div className="text-center py-12 rounded-lg bg-card border border-border">
                  <Search className="w-16 h-16 mx-auto mb-4 text-muted-foreground" />
                  <h3 className="text-xl font-semibold mb-2">
                    No results found
                  </h3>
                  <p className="text-muted-foreground">
                    Try adjusting your search terms or{' '}
                    <button
                      onClick={() => setSearchQuery('')}
                      className="text-primary underline"
                    >
                      clear the search
                    </button>
                  </p>
                </div>
              )}
            </>
          )}
        </main>

        {/* Quota Exceeded Modal */}
        <QuotaExceededModal
          isOpen={showQuotaModal}
          onClose={() => setShowQuotaModal(false)}
          quota={quota}
        />

        {/* Terms Acceptance Modal */}
        {legalStatus && (!legalStatus.tos_accepted || !legalStatus.privacy_accepted) && (
          <TermsAcceptanceModal onAccept={handleAcceptTerms} />
        )}

        {/* Delete Notebook Modal */}
        <DeleteNotebookModal
          isOpen={deleteModalOpen}
          onClose={() => setDeleteModalOpen(false)}
          notebook={deleteTarget}
          hasNotion={onboarding?.has_notion ?? false}
          getToken={getToken}
          onDeleted={() => reloadNotebooks()}
        />
      </div>
    </AppShell>
  );
}

// Placeholder for the library: same grid as NotebookCards, hairline borders, no shadow
function LibrarySkeleton() {
  return (
    <main className="flex-1 overflow-y-auto px-6 py-8 lg:px-8" aria-busy="true">
      <Skeleton className="mb-6 h-[30px] w-[260px]" />
      <Skeleton className="mb-3 h-4 w-[120px]" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(212px,1fr))] gap-3">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="rounded-[10px] border border-border bg-card px-4 pb-3.5 pt-3.5">
            <Skeleton className="mb-3 h-[17px] w-[70%]" />
            <Skeleton className="mb-1.5 h-3 w-full" />
            <Skeleton className="mb-1.5 h-3 w-[90%]" />
            <Skeleton className="mb-4 h-3 w-[60%]" />
            <Skeleton className="h-3 w-[30%]" />
          </div>
        ))}
      </div>
    </main>
  );
}

// Loading fallback for Suspense, inside the shell so the sidebar does not pop in
function DashboardLoading() {
  return (
    <AppShell>
      <LibrarySkeleton />
    </AppShell>
  );
}

// Wrap in Suspense for useSearchParams
export default function Home() {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <DashboardContent />
    </Suspense>
  );
}
