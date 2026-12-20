'use client';

import Link from 'next/link';
import type { RecentPage } from '@/lib/api';
import { PageBody } from '@/components/notebook/PageBody';
import { pageHeading, formatWrittenOn } from '@/lib/pageMeta';
import { pageState } from '@/lib/pageState';
import { entryHeading, timeOfDay, type StreamRun } from '@/lib/stream';
import { cn } from '@/lib/cn';

export interface StreamEntryProps {
  run: StreamRun;
  now?: Date;
  /** Fetches a page's PDF; without it the entries offer no original page. */
  loadPdf?: (pageId: number) => Promise<Blob>;
}

const isText = (page: RecentPage, now: Date) => pageState(page, now).kind === 'text';

function SubPage({ page, now, first, loadPdf }: { page: RecentPage; now: Date; first: boolean; loadPdf?: StreamEntryProps['loadPdf'] }) {
  const { title, folio } = pageHeading(page, now);
  return (
    <section className={cn('pt-3', !first && 'mt-3.5 border-t border-border')}>
      <h4 className="flex items-baseline gap-[9px] text-[15.5px] font-semibold leading-snug text-foreground">
        {title ?? folio}
        {title && page.written_on && (
          <span className="text-sm font-normal text-muted-foreground">{formatWrittenOn(page.written_on, now)}</span>
        )}
      </h4>
      <PageBody page={page} loadPdf={loadPdf} now={now} headingLevel={4} />
    </section>
  );
}

export function StreamEntry({ run, now = new Date(), loadPdf }: StreamEntryProps) {
  const first = run.pages[0];
  const { notebook, title, meta } = entryHeading(run, now);
  const quiet = run.pages.every((p) => !isText(p, now));

  return (
    <article
      className={cn(
        'block border-b border-border sm:grid sm:grid-cols-[64px_minmax(0,1fr)]',
        quiet ? 'py-4 sm:pb-[18px]' : 'pb-[22px] pt-[18px] sm:pb-[26px] sm:pt-[22px]',
      )}
    >
      <time dateTime={first.arrived_at} className="float-right text-sm tabular-nums text-muted-foreground sm:float-none sm:pt-1">
        {timeOfDay(first.arrived_at)}
      </time>
      <div className="min-w-0">
        <h3 className="mb-2 flex flex-wrap items-baseline gap-x-[9px] gap-y-1 font-display text-[20px] font-bold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[21px]">
          <Link
            href={`/notebooks/${run.notebookId}?page=${first.page_number}`}
            className={cn('hover:underline hover:underline-offset-4', title ? 'font-medium text-muted-foreground' : 'text-foreground')}
          >
            {notebook}
          </Link>
          {' '}
          {title && (
            <>
              <i aria-hidden="true" className="font-medium not-italic text-muted-foreground">·</i>
              {' '}
              <b>{title}</b>
              {' '}
            </>
          )}
          {meta && <span className="text-[14.5px] font-normal tracking-normal text-muted-foreground">{meta}</span>}
        </h3>
        {run.pages.length === 1 ? (
          <PageBody page={first} loadPdf={loadPdf} now={now} headingLevel={3} />
        ) : (
          run.pages.map((page, i) => <SubPage key={page.id} page={page} now={now} first={i === 0} loadPdf={loadPdf} />)
        )}
      </div>
    </article>
  );
}
