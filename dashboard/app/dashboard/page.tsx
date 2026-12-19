'use client';

import { useAuth } from '@clerk/nextjs';
import { Suspense, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import { Search, X, Grid3x3, List, ChevronRight, BookOpen, Puzzle, Menu, Home as HomeIcon, Folder, Loader2, MessageSquare, Mail, Shield, BarChart3, Trash2 } from 'lucide-react';
import UserMenu from '@/components/UserMenu';
import SetupWizard from './components/SetupWizard';
import { getNotebooksTree, searchNotebooks, getOnboardingProgress, dismissOnboarding, getLegalStatus, acceptTerms, type NotebookTree as NotebookTreeData, NotebookTreeNode, type SearchResponse, type OnboardingProgress, type LegalStatus } from '@/lib/api';
import { useApiQuery } from '@/lib/useApiQuery';
import { useAgentStatus } from '@/lib/useAgentStatus';
import { useQuota } from '@/lib/quota-context';
import { QuotaWarning } from '@/components/QuotaWarning';
import { QuotaDisplay } from '@/components/QuotaDisplay';
import { QuotaExceededModal } from '@/components/QuotaExceededModal';
import { SearchResults } from '@/components/SearchResults';
import { OnboardingChecklist, getDefaultOnboardingSteps } from '@/components/OnboardingChecklist';
import { TermsAcceptanceModal } from '@/components/TermsAcceptanceModal';
import { DeleteNotebookModal } from '@/components/DeleteNotebookModal';
import { AgentStatusPanel } from '@/components/AgentStatusPanel';
import { trackEvent } from '@/lib/analytics';
import { shouldShowSetupWizard } from '@/lib/setupWizard';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { Skeleton } from '@/components/Skeleton';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { memo } from 'react';

// Group notebooks by date
function groupNotebooksByDate(notebooks: NotebookTreeNode[]) {
  const now = new Date();
  const groups: Record<string, NotebookTreeNode[]> = {
    'Today': [],
    'Last Week': [],
    'Last Month': [],
    'Last Year': [],
    'Older': []
  };

  notebooks.forEach((notebook) => {
    const dateStr = notebook.last_opened || notebook.last_synced_at;
    if (!dateStr) {
      groups['Older'].push(notebook);
      return;
    }

    const date = new Date(dateStr);
    const diffInMs = now.getTime() - date.getTime();
    const diffInDays = Math.floor(diffInMs / (1000 * 60 * 60 * 24));

    if (diffInDays === 0) {
      groups['Today'].push(notebook);
    } else if (diffInDays <= 7) {
      groups['Last Week'].push(notebook);
    } else if (diffInDays <= 30) {
      groups['Last Month'].push(notebook);
    } else if (diffInDays <= 365) {
      groups['Last Year'].push(notebook);
    } else {
      groups['Older'].push(notebook);
    }
  });

  for (const group of Object.values(groups)) {
    group.sort((a, b) => {
      const dateA = a.last_opened || a.last_synced_at;
      const dateB = b.last_opened || b.last_synced_at;
      if (!dateA) return 1;
      if (!dateB) return -1;
      return new Date(dateB).getTime() - new Date(dateA).getTime();
    });
  }

  return groups;
}

// Check if a folder contains any notebooks in its hierarchy
function folderHasNotebooks(node: NotebookTreeNode): boolean {
  // If this is a notebook itself
  if (!node.is_folder && node.document_type === 'notebook') {
    return true;
  }

  // Check children recursively
  if (node.children && node.children.length > 0) {
    return node.children.some(child => folderHasNotebooks(child));
  }

  return false;
}

// Get all notebooks from a node and its descendants
function getNotebooksFromNode(node: NotebookTreeNode): NotebookTreeNode[] {
  const results: NotebookTreeNode[] = [];

  if (!node.is_folder && node.document_type === 'notebook') {
    results.push(node);
  }

  if (node.children && node.children.length > 0) {
    for (const child of node.children) {
      results.push(...getNotebooksFromNode(child));
    }
  }

  return results;
}

// Get all notebooks from an array of nodes
function getAllNotebooks(nodes: NotebookTreeNode[]): NotebookTreeNode[] {
  const results: NotebookTreeNode[] = [];
  for (const node of nodes) {
    results.push(...getNotebooksFromNode(node));
  }
  return results;
}

// Get folders at a specific level that contain notebooks
function getFoldersWithNotebooks(nodes: NotebookTreeNode[]): NotebookTreeNode[] {
  return nodes.filter(node => node.is_folder && folderHasNotebooks(node));
}

// Find a node by UUID in the tree
function findNodeByUuid(nodes: NotebookTreeNode[], uuid: string): NotebookTreeNode | null {
  for (const node of nodes) {
    if (node.notebook_uuid === uuid) {
      return node;
    }
    if (node.children && node.children.length > 0) {
      const found = findNodeByUuid(node.children, uuid);
      if (found) return found;
    }
  }
  return null;
}

// Children of the folder at the end of `folderPath` (the tree root when empty)
function getCurrentFolderNodes(tree: NotebookTreeNode[], folderPath: string[]): NotebookTreeNode[] {
  let currentNodes = tree;
  for (const folderUuid of folderPath) {
    const found = findNodeByUuid(currentNodes, folderUuid);
    if (found && found.children) {
      currentNodes = found.children;
    } else {
      return [];
    }
  }
  return currentNodes;
}

const SEARCH_PAGE_SIZE = 20;

// Memoized logo to prevent flickering during search
const SidebarLogo = memo(function SidebarLogo({ onClose }: { onClose?: () => void }) {
  return (
    <div className="p-6 border-b border-border">
      <div className="flex items-center justify-between">
        <div className="flex items-center">
          <Image src="/rm-icon.png" alt="rMirror" width={32} height={32} className="mr-2 mt-[3px]" />
          <h1 className="font-semibold text-foreground m-0 text-[1.375rem]">rMirror</h1>
          <span className="font-bold text-primary-foreground bg-primary rounded-full uppercase tracking-wider text-[0.625rem] px-1.5 py-0.5 ml-1.5">Beta</span>
        </div>
        {onClose && (
          <button
            aria-label="Close menu"
            onClick={onClose}
            className="lg:hidden p-2 text-muted-foreground"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>
      <p className="text-body-sm text-muted-foreground mt-1">Cloud Sync</p>
    </div>
  );
});

function DashboardContent() {
  const { isSignedIn, userId } = useAuth();
  const getToken = useApiToken();
  const router = useRouter();
  const searchParams = useSearchParams();
  // "Set up the Mac app" in the sidebar opens the wizard even when notebooks exist
  const setupRequested = searchParams.get('setup') === '1';
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentFolderPath, setCurrentFolderPath] = useState<string[]>([]); // Array of folder UUIDs
  const [showQuotaModal, setShowQuotaModal] = useState(false);

  // Delete notebook modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; visible_name: string; page_count: number } | null>(null);

  // Stable callback for closing sidebar (prevents SidebarLogo re-renders)
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  // Search state
  const [searchResults, setSearchResults] = useState<SearchResponse | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [isSearchMode, setIsSearchMode] = useState(false);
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
  const ADMIN_USER_IDS = (process.env.NEXT_PUBLIC_ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  const isAdmin = isDevelopmentMode || (userId && ADMIN_USER_IDS.includes(userId));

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
  const error = notebooksQuery.error
    ? notebooksQuery.error.message || 'Failed to fetch notebooks'
    : null;
  const reloadNotebooks = notebooksQuery.reload;
  // Until a page has actually been uploaded (a metadata-only sync creates
  // notebook rows first), or on ?setup=1, the main area is the setup wizard
  const showWizard = useMemo(() => shouldShowSetupWizard(tree, setupRequested), [tree, setupRequested]);

  const agentStatus = useAgentStatus({ enabled: !!effectiveIsSignedIn, pollMs: 60000 });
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

  // Update URL params without triggering navigation
  const updateUrlParams = useCallback((query: string, range?: 'any' | 'week' | 'month' | 'year', folderUuid?: string) => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (folderUuid) params.set('folder', folderUuid);
    if (range && range !== 'any') params.set('range', range);

    const newUrl = params.toString() ? `/dashboard?${params}` : '/dashboard';
    router.replace(newUrl, { scroll: false });
  }, [router]);

  // Execute search (extracted for reuse)
  const executeSearch = useCallback(async (query: string, range?: 'any' | 'week' | 'month' | 'year') => {
    const generation = ++searchGeneration.current;
    setSearchLoading(true);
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
      updateUrlParams('');
      return;
    }

    // Get current folder UUID for URL
    const currentFolderUuid = currentFolderPath.length > 0
      ? currentFolderPath[currentFolderPath.length - 1]
      : undefined;

    // Debounce API call by 300ms
    debounceTimer.current = setTimeout(async () => {
      updateUrlParams(query, dateRange, currentFolderUuid);
      await executeSearch(query);
    }, 300);
  };

  const clearSearch = () => {
    setSearchQuery('');
    setDateRange('any');
    setIsSearchMode(false);
    setSearchResults(null);
    router.replace('/dashboard', { scroll: false });
  };

  // Handle date range filter change
  const handleDateRangeChange = (range: 'any' | 'week' | 'month' | 'year') => {
    setDateRange(range);
    if (searchQuery.length >= 2) {
      const currentFolderUuid = currentFolderPath.length > 0
        ? currentFolderPath[currentFolderPath.length - 1]
        : undefined;
      updateUrlParams(searchQuery, range, currentFolderUuid);
      executeSearch(searchQuery, range);
    }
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

  // Derived tree data is memoised: the tree walk only reruns when the tree or
  // folder changes, and the filter/grouping only when the query changes, not
  // on every unrelated state update (search results, loading flags, modals).
  const { notebooks, currentFolders } = useMemo(() => {
    const currentNode = getCurrentFolderNodes(tree, currentFolderPath);
    return {
      // All notebooks in current scope (current folder + all subfolders)
      notebooks: getAllNotebooks(currentNode),
      // Folders at current level that contain notebooks
      currentFolders: getFoldersWithNotebooks(currentNode),
    };
  }, [tree, currentFolderPath]);

  // Filter notebooks by search query, then group by date
  const { filteredNotebooks, groupedNotebooks } = useMemo(() => {
    const needle = searchQuery.toLowerCase();
    const filtered = notebooks.filter((notebook) =>
      notebook.visible_name.toLowerCase().includes(needle)
    );
    return { filteredNotebooks: filtered, groupedNotebooks: groupNotebooksByDate(filtered) };
  }, [notebooks, searchQuery]);

  // Build breadcrumb path
  const breadcrumbs: { name: string; uuid: string | null }[] = [{ name: 'Home', uuid: null }];
  if (currentFolderPath.length > 0) {
    let currentNodes = tree;
    for (const folderUuid of currentFolderPath) {
      const found = findNodeByUuid(currentNodes, folderUuid);
      if (found) {
        breadcrumbs.push({ name: found.visible_name, uuid: found.notebook_uuid });
        if (found.children) {
          currentNodes = found.children;
        }
      }
    }
  }

  // Sidebar
  const Sidebar = (
    <>
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={`
          fixed lg:static inset-y-0 left-0 z-50
          w-64 border-r flex flex-col h-screen
          transform transition-transform duration-200 ease-in-out
          lg:transform-none
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'} border-border bg-card`}
      >
        {/* Logo */}
        <SidebarLogo onClose={closeSidebar} />

      {/* Folder Navigation */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Home button - always visible */}
        <div className="p-4 border-b border-border">
          <button
            onClick={() => setCurrentFolderPath([])}
            className={cn('w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-body-sm font-medium', currentFolderPath.length === 0 ? 'bg-primary text-primary-foreground' : 'bg-transparent text-foreground')}
          >
            <HomeIcon className="w-5 h-5" />
            All Notebooks
          </button>
        </div>

        {/* Breadcrumbs */}
        {breadcrumbs.length > 1 && (
          <div className="px-4 py-3 border-b border-border">
            <div className="flex items-center flex-wrap gap-1 text-muted-foreground text-caption">
              {breadcrumbs.map((crumb, index) => (
                <div key={index} className="flex items-center gap-1">
                  {index > 0 && <ChevronRight className="w-3 h-3" />}
                  <button
                    onClick={() => {
                      if (crumb.uuid === null) {
                        setCurrentFolderPath([]);
                      } else {
                        setCurrentFolderPath(currentFolderPath.slice(0, index));
                      }
                    }}
                    className={cn('hover:opacity-60 transition-opacity', index === breadcrumbs.length - 1 ? 'text-primary font-medium' : 'text-muted-foreground font-normal')}
                  >
                    {crumb.name}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Folder list */}
        <div className="flex-1 overflow-y-auto p-4">
          {currentFolders.length > 0 ? (
            <div className="space-y-1">
              <div className="font-semibold text-muted-foreground uppercase tracking-wider mb-2 pl-3 text-caption">
                Folders
              </div>
              {currentFolders.map((folder) => {
                const notebookCount = getNotebooksFromNode(folder).length;
                return (
                  <button
                    key={folder.notebook_uuid}
                    onClick={() => setCurrentFolderPath([...currentFolderPath, folder.notebook_uuid])}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-all hover:bg-muted group text-body-sm font-medium text-foreground"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Folder className="w-4 h-4 flex-shrink-0 text-primary" />
                      <span className="truncate">{folder.visible_name}</span>
                    </div>
                    <span className="text-muted-foreground text-[0.625rem]">
                      {notebookCount}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : currentFolderPath.length > 0 ? (
            <div className="text-center py-8 text-muted-foreground text-body-sm">
              No subfolders
            </div>
          ) : null}
        </div>

        {/* Integrations link */}
        <div className="border-t p-4 space-y-1 border-border">
          <Link
            href="/integrations"
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all hover:bg-muted text-foreground text-body-sm font-medium"
          >
            <Puzzle className="w-5 h-5" />
            Integrations
          </Link>
          <a
            href="https://gottino.notion.site/30ea6c5dacd0808a9d6df5656e847b4b"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all hover:bg-muted text-foreground text-body-sm font-medium"
          >
            <MessageSquare className="w-5 h-5" />
            Beta Feedback
          </a>
          <a
            href="mailto:support@rmirror.io"
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all hover:bg-muted text-foreground text-body-sm font-medium"
          >
            <Mail className="w-5 h-5" />
            Support
          </a>
          {isAdmin && (
            <>
              <Link
                href="/admin/waitlist"
                className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all hover:bg-muted text-foreground text-body-sm font-medium"
              >
                <Shield className="w-5 h-5" />
                Admin
              </Link>
              {process.env.NEXT_PUBLIC_UMAMI_URL && (
                <a
                  href={process.env.NEXT_PUBLIC_UMAMI_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all hover:bg-muted text-foreground text-body-sm font-medium"
                >
                  <BarChart3 className="w-5 h-5" />
                  Analytics
                </a>
              )}
            </>
          )}
        </div>

        {/* Mac app status */}
        {agentStatus && <AgentStatusPanel status={agentStatus} />}
      </div>
      </aside>
    </>
  );


  if (loading) {
    return (
      <div className="flex h-screen">
        {Sidebar}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Skeleton header */}
          <div className="bg-card px-6 lg:px-8 py-4 border-b border-border">
            <div className="flex items-center justify-between gap-4">
              <Skeleton className="w-[320px] h-10" />
              <div className="flex gap-2">
                <Skeleton className="w-[70px] h-9" />
                <Skeleton className="w-[70px] h-9" />
              </div>
            </div>
          </div>
          {/* Skeleton content */}
          <div className="flex-1 px-6 lg:px-8 py-6 bg-muted">
            {/* Date group header */}
            <Skeleton className="mb-4 w-[120px] h-4" />
            {/* Grid of skeleton cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-5">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-lg overflow-hidden bg-card border border-border"
                >
                  <Skeleton className="w-full" style={{ aspectRatio: '3/4', borderRadius: 0 }} />
                  <div className="p-3">
                    <Skeleton className="mb-2 w-[70%] h-3.5" />
                    <Skeleton className="w-[40%] h-3" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-screen">
        {Sidebar}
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
      </div>
    );
  }

  return (
    <div className="flex h-screen">
      {Sidebar}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Quota Warning Banner */}
        <QuotaWarning onUpgradeClick={() => setShowQuotaModal(true)} />

        {/* Header */}
        <header className="bg-card shadow-sm sticky top-0 z-30 border-b border-border">
          <div className="max-w-full mx-auto px-6 lg:px-8 py-4">
            <div className="flex items-center justify-between gap-4">
              {/* Hamburger menu button for mobile */}
              <button
                aria-label="Open menu"
                onClick={() => setSidebarOpen(!sidebarOpen)}
                className="lg:hidden p-2 -ml-2 text-foreground"
              >
                <Menu className="w-6 h-6" />
              </button>

              <div className="flex-1 max-w-md">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                  <input
                    type="text"
                    placeholder={currentFolderPath.length > 0 ? "Search in this folder..." : "Search notebooks and content..."}
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      handleSearch(e.target.value);
                    }}
                    className="w-full pl-10 pr-10 py-2 rounded-lg border border-border text-body-sm bg-card text-foreground"
                  />
                  {searchLoading && (
                    <Loader2
                      className="absolute right-10 top-1/2 transform -translate-y-1/2 w-4 h-4 animate-spin text-primary"
                    />
                  )}
                  {searchQuery && (
                    <button
                      aria-label="Clear search"
                      onClick={clearSearch}
                      className="absolute right-3 top-1/2 transform -translate-y-1/2 text-muted-foreground"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  )}
                </div>
                {/* Date filter chips - shown when in search mode */}
                {isSearchMode && (
                  <div className="flex gap-2 mt-2">
                    {(['any', 'week', 'month', 'year'] as const).map((range) => (
                      <button
                        key={range}
                        onClick={() => handleDateRangeChange(range)}
                        className={cn('px-3 py-1 rounded-full text-caption transition-colors font-medium', dateRange === range ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground border border-border')}
                      >
                        {range === 'any' ? 'Any time' : `Last ${range}`}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center space-x-4">
                {/* Quota Display */}
                <QuotaDisplay variant="compact" onQuotaExceeded={() => setShowQuotaModal(true)} />

                {isDevelopmentMode ? (
                  <div className="text-muted-foreground p-2 bg-muted rounded-control border border-border text-caption">
                    DEV MODE
                  </div>
                ) : (
                  isSignedIn && <UserMenu />
                )}
              </div>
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

          {isSearchMode && searchResults ? (
            <SearchResults
              results={searchResults.results}
              query={searchResults.query}
              totalResults={searchResults.total_results}
              hasMore={searchResults.has_more}
              onLoadMore={loadMoreSearchResults}
              loadingMore={searchLoadingMore}
            />
          ) : showWizard && onboardingLoading ? (
            // Wait for onboarding progress so the wizard starts at the right step
            <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4" aria-busy="true">
              <Skeleton className="w-[280px] h-8" />
              <Skeleton className="w-[360px] h-[200px]" />
            </div>
          ) : showWizard ? (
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
              {/* View toggle */}
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-semibold m-0">
                  {currentFolderPath.length > 0 ? breadcrumbs[breadcrumbs.length - 1].name : 'All Notebooks'}
                </h2>
                <div className="flex gap-2">
                  <button
                    onClick={() => setViewMode('list')}
                    className={cn('px-3 py-2 rounded-lg flex items-center gap-2 transition-all border border-border', viewMode === 'list' ? 'bg-primary text-primary-foreground' : 'bg-transparent text-muted-foreground')}
                  >
                    <List className="w-4 h-4" />
                    <span className="text-body-sm">List</span>
                  </button>
                  <button
                    onClick={() => setViewMode('grid')}
                    className={cn('px-3 py-2 rounded-lg flex items-center gap-2 transition-all border border-border', viewMode === 'grid' ? 'bg-primary text-primary-foreground' : 'bg-transparent text-muted-foreground')}
                  >
                    <Grid3x3 className="w-4 h-4" />
                    <span className="text-body-sm">Grid</span>
                  </button>
                </div>
              </div>

              {/* Notebooks by date group */}
              <div className="space-y-8">
                {Object.entries(groupedNotebooks).map(([groupName, groupNotebooks]) => {
                  if (groupNotebooks.length === 0) return null;

                  return (
                    <div key={groupName}>
                      <h3 className="font-semibold text-muted-foreground uppercase tracking-wider mb-4 pl-3 text-caption">
                        {groupName}
                      </h3>

                      {viewMode === 'grid' ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-5">
                          {groupNotebooks.map((notebook) => (
                            <Link
                              key={notebook.notebook_uuid}
                              href={`/notebooks/${notebook.id}`}
                              className="p-5 rounded-lg transition-all group relative bg-card border border-border cursor-pointer shadow-raised hover:shadow-modal hover:-translate-y-1 hover:border-terracotta"
                              onClick={() => trackEvent({ name: 'notebook_opened', data: { notebook_id: String(notebook.id) } })}
                            >
                              {/* Delete button (hover) */}
                              <button
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  openDeleteModal(notebook);
                                }}
                                className="absolute top-2 right-2 p-1.5 rounded-full opacity-0 group-hover:opacity-100 transition-opacity z-10 bg-white/90 text-muted-foreground hover:text-primary border border-border"
                                title="Delete notebook"
                                aria-label="Delete notebook"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                              <div className="aspect-[3/4] rounded mb-3 flex items-start p-3 overflow-hidden bg-muted border border-border"
                              >
                                {notebook.preview ? (
                                  <p className="text-foreground m-0 overflow-hidden text-ellipsis text-caption leading-[1.4]" style={{ display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical' }}>
                                    {notebook.preview}
                                  </p>
                                ) : notebook.sync_progress && notebook.sync_progress.not_synced_pages > 0 ? (
                                  <div className="flex flex-col items-center justify-center w-full h-full px-2">
                                    <svg className="w-6 h-6 mb-2 text-muted-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                                    </svg>
                                    <span className="text-muted-foreground text-center font-medium mb-1 text-caption">
                                      Awaiting upload
                                    </span>
                                    <span className="text-muted-foreground text-center text-[0.625rem]">
                                      {notebook.sync_progress.synced_pages}/{notebook.sync_progress.total_pages} ready
                                    </span>
                                  </div>
                                ) : notebook.sync_progress && notebook.sync_progress.pending_quota_pages > 0 ? (
                                  <div className="flex flex-col items-center justify-center w-full h-full px-2">
                                    <span className="text-amber-deep text-center font-medium mb-1 text-caption">
                                      OCR Pending
                                    </span>
                                    <button
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        router.push('/billing');
                                      }}
                                      className="text-primary text-center underline bg-transparent border-0 cursor-pointer p-0 text-[0.625rem]"
                                    >
                                      Upgrade
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex flex-col items-center justify-center w-full h-full px-2">
                                    <span className="text-amber-deep text-center font-medium mb-1 text-caption">
                                      OCR Pending
                                    </span>
                                    <button
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        router.push('/billing');
                                      }}
                                      className="text-primary text-center underline bg-transparent border-0 cursor-pointer p-0 text-[0.625rem]"
                                    >
                                      Upgrade
                                    </button>
                                  </div>
                                )}
                              </div>
                              <h4 className="group-hover:text-primary text-body-sm font-medium text-foreground mb-1 overflow-hidden text-ellipsis whitespace-nowrap">
                                {notebook.visible_name}
                              </h4>
                              <p className="text-muted-foreground text-caption">
                                {(notebook.last_opened || notebook.last_synced_at) ? new Date((notebook.last_opened || notebook.last_synced_at)!).toLocaleDateString('en-US', {
                                  month: 'short',
                                  day: 'numeric'
                                }) : 'No date'}
                              </p>
                            </Link>
                          ))}
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {groupNotebooks.map((notebook) => (
                            <Link
                              key={notebook.notebook_uuid}
                              href={`/notebooks/${notebook.id}`}
                              className="flex items-center justify-between p-5 rounded-lg transition-all group bg-card border border-border cursor-pointer shadow-card hover:shadow-raised hover:translate-x-1.5 hover:border-terracotta"
                              onClick={() => trackEvent({ name: 'notebook_opened', data: { notebook_id: String(notebook.id) } })}
                            >
                              <div className="flex items-center gap-4 flex-1 min-w-0">
                                <div className="w-12 h-16 rounded flex items-start p-2 flex-shrink-0 overflow-hidden bg-muted border border-border"
                                >
                                  {notebook.preview ? (
                                    <p className="text-foreground m-0 overflow-hidden text-ellipsis text-[0.5rem] leading-[1.3]" style={{ display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical' }}>
                                      {notebook.preview}
                                    </p>
                                  ) : notebook.sync_progress && notebook.sync_progress.not_synced_pages > 0 ? (
                                    <div className="flex flex-col items-center justify-center w-full h-full">
                                      <svg className="w-4 h-4 mb-1 text-muted-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                                      </svg>
                                      <span className="text-muted-foreground text-center font-medium text-[0.45rem]">
                                        Pending
                                      </span>
                                    </div>
                                  ) : (
                                    <div className="flex flex-col items-center justify-center w-full h-full">
                                      <span className="text-amber-deep text-center font-medium text-[0.5rem]">
                                        OCR Pending
                                      </span>
                                    </div>
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <h4 className="mb-0.5 group-hover:text-primary text-body-sm font-medium text-foreground overflow-hidden text-ellipsis whitespace-nowrap">
                                    {notebook.visible_name}
                                  </h4>
                                  <p className="text-muted-foreground text-caption">
                                    {(notebook.last_opened || notebook.last_synced_at) ? new Date((notebook.last_opened || notebook.last_synced_at)!).toLocaleDateString('en-US', {
                                      year: 'numeric',
                                      month: 'short',
                                      day: 'numeric'
                                    }) : 'No date'}
                                  </p>
                                </div>
                              </div>
                              <button
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  openDeleteModal(notebook);
                                }}
                                className="p-1.5 rounded-full opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 mr-2 text-muted-foreground hover:text-primary border border-border bg-white/90"
                                title="Delete notebook"
                                aria-label="Delete notebook"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                              <ChevronRight className="w-5 h-5 text-muted-foreground" />
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {filteredNotebooks.length === 0 && searchQuery && (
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
    </div>
  );
}

// Loading fallback for Suspense
function DashboardLoading() {
  return (
    <div className="flex h-screen items-center justify-center bg-background">
      <div className="text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 mx-auto border-terracotta"></div>
        <p className="mt-4 text-muted-foreground">Loading notebooks...</p>
      </div>
    </div>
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
