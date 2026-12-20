'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { SearchResult } from '@/lib/api';
import { folderOf, NAME_LIST_CAP } from '@/lib/searchView';
import { Marked, markQuery } from './SearchHit';

export interface NameMatchesProps {
  results: SearchResult[];
  query: string;
  /** True when page matches are shown above: the list then needs its own heading. */
  withHeading: boolean;
}

export function NameMatches({ results, query, withHeading }: NameMatchesProps) {
  const [all, setAll] = useState(false);
  if (results.length === 0) return <></>;
  const shown = all ? results : results.slice(0, NAME_LIST_CAP);

  return (
    <section>
      {withHeading && (
        <h3 className="mb-2.5 mt-9 text-base font-bold text-foreground">
          Notebooks with “{query}” in the name{' '}
          <span className="text-sm font-normal text-muted-foreground">{results.length}</span>
        </h3>
      )}
      <div data-testid="name-matches" className="border-t border-border">
        {shown.map((r) => (
          <Link
            key={r.notebook_id}
            href={`/notebooks/${r.notebook_id}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-4 border-b border-border px-1 py-2.5 text-sm text-muted-foreground hover:bg-secondary sm:grid-cols-[minmax(0,1fr)_240px]"
          >
            <b className="font-display text-base font-bold leading-[1.2] text-foreground">
              <Marked segments={markQuery(r.visible_name, query)} />
            </b>
            <span className="truncate text-right">{folderOf(r.full_path)}</span>
          </Link>
        ))}
      </div>
      {!all && results.length > NAME_LIST_CAP && (
        <p className="mt-3">
          <button type="button" onClick={() => setAll(true)} className="text-sm text-foreground underline underline-offset-4">
            Show all {results.length}
          </button>
        </p>
      )}
    </section>
  );
}
