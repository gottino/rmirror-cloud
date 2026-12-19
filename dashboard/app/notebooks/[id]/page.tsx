'use client';

import { useAuth } from '@clerk/nextjs';
import { Suspense, memo, useEffect, useState, useRef, useCallback } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import { ChevronRight, ChevronDown, Download, FileText, FileDown, Calendar, Clock, CloudUpload, Menu, Search, X, Loader2, Trash2 } from 'lucide-react';
import UserMenu from '@/components/UserMenu';
import { getNotebook, getNotebookPages, getIntegrations, getPagePdf, exportNotebook, QuotaExceededError, searchNotebooks, type NotebookWithPages, type Page, type QuotaStatus, type SearchResponse } from '@/lib/api';
import { useNotebookPages, useLoadMoreSentinel, type FetchPagesWindow } from '@/lib/useNotebookPages';
import { useObjectUrl } from '@/lib/useObjectUrl';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import Sidebar from '@/components/Sidebar';
import { QuotaDisplay } from '@/components/QuotaDisplay';
import { QuotaExceededModal } from '@/components/QuotaExceededModal';
import { DeleteNotebookModal } from '@/components/DeleteNotebookModal';
import { useQuota } from '@/lib/quota-context';
import { Skeleton } from '@/components/Skeleton';
import { Badge, Button, Modal, buttonClasses, type BadgeTone } from '@/components/ui';
import { cn } from '@/lib/cn';

const OCR_STATUS_TONE: Record<string, BadgeTone> = {
  completed: 'success',
  processing: 'warning',
  pending_quota: 'warning',
  failed: 'danger',
};

interface PageCardProps {
  page: Page;
  getToken: () => Promise<string>;
  copied: boolean;
  setCopiedPageId: (id: number | null) => void;
  quota: QuotaStatus | null;
  isTargetPage?: boolean;
  registerRef: (pageNumber: number, el: HTMLDivElement | null) => void;
}

