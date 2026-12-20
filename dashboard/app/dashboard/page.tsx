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
import { SearchView } from '@/components/search/SearchView';
import { OnboardingChecklist, getDefaultOnboardingSteps } from '@/components/OnboardingChecklist';
import { TermsAcceptanceModal } from '@/components/TermsAcceptanceModal';
import { DeleteNotebookModal } from '@/components/DeleteNotebookModal';
import { trackEvent } from '@/lib/analytics';
import { shouldShowSetupWizard } from '@/lib/setupWizard';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { Skeleton } from '@/components/Skeleton';
import { Button } from '@/components/ui';
import { parseRange, rangeStart, type SearchRange } from '@/lib/searchView';
import { groupByDate, homeContent, parseView, type LibraryView } from '@/lib/library';
import { LibraryTabs } from '@/components/library/LibraryTabs';
import { StreamView } from '@/components/stream/StreamView';
import { NotebookCards } from '@/components/library/NotebookCards';
import { NotebookList } from '@/components/library/NotebookList';

const SEARCH_PAGE_SIZE = 20;
const OWN_WRITE_TIMEOUT_MS = 2000;

// The same type as the h1 of SearchView, so the lead does not jump between states
const searchLeadClass =
  'mb-2 font-display text-[32px] font-bold leading-none tracking-[-0.035em] text-foreground sm:text-[44px]';

