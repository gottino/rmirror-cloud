'use client';

import { useMemo } from 'react';
import type { SearchResult } from '@/lib/api';
import { RANGES, searchLead, splitResults, type SearchRange } from '@/lib/searchView';
import { cn } from '@/lib/cn';
import { SearchHit } from './SearchHit';
import { NameMatches } from './NameMatches';

export interface SearchViewProps {
  results: SearchResult[];
  hasMore: boolean;
  query: string;
  folderName: string | null;
  range: SearchRange;
  loadingMore: boolean;
  onRange: (range: SearchRange) => void;
  onClear: () => void;
  /** Clears the folder filter only. */
  onSearchAllNotebooks: () => void;
  onLoadMore: () => void;
  now?: Date;
}

const quietButton =
  'rounded-md border border-border px-3.5 py-2 text-sm text-foreground hover:bg-secondary';

export function SearchView({
  results,
  hasMore,
  query,
  folderName,
  range,
  loadingMore,
  onRange,
  onClear,
  onSearchAllNotebooks,
  onLoadMore,
  now,
}: SearchViewProps) {
  const lead = useMemo(
    () => searchLead({ results, hasMore, query, folderName, range }),
    [results, hasMore, query, folderName, range],
  );
  const { withPages, nameOnly } = useMemo(() => splitResults(results), [results]);

  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-x-4 border-b border-border sm:mb-[34px] sm:gap-x-[26px]">
        <div role="tablist" aria-label="When" className="flex flex-wrap gap-x-4 sm:gap-x-[26px]">
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              role="tab"
              aria-selected={range === r.key}
              onClick={() => onRange(r.key)}
              className={cn(
                '-mb-px border-b-2 pb-2.5 font-display text-[15px] font-medium leading-none sm:text-base',
                range === r.key ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground',
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClear}
          className="order-first mb-3.5 w-full text-left text-sm text-foreground underline underline-offset-4 sm:order-none sm:mb-0 sm:ml-auto sm:w-auto sm:pb-2.5"
        >
          Clear search
        </button>
      </div>

      <div className="mb-2">
        <h1 className="mb-2 font-display text-[32px] font-bold leading-none tracking-[-0.035em] text-foreground sm:text-[44px]">
          {lead.headline}
        </h1>
        <p className="mb-2 text-base text-muted-foreground sm:text-lg">{lead.line}</p>
      </div>

      {lead.empty && (folderName || range !== 'any') && (
        <div className="mt-2.5 flex flex-wrap gap-2.5">
          {folderName && (
            <button type="button" onClick={onSearchAllNotebooks} className={quietButton}>
              Search all notebooks
            </button>
          )}
          {range !== 'any' && (
            <button type="button" onClick={() => onRange('any')} className={quietButton}>
              Search any time
            </button>
          )}
        </div>
      )}

      {withPages.map((r) => (
        <SearchHit key={r.notebook_id} result={r} query={query} now={now} />
      ))}

      <NameMatches key={query} results={nameOnly} query={query} withHeading={withPages.length > 0} />

      {hasMore && (
        <p className="mt-6">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="text-sm text-foreground underline underline-offset-4 disabled:opacity-60"
          >
            {loadingMore ? 'Loading…' : 'Show more results'}
          </button>
        </p>
      )}
    </div>
  );
}