// Memoised: with incrementally loaded pages, a load or a copy must not
// re-render (and re-parse the markdown of) every card already on screen.
// All props passed by the notebook view are stable or primitive.
const PageCard = memo(function PageCard({ page, getToken, copied, setCopiedPageId, quota, isTargetPage, registerRef }: PageCardProps) {
  const [showPdf, setShowPdf] = useState(false);
  const [pdfBlob, setPdfBlob] = useObjectUrl();
  const [loadingPdf, setLoadingPdf] = useState(false);
  const hasPdf = !!page.pdf_s3_key;
  const pageNumber = page.page_number;
  const cardRef = useCallback(
    (el: HTMLDivElement | null) => registerRef(pageNumber, el),
    [registerRef, pageNumber]
  );

  const handleCopy = async () => {
    if (page.ocr_text) {
      await navigator.clipboard.writeText(page.ocr_text);
      setCopiedPageId(page.id);
      setTimeout(() => setCopiedPageId(null), 2000);
    }
  };

  const handleTogglePdf = async () => {
    if (!hasPdf) return;

    if (!showPdf && !pdfBlob) {
      // Fetch PDF with authentication
      setLoadingPdf(true);
      try {
        const token = await getToken();
        setPdfBlob(await getPagePdf(token, page.id));
      } catch (error) {
        console.error('Error loading PDF:', error);
      } finally {
        setLoadingPdf(false);
      }
    }

    setShowPdf(!showPdf);
  };

  return (
    <div
      ref={cardRef}
      className="relative transition-all duration-500 ease-in-out"
      style={{
        perspective: '1000px',
        marginBottom: showPdf ? '1.5rem' : '0',
      }}
    >
      {/* Stack indicator - shows when PDF is available */}
      {hasPdf && !showPdf && (
        <>
          <div
            className="absolute inset-0 rounded-lg bg-card border border-border opacity-40" style={{ transform: 'translateY(-4px) translateX(4px)', zIndex: -2 }}
          />
          <div
            className="absolute inset-0 rounded-lg bg-card border border-border opacity-70" style={{ transform: 'translateY(-2px) translateX(2px)', zIndex: -1 }}
          />
        </>
      )}

      {/* Main card with flip animation */}
      <div
        className={cn('relative rounded-lg transition-all duration-500 ease-in-out border bg-card', isTargetPage ? 'ring-2 ring-terracotta border-terracotta' : 'border-border')} style={{ transformStyle: 'preserve-3d', transform: showPdf ? 'rotateY(180deg)' : 'rotateY(0deg)', height: showPdf ? '800px' : 'auto' }}
      >
        {/* Front: Text content */}
        <div
          className="rounded-lg bg-card" style={{ backfaceVisibility: 'hidden', position: showPdf ? 'absolute' : 'relative', inset: showPdf ? '0' : 'auto', overflow: showPdf ? 'auto' : 'visible' }}
        >
          <div className="p-6">
            <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-foreground">
              Page {page.page_number}
            </h3>

            <div className="flex items-center gap-3">
              {hasPdf && (
                <button
                  onClick={handleTogglePdf}
                  className="p-2 rounded transition-colors hover:bg-muted text-primary"
                  aria-label="View PDF"
                  title="View PDF"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                  </svg>
                </button>
              )}

              {page.ocr_status === 'completed' && page.ocr_text && (
                <button
                  onClick={handleCopy}
                  className="p-2 rounded transition-colors hover:bg-muted text-muted-foreground"
                  aria-label="Copy markdown"
                  title="Copy markdown"
                >
                  {copied ? (
                    <svg className="w-5 h-5 text-success" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                    </svg>
                  )}
                </button>
              )}

              <Badge tone={OCR_STATUS_TONE[page.ocr_status] ?? 'neutral'}>
                {page.ocr_status === 'pending_quota' ? 'Awaiting Quota' : page.ocr_status === 'pending_retry' ? 'OCR Pending' : page.ocr_status === 'not_synced' ? 'Not Synced' : page.ocr_status}
              </Badge>
            </div>
          </div>

          {page.ocr_status === 'completed' && page.ocr_text ? (
            <div className="prose prose-sm sm:prose max-w-none prose-headings:font-semibold prose-h1:text-2xl prose-h2:text-xl prose-h3:text-lg prose-p:text-foreground prose-ul:text-foreground prose-ol:text-foreground prose-li:text-foreground prose-strong:text-foreground prose-a:text-primary hover:prose-a:opacity-80">
              <ReactMarkdown>{page.ocr_text.replace(/^```\w*\n?/, '').replace(/\n?```$/, '').replace(/\n/g, '  \n')}</ReactMarkdown>
            </div>
          ) : page.ocr_status === 'failed' && page.ocr_error ? (
            <div className="rounded p-4 bg-destructive-light border border-border">
              <p className="text-destructive-text font-medium mb-2">OCR Failed</p>
              <p className="text-destructive-text text-body-sm opacity-80">{page.ocr_error}</p>
            </div>
          ) : page.ocr_status === 'processing' ? (
            <div className="rounded p-4 flex items-center bg-amber-gold-light border border-border">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 mr-3 border-amber-gold"></div>
              <p className="text-amber-deep font-medium">Processing OCR...</p>
            </div>
          ) : page.ocr_status === 'pending_quota' ? (
            <div className="rounded p-6 text-center bg-amber-gold-light border border-border">
              <p className="text-amber-deep font-medium mb-3 text-lg">OCR Pending - Quota Exhausted</p>
              <p className="text-foreground text-body-sm mb-4 opacity-90">
                Your monthly OCR quota has been reached. This page will be automatically processed when your quota resets
                {quota?.reset_at && (
                  <> on <strong>{new Date(quota.reset_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</strong></>
                )}, or you can upgrade to Pro for more capacity.
              </p>
              <a
                href="/billing"
                className={buttonClasses('primary')}
              >
                Upgrade to Pro
              </a>
            </div>
          ) : page.ocr_status === 'not_synced' ? (
            <div className="rounded p-6 text-center bg-neutral-light border border-border">
              <div className="flex items-center justify-center mb-3">
                <svg className="w-8 h-8 text-muted-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                </svg>
              </div>
              <p className="text-muted-foreground font-medium mb-2">Not synced yet</p>
              <p className="text-muted-foreground text-body-sm opacity-80">
                This page is waiting to be uploaded from your reMarkable device.
              </p>
            </div>
          ) : (
            <div className="rounded p-4 bg-muted border border-border">
              <p className="text-muted-foreground">OCR pending</p>
            </div>
          )}
          </div>
        </div>

        {/* Back: PDF viewer */}
        {hasPdf && (
          <div
            className="absolute inset-0 p-6 rounded-lg flex flex-col bg-card" style={{ backfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-foreground">
                Page {page.page_number} - PDF
              </h3>

              <button
                onClick={handleTogglePdf}
                className="p-2 rounded transition-colors hover:bg-muted text-primary"
                aria-label="Back to text"
                title="Back to text"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {loadingPdf ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-terracotta"></div>
              </div>
            ) : pdfBlob ? (
              <iframe
                src={pdfBlob}
                className="w-full rounded border border-border" style={{ height: 'calc(100% - 4rem)' }}
                title={`Page ${page.page_number} PDF`}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center">
                <p className="text-muted-foreground">Click to load PDF</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

// Sync progress component shows progress when pages are being synced.
// Counts come from the API (page_counts), not from the pages loaded so far.
interface SyncProgressProps {
  totalPages: number;
  notSyncedCount: number;
}

function SyncProgress({ totalPages, notSyncedCount }: SyncProgressProps) {
  if (totalPages === 0) return null;

  const syncedCount = totalPages - notSyncedCount;
  const progressPercent = totalPages > 0 ? Math.round((syncedCount / totalPages) * 100) : 0;

  // Only show if there are not_synced pages
  if (notSyncedCount === 0) return null;

  return (
    <div className="rounded-lg p-4 mb-6 bg-neutral-light border border-border">
      <div className="flex items-center gap-3 mb-3">
        <CloudUpload className="w-5 h-5 text-muted-foreground" />
        <span className="text-body-sm font-medium text-foreground">
          {notSyncedCount} {notSyncedCount === 1 ? 'page' : 'pages'} awaiting upload from your reMarkable
        </span>
      </div>
      <div className="flex items-center gap-4">
        {/* Progress bar */}
        <div className="flex-1 h-2 rounded-full overflow-hidden bg-border">
          <div
            className={cn('h-full rounded-full transition-all duration-500', progressPercent === 100 ? 'bg-sage-green' : 'bg-terracotta')}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
        {/* Progress text */}
        <span className="text-body-sm text-muted-foreground min-w-[100px] text-right">
          {syncedCount} / {totalPages} uploaded
        </span>
      </div>
    </div>
  );
}

function NotebookPageContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isSignedIn } = useAuth();
  const getToken = useApiToken();
  const [notebook, setNotebook] = useState<NotebookWithPages | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedPageId, setCopiedPageId] = useState<number | null>(null);
  const { quota } = useQuota();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [quotaModalOpen, setQuotaModalOpen] = useState(false);
  const [quotaModalData, setQuotaModalData] = useState<QuotaStatus | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [hasNotion, setHasNotion] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Target page from URL query param (for search result navigation)
  const targetPage = searchParams.get('page');
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const registerPageRef = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(pageNumber, el);
    else pageRefs.current.delete(pageNumber);
  }, []);
  const [scrollRoot, setScrollRoot] = useState<HTMLElement | null>(null);

  // In-notebook search state
  const [notebookSearchQuery, setNotebookSearchQuery] = useState('');
  const [notebookSearchResults, setNotebookSearchResults] = useState<SearchResponse | null>(null);
  const [notebookSearchLoading, setNotebookSearchLoading] = useState(false);
  const [isNotebookSearchMode, setIsNotebookSearchMode] = useState(false);
  const searchDebounceTimer = useRef<NodeJS.Timeout>();

  // Development mode: use JWT token from localStorage
  const isDevelopmentMode = isDevAuthMode();
  const effectiveIsSignedIn = isDevelopmentMode || isSignedIn;

  // Always fetch a fresh token at the point of use (Clerk tokens are short-lived)
  const getFreshToken = useCallback(async (): Promise<string> => {
    const token = await getToken();
    if (!token) {
      throw new Error('Failed to get authentication token');
    }
    return token;
  }, [getToken]);

  useEffect(() => {
    if (!effectiveIsSignedIn) {
      router.push('/');
      return;
    }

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

        // Check Notion integration status for delete modal
        try {
          const integrations = await getIntegrations(token);
          setHasNotion(integrations.some(i => i.target_name === 'notion' && i.is_enabled));
        } catch {
          // Non-critical — just leave hasNotion as false
        }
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
  }, [params.id, effectiveIsSignedIn, getFreshToken, router]);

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

  // Scroll to a specific page
  const scrollToPage = useCallback((pageNumber: number) => {
    const pageEl = pageRefs.current.get(pageNumber);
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

  // Scroll to target page when navigating from search results (?page=N)
  useEffect(() => {
    if (notebookId === null || !targetPage) return;
    const pageNum = parseInt(targetPage, 10);
    if (!isNaN(pageNum)) {
      void goToPage(pageNum);
    }
  }, [notebookId, targetPage, goToPage]);

  // Handle export
  const handleExport = async (format: 'markdown' | 'pdf') => {
    if (!notebook) return;

    setExporting(true);
    setExportMenuOpen(false);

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

  // Close export menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-export-menu]')) {
        setExportMenuOpen(false);
      }
    };

    if (exportMenuOpen) {
      document.addEventListener('click', handleClickOutside);
    }
    return () => {
      document.removeEventListener('click', handleClickOutside);
    };
  }, [exportMenuOpen]);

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

  if (loading) {
    return (
      <div className="flex h-screen overflow-hidden bg-background">
        <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/50 z-40 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Skeleton header */}
          <div className="bg-card px-6 lg:px-8 py-4 border-b border-border">
            <div className="flex items-center gap-2">
              <Skeleton className="w-[100px] h-4" />
              <ChevronRight className="w-4 h-4 text-border" />
              <Skeleton className="w-[180px] h-4" />
            </div>
          </div>
          {/* Skeleton content */}
          <div className="flex-1 px-6 lg:px-8 py-8">
            <div className="max-w-4xl mx-auto">
              <Skeleton className="mb-3 w-[300px] h-8" />
              <Skeleton className="mb-8 w-[200px] h-3.5" />
              {/* Skeleton page cards */}
              <div className="space-y-6">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div
                    key={i}
                    className="rounded-lg p-6 bg-card border border-border"
                  >
                    <div className="flex items-center justify-between mb-4">
                      <Skeleton className="w-20 h-5" />
                      <Skeleton className="w-[90px] h-6 rounded-full" />
                    </div>
                    <div className="space-y-3">
                      <Skeleton className="w-full h-3.5" />
                      <Skeleton className="w-[95%] h-3.5" />
                      <Skeleton className="w-[85%] h-3.5" />
                      <Skeleton className="w-[70%] h-3.5" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !notebook) {
    return (
      <div className="flex h-screen overflow-hidden bg-background">
        <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/50 z-40 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}
        <div className="flex-1 flex items-center justify-center px-4">
          <div className="text-center max-w-md">
            <div className="text-destructive-text text-5xl mb-4">✗</div>
            <h2 className="text-2xl font-semibold mb-2">Error</h2>
            <p className="text-muted-foreground mb-6">{error || 'Notebook not found'}</p>
            <Link
              href="/dashboard"
              className={buttonClasses('primary')}
            >
              ← Back to notebooks
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Counts come from the API, not from the pages loaded so far
  const totalPages = notebook.page_counts?.total_pages ?? loadedTotal ?? 0;
  const notSyncedCount = notebook.page_counts?.not_synced_pages ?? 0;

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {/* Overlay for mobile */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <header className="bg-card shadow-sm sticky top-0 z-30 border-b border-border">
          <div className="max-w-full mx-auto px-6 lg:px-8 py-4">
            <div className="flex items-center justify-between gap-4">
              {/* Hamburger menu button for mobile */}
              <button
                aria-label="Open menu"
                onClick={() => setSidebarOpen(!sidebarOpen)}
                className="lg:hidden p-2 hover:bg-muted rounded-lg"
              >
                <Menu className="w-5 h-5" />
              </button>

              {/* Breadcrumb navigation */}
              <div className="flex items-center gap-2 flex-1 text-body-sm text-muted-foreground">
                <Link href="/dashboard" className="hover:text-primary transition-colors">
                  All Notebooks
                </Link>
                <ChevronRight className="w-4 h-4" />
                <span className="truncate text-foreground font-medium">
                  {notebook.visible_name || notebook.title || 'Untitled'}
                </span>
              </div>

              <div className="flex items-center space-x-4">
                {/* Quota Display */}
                <QuotaDisplay variant="compact" />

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

        {/* Main content */}
        <main ref={setScrollRoot} className="flex-1 overflow-y-auto px-6 lg:px-8 py-8">
          <div className="max-w-4xl mx-auto">
            {/* Notebook header with metadata and actions */}
            <div className="mb-8">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-4">
                <h1 className="font-semibold text-foreground m-0 text-[2.25rem]">
                  {notebook.visible_name || notebook.title || 'Untitled'}
                </h1>
                {/* In-notebook search */}
                <div className="relative w-full md:w-64">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <input
                    type="text"
                    placeholder="Search in this notebook..."
                    value={notebookSearchQuery}
                    onChange={(e) => {
                      setNotebookSearchQuery(e.target.value);
                      handleNotebookSearch(e.target.value);
                    }}
                    className="w-full pl-9 pr-8 py-2 rounded-lg border border-border text-body-sm bg-card text-foreground"
                  />
                  {notebookSearchLoading && (
                    <Loader2
                      className="absolute right-8 top-1/2 transform -translate-y-1/2 w-4 h-4 animate-spin text-primary"
                    />
                  )}
                  {notebookSearchQuery && (
                    <button
                      aria-label="Clear search"
                      onClick={clearNotebookSearch}
                      className="absolute right-2 top-1/2 transform -translate-y-1/2 text-muted-foreground"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Metadata row */}
              <div className="flex flex-wrap items-center gap-6 mb-4 text-body-sm text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4" />
                  <span>
                    Created {notebook.created_at ? new Date(notebook.created_at).toLocaleDateString('en-US', {
                      year: 'numeric', month: 'short', day: 'numeric'
                    }) : 'Unknown'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4" />
                  <span>
                    Last synced {notebook.last_synced_at ? new Date(notebook.last_synced_at).toLocaleDateString('en-US', {
                      year: 'numeric', month: 'short', day: 'numeric'
                    }) : 'Never'}
                  </span>
                </div>
                <span>
                  <strong>{totalPages}</strong> {totalPages === 1 ? 'page' : 'pages'}
                </span>
                <span>
                  <strong className="capitalize">{notebook.document_type}</strong>
                </span>
              </div>

              {/* Action buttons */}
              <div className="flex gap-3">
                <div className="relative" data-export-menu>
                  <Button
                    variant="primary"
                    onClick={() => setExportMenuOpen(!exportMenuOpen)}
                    disabled={exporting}
                  >
                    {exporting ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-current"></div>
                        Exporting...
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        Export
                        <ChevronDown className="w-4 h-4" />
                      </>
                    )}
                  </Button>

                  {/* Dropdown menu */}
                  {exportMenuOpen && !exporting && (
                    <div className="absolute top-full left-0 mt-2 w-56 rounded-lg shadow-lg z-50 bg-card border border-border">
                      <button
                        onClick={() => handleExport('markdown')}
                        className="w-full px-4 py-3 flex items-start gap-3 text-left hover:bg-muted transition-colors rounded-t-lg"
                      >
                        <FileText className="w-5 h-5 mt-0.5 text-primary" />
                        <div>
                          <div className="font-medium text-foreground">Markdown</div>
                          <div className="text-muted-foreground text-caption">OCR text as .md file</div>
                        </div>
                      </button>
                      <button
                        onClick={() => handleExport('pdf')}
                        className="w-full px-4 py-3 flex items-start gap-3 text-left hover:bg-muted transition-colors rounded-b-lg border-t border-border"
                      >
                        <FileDown className="w-5 h-5 mt-0.5 text-primary" />
                        <div>
                          <div className="font-medium text-foreground">PDF</div>
                          <div className="text-muted-foreground text-caption">Combined page PDFs</div>
                        </div>
                      </button>
                    </div>
                  )}
                </div>

                {/* Delete button */}
                <Button
                  onClick={() => setDeleteModalOpen(true)}
                  className="hover:border-terracotta hover:text-primary"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete
                </Button>
              </div>
            </div>

            {/* Sync Progress */}
            <SyncProgress totalPages={totalPages} notSyncedCount={notSyncedCount} />

            {/* In-notebook search results */}
            {isNotebookSearchMode && notebookSearchResults ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-body-sm text-muted-foreground">
                    {notebookSearchResults.total_results > 0 ? (
                      <>{notebookSearchResults.results[0]?.matched_pages.length || 0} matches in this notebook</>
                    ) : (
                      <>No matches found for "{notebookSearchQuery}"</>
                    )}
                  </p>
                  <button
                    onClick={clearNotebookSearch}
                    className="text-body-sm text-primary"
                  >
                    Show all pages
                  </button>
                </div>
                {notebookSearchResults.results[0]?.matched_pages.map((matchedPage) => (
                  <button
                    key={matchedPage.page_id}
                    onClick={() => {
                      clearNotebookSearch();
                      void goToPage(matchedPage.page_number);
                    }}
                    className="block w-full text-left p-4 rounded-lg transition-all hover:border-terracotta bg-card border border-border"
                  >
                    <div className="font-medium text-foreground mb-2">
                      Page {matchedPage.page_number}
                    </div>
                    <div className="text-body-sm text-muted-foreground">
                      {matchedPage.snippet.text}
                    </div>
                  </button>
                ))}
              </div>
            ) : loadedPages.length === 0 && (pagesLoading || hasMorePages) && !pagesError ? (
              /* First window of pages still loading */
              <div className="space-y-6" aria-busy="true">
                {Array.from({ length: 2 }).map((_, i) => (
                  <div
                    key={i}
                    className="rounded-lg p-6 bg-card border border-border"
                  >
                    <Skeleton className="mb-4 w-20 h-5" />
                    <Skeleton className="mb-3 w-full h-3.5" />
                    <Skeleton className="w-[85%] h-3.5" />
                  </div>
                ))}
              </div>
            ) : loadedPages.length === 0 && !pagesError ? (
              <div className="text-center py-12 rounded-lg bg-card border border-border">
                <h3 className="text-xl font-semibold mb-2">
                  No pages found
                </h3>
                <p className="text-muted-foreground">
                  This notebook doesn't have any pages yet.
                </p>
              </div>
            ) : (
              /* Pages (loaded in windows; more load near the end of the list) */
              <div className="space-y-6">
                {loadedPages.map((page) => (
                  <PageCard
                    key={page.id}
                    page={page}
                    getToken={getFreshToken}
                    copied={copiedPageId === page.id}
                    setCopiedPageId={setCopiedPageId}
                    quota={quota}
                    isTargetPage={targetPage === String(page.page_number)}
                    registerRef={registerPageRef}
                  />
                ))}

                {hasMorePages && (
                  <div ref={sentinelRef} className="flex flex-col items-center gap-2 py-4">
                    {pagesError && (
                      <p role="alert" className="text-body-sm text-destructive-text">
                        Could not load more pages: {pagesError}
                      </p>
                    )}
                    <Button
                      onClick={() => void loadMorePages()}
                      disabled={pagesLoading}
                    >
                      {pagesLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                      {pagesLoading ? 'Loading pages...' : pagesError ? 'Retry' : 'Load more pages'}
                    </Button>
                    <p className="text-muted-foreground text-caption" aria-live="polite">
                      Showing {loadedPages.length} of {totalPages} pages
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Quota Exceeded Modal */}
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
        title={
          <>
            <span className="w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-4 bg-destructive-light">
              <svg className="w-6 h-6 text-destructive-text" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </span>
            Export Failed
          </>
        }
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
        notebook={notebook ? {
          id: notebook.id,
          visible_name: notebook.visible_name || notebook.title || 'Untitled',
          page_count: totalPages,
        } : null}
        hasNotion={hasNotion}
        getToken={getToken}
        onDeleted={() => router.push('/dashboard')}
      />
    </div>
  );
}

// Loading fallback for Suspense
function NotebookLoading() {
  return (
    <div className="flex h-screen items-center justify-center bg-background">
      <div className="text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 mx-auto border-terracotta"></div>
        <p className="mt-4 text-muted-foreground">Loading notebook...</p>
      </div>
    </div>
  );
}

// Wrap in Suspense for useSearchParams
export default function NotebookPage() {
  return (
    <Suspense fallback={<NotebookLoading />}>
      <NotebookPageContent />
    </Suspense>
  );
}