function DashboardContent() {
  const { isSignedIn, isLoaded } = useAuth();
  const getToken = useApiToken();
  const router = useRouter();
  const searchParams = useSearchParams();
  // "Set up the Mac app" in the sidebar opens the wizard even when notebooks exist
  const setupRequested = searchParams.get('setup') === '1';
  // The text in the sidebar field. ?q= is the source of truth for the search itself.
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get('q') ?? '');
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
  const [searchFailed, setSearchFailed] = useState(false);
  // ?q=, ?range= and ?folder= decide what is searched; the effect below runs it once per change
  const urlQuery = searchParams.get('q') ?? '';
  const dateRange: SearchRange = parseRange(searchParams.get('range'));
  const debounceTimer = useRef<NodeJS.Timeout>();
  // The key (query, range, folder) of the search last started from the URL; null when none
  const lastSearchKey = useRef<string | null>(null);
  // The latest ?q= this page wrote while the router has not shown it yet (null: nothing in flight).
  // While set, the field is authoritative and only this value may start a search; it is cleared when
  // the URL shows it, or after OWN_WRITE_TIMEOUT_MS in case the router dropped it.
  const ownWrite = useRef<string | null>(null);
  const ownWriteTimer = useRef<ReturnType<typeof setTimeout>>();
  const clearOwnWrite = useCallback(() => {
    if (ownWriteTimer.current) clearTimeout(ownWriteTimer.current);
    ownWrite.current = null;
  }, []);
  useEffect(() => () => { if (ownWriteTimer.current) clearTimeout(ownWriteTimer.current); }, []);
  // Incremented per new search so a late "load more" for an old query is dropped
  const searchGeneration = useRef(0);
  // Parameters of the search currently shown, reused by "load more"
  const lastSearchParams = useRef<{ query: string; parentUuid?: string; dateFrom?: string } | null>(null);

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
  const updateUrlParams = useCallback((changes: { query?: string; range?: SearchRange; folderPath?: string[] }) => {
    // Read the live URL, not the render's searchParams: a debounced call must not undo a later change
    const params = new URLSearchParams(window.location.search);
    const set = (key: string, value: string | undefined) => (value ? params.set(key, value) : params.delete(key));
    if ('query' in changes) {
      const written = changes.query ?? '';
      if (written !== (params.get('q') ?? '')) {
        ownWrite.current = written;
        if (ownWriteTimer.current) clearTimeout(ownWriteTimer.current);
        ownWriteTimer.current = setTimeout(() => { ownWrite.current = null; }, OWN_WRITE_TIMEOUT_MS);
      }
      set('q', changes.query);
    }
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

  // Drop whatever a search has in flight or on screen: late responses are ignored from here on
  const cancelSearch = useCallback(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    searchGeneration.current += 1;
    lastSearchKey.current = null;
    setSearchLoading(false);
    setSearchLoadingMore(false);
    setSearchFailed(false);
    setSearchResults(null);
  }, []);

  // Run a search for the given URL state. Only the latest request may write state.
  const executeSearch = useCallback(async (query: string, range: SearchRange, folderUuid: string | undefined) => {
    const generation = ++searchGeneration.current;
    setSearchLoading(true);
    setSearchFailed(false);
    setSearchLoadingMore(false);

    try {
      const token = await getToken();

      // Throwing ends in the failed state; returning here would leave "Searching…" up for good
      if (!token) throw new Error('No auth token available');

      const searchParamsForQuery = { query, parentUuid: folderUuid, dateFrom: rangeStart(range) };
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
      if (generation !== searchGeneration.current) return;
      setSearchResults(null);
      setSearchFailed(true);
    } finally {
      if (generation === searchGeneration.current) setSearchLoading(false);
    }
  }, [getToken]);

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

  const handleSearch = (query: string) => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);

    // Short queries: client-side filter only
    if (query.length < 2) {
      updateUrlParams({ query: '' });
      return;
    }

    // Debounce: the URL change starts the search
    debounceTimer.current = setTimeout(() => updateUrlParams({ query }), 300);
  };

  const clearSearch = () => {
    cancelSearch();
    setSearchQuery('');
    updateUrlParams({ query: '', range: 'any' });
  };

  // The same search again after a failure (the effect's key would otherwise skip it)
  const retrySearch = () => void executeSearch(urlQuery, dateRange, searchFolderUuid);

  // Drops the folder filter; the URL change then runs the same query again, once
  const searchAllNotebooks = () => setCurrentFolderPath([]);

  const setView = (next: LibraryView) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'stream') params.delete('view');
    else params.set('view', next);
    router.replace(`/dashboard?${params}`, { scroll: false });
  };

  // A date tab only changes the URL; the effect below searches
  const handleDateRangeChange = (range: SearchRange) => updateUrlParams({ range });

  // The search field lives in the sidebar. Emptying it clears the search like the old clear button did.
  const onSidebarSearch = (query: string) => {
    if (query === '') {
      clearSearch();
      return;
    }
    setSearchQuery(query);
    handleSearch(query);
  };

  // Back / forward and deep links: show the query from a URL this page did not write
  useEffect(() => {
    if (ownWrite.current !== null) {
      // The page's own latest write is in flight: the field stays as typed
      if (urlQuery === ownWrite.current) clearOwnWrite();
      return;
    }
    // Not ours: back / forward or a link
    setSearchQuery(urlQuery);
  }, [urlQuery, clearOwnWrite]);

  // The one place a search starts: when q, range or the resolved folder of the URL changes
  const searchFolderUuid = currentFolderPath[currentFolderPath.length - 1];
  // A ?folder= that the tree has not resolved yet (or that will be dropped) waits, so no unscoped request goes out
  const folderPending = folderParam !== null && !searchFolderUuid && !error;
  useEffect(() => {
    if (urlQuery.length < 2) {
      if (lastSearchKey.current !== null) cancelSearch();
      return;
    }
    // Not before sign-in is ready: the key below would lock a search that failed for want of a token
    if (!effectiveIsSignedIn || folderPending) return;
    // An older URL of the page's own arriving late must not start a search for the older text
    if (ownWrite.current !== null && urlQuery !== ownWrite.current) return;
    const key = JSON.stringify([urlQuery, dateRange, searchFolderUuid ?? null]);
    if (key === lastSearchKey.current) return;
    lastSearchKey.current = key;
    void executeSearch(urlQuery, dateRange, searchFolderUuid);
  }, [urlQuery, dateRange, searchFolderUuid, folderPending, effectiveIsSignedIn, executeSearch, cancelSearch]);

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

  // A search is active from the first render of a ?q= deep link
  // (Signed out, the middleware sends the visitor away; show nothing search-specific meanwhile)
  const signedOut = isLoaded && !effectiveIsSignedIn;
  const searchActive = urlQuery.length >= 2 && !signedOut;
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

  // The scope shown in the search lead: the folder's name, null at the top level
  const searchFolderName = folderName || null;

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
            <h1 className="text-2xl font-semibold mb-2">Error</h1>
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
            <div className="flex min-h-10 items-center justify-end gap-4">
              {/* Quota Display */}
              <QuotaDisplay variant="compact" onQuotaExceeded={() => setShowQuotaModal(true)} />
            </div>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto px-6 lg:px-8 py-8">
          {/* Onboarding Checklist (only after first sync, trimmed to post-sync steps) */}
          {onboarding && !onboarding.onboarding_dismissed && !searchActive && !showWizard && notebooks.length > 0 && (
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
            <SearchView
              results={searchResults.results}
              hasMore={searchResults.has_more}
              query={searchResults.query}
              folderName={searchFolderName}
              range={dateRange}
              loadingMore={searchLoadingMore}
              onRange={handleDateRangeChange}
              onClear={clearSearch}
              onSearchAllNotebooks={searchAllNotebooks}
              onLoadMore={loadMoreSearchResults}
            />
          ) : content === 'searching' ? (
            <h1 className={searchLeadClass}>Searching…</h1>
          ) : content === 'search-error' ? (
            <div role="alert">
              <h1 className={searchLeadClass}>The search didn’t work.</h1>
              <button type="button" onClick={retrySearch} className="mr-5 text-base text-foreground underline underline-offset-4 sm:text-lg">
                Try again
              </button>
              <button type="button" onClick={clearSearch} className="text-base text-foreground underline underline-offset-4 sm:text-lg">
                Clear the search
              </button>
            </div>
          ) : content === 'wizard' && onboardingLoading ? (
            // Wait for onboarding progress so the wizard starts at the right step
            <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4" aria-busy="true">
              <h1 className="sr-only">Set up rMirror</h1>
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
      <h1 className="sr-only">Loading notebooks</h1>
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
