'use client';

import Link from 'next/link';
import { BookOpen, FileText, ChevronRight, Search } from 'lucide-react';
import type { SearchResult, SearchSnippet, MatchedPage } from '@/lib/api';
import { Button, CardInset } from '@/components/ui';
import { cn } from '@/lib/cn';

interface SearchResultsProps {
  results: SearchResult[];
  query: string;
  totalResults: number;
  hasMore: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  onClear?: () => void;
}

function HighlightedText({ snippet }: { snippet: SearchSnippet }) {
  const { text, highlights } = snippet;
  if (!highlights || highlights.length === 0) return <span>{text}</span>;

  const parts: JSX.Element[] = [];
  let lastIndex = 0;

  // Sort highlights by start position to handle them in order
  const sortedHighlights = [...highlights].sort((a, b) => a[0] - b[0]);

  sortedHighlights.forEach(([start, end], i) => {
    // Add text before highlight
    if (start > lastIndex) {
      parts.push(<span key={`t-${i}`}>{text.slice(lastIndex, start)}</span>);
    }
    // Add highlighted text
    parts.push(
      <mark
        key={`h-${i}`}
        className="text-primary bg-terracotta-highlight px-0.5 rounded-sm"
      >
        {text.slice(start, end)}
      </mark>
    );
    lastIndex = end;
  });

  // Add remaining text after last highlight
  if (lastIndex < text.length) {
    parts.push(<span key="end">{text.slice(lastIndex)}</span>);
  }

  return <>{parts}</>;
}

function MatchedPageItem({ page, notebookId }: { page: MatchedPage; notebookId: number }) {
  return (
    <Link
      href={`/notebooks/${notebookId}?page=${page.page_number}`}
      className="flex items-start gap-3 p-3 rounded-lg transition-all hover:bg-muted group border-l-2 border-border hover:border-terracotta"
    >
      <FileText
        className="w-4 h-4 flex-shrink-0 mt-0.5 text-muted-foreground"
      />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span
            className="text-caption font-medium text-muted-foreground"
          >
            Page {page.page_number}
          </span>
        </div>
        <p
          className="text-body-sm text-foreground m-0"
        >
          <HighlightedText snippet={page.snippet} />
        </p>
      </div>
      <ChevronRight
        className="w-4 h-4 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground"
      />
    </Link>
  );
}

function SearchResultCard({ result }: { result: SearchResult }) {
  const hasMatchedPages = result.matched_pages && result.matched_pages.length > 0;

  return (
    <div className="rounded-lg overflow-hidden bg-card border border-border shadow-card">
      {/* Notebook header */}
      <Link
        href={`/notebooks/${result.notebook_id}`}
        className={cn('flex items-center gap-3 p-4 transition-all hover:bg-muted group', hasMatchedPages && 'border-b border-border')}
      >
        <BookOpen
          className="w-5 h-5 flex-shrink-0 text-primary"
        />
        <div className="flex-1 min-w-0">
          <h3
            className="group-hover:text-primary transition-colors font-semibold text-foreground m-0 overflow-hidden text-ellipsis whitespace-nowrap text-[1em]"
          >
            {result.visible_name}
          </h3>
          {result.full_path && (
            <p
              className="text-caption text-muted-foreground mt-1 mb-0"
            >
              {result.full_path}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {result.name_match && (
            <span
              className="text-caption font-medium text-primary bg-terracotta-light px-1.5 py-0.5 rounded"
            >
              Name match
            </span>
          )}
          {result.total_matched_pages > 0 && (
            <span
              className="text-caption text-muted-foreground"
            >
              {result.total_matched_pages} page{result.total_matched_pages !== 1 ? 's' : ''}
            </span>
          )}
          <ChevronRight
            className="w-5 h-5 text-muted-foreground"
          />
        </div>
      </Link>

      {/* Matched pages */}
      {hasMatchedPages && (
        <div className="p-2 space-y-1">
          {result.matched_pages.map((page) => (
            <MatchedPageItem
              key={page.page_id}
              page={page}
              notebookId={result.notebook_id}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function SearchResults({
  results,
  query,
  totalResults,
  hasMore,
  onLoadMore,
  loadingMore,
  onClear
}: SearchResultsProps) {
  if (results.length === 0) {
    return (
      <div className="text-center py-12 rounded-lg bg-card border border-border">
        <Search
          className="w-16 h-16 mx-auto mb-4 text-muted-foreground opacity-50"
        />
        <h3
          className="text-xl font-semibold mb-2 text-foreground"
        >
          No results found
        </h3>
        <p className="text-muted-foreground mb-6">
          No notebooks or pages match &quot;{query}&quot;
        </p>

        {/* Search tips */}
        <CardInset className="inline-block text-left mx-auto max-w-xs">
          <p className="text-caption font-semibold text-foreground mb-2">
            Search tips
          </p>
          <ul className="text-caption text-muted-foreground m-0 pl-5">
            <li>Search works across notebook names and OCR text</li>
            <li>Try shorter or more general terms</li>
            <li>Check spelling of your search query</li>
          </ul>
        </CardInset>

        {onClear && (
          <div className="mt-4">
            <Button variant="secondary" onClick={onClear}>
              Clear search
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {/* Results header */}
      <div className="mb-4">
        <p className="text-body-sm text-muted-foreground">
          {totalResults} result{totalResults !== 1 ? 's' : ''} for &quot;{query}&quot;
        </p>
      </div>

      {/* Results list */}
      <div className="space-y-4">
        {results.map((result) => (
          <SearchResultCard key={result.notebook_id} result={result} />
        ))}
      </div>

      {/* Load more button */}
      {hasMore && onLoadMore && (
        <div className="mt-6 text-center">
          <Button variant="secondary" onClick={onLoadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading...' : 'Load more results'}
          </Button>
        </div>
      )}
    </div>
  );
}
