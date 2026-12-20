'use client';

import { Children, createElement, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import type { Page } from '@/lib/api';
import { pageState } from '@/lib/pageState';
import { useObjectUrl } from '@/lib/useObjectUrl';
import { cn } from '@/lib/cn';
import { SentTo } from '@/components/SentTo';
import { transcriptForDisplay } from '@/lib/markdownText';
import { useResetDate } from '@/lib/quota-context';

export interface PageBodyProps {
  page: Pick<Page, 'id' | 'ocr_status' | 'ocr_text'> & {
    /** The page's derived title; a first transcript line that repeats it is not shown again. */
    title?: string | null;
    sent_to?: string[] | null;
    page_number?: number;
    /** A notebook page's PDF key; the original is offered only when set. */
    pdf_s3_key?: string | null;
    /** The Stream's flag for the same thing. */
    has_pdf?: boolean;
  };
  /** Today, for the year shown (or not) in a waiting page's reset date. */
  now?: Date;
  /** Fetches the page's PDF; called once, the first time "Original page" is used. Without it no original is offered. */
  loadPdf?: (pageId: number) => Promise<Blob>;
  /** Level of the heading the body sits under (Stream entry 3, Stream sub-page 4, notebook page 2). */
  headingLevel?: number;
}

const TASK_RE = /^\[( |x|X)\]\s+/;

/**
 * A markdown task item (`- [ ] text`, `- [x] text`) is a read-only checkbox labelled by its
 * text, without the bullet; any other list item renders as usual.
 */
function TranscriptListItem({ children }: { children?: ReactNode }) {
  const parts = Children.toArray(children);
  const first = parts[0];
  const match = typeof first === 'string' ? TASK_RE.exec(first) : null;
  if (!match) return <li>{children}</li>;
  const label = [(first as string).slice(match[0].length), ...parts.slice(1)];
  return (
    <li className="list-none pl-0">
      <label className="inline-flex items-start gap-2">
        <input type="checkbox" disabled checked={match[1] !== ' '} readOnly className="mt-[0.4em] accent-foreground" />
        <span>{label}</span>
      </label>
    </li>
  );
}

/**
 * Markdown headings inside a transcript are modest text below the entry's own heading, never an
 * h1 or h2: `#` a strong line slightly larger than the body, lower levels strong body text.
 */
function transcriptHeadings(entryLevel: number): Components {
  const heading = (depth: number) =>
    function TranscriptHeading({ children }: { children?: ReactNode }) {
      const level = Math.min(6, Math.max(3, entryLevel + depth));
      const className = depth === 1
        ? 'mb-1 mt-5 font-sans text-xl font-semibold leading-snug text-foreground'
        : 'mb-1 mt-4 font-sans text-lg font-semibold leading-snug text-foreground';
      return createElement(`h${level}`, { className }, children);
    };
  return {
    li: TranscriptListItem,
    h1: heading(1),
    h2: heading(2),
    h3: heading(3),
    h4: heading(3),
    h5: heading(3),
    h6: heading(3),
  };
}

const action = 'text-sm underline underline-offset-4 hover:text-muted-foreground disabled:no-underline';

function CopyButton({ source }: { source: string }) {
  const [label, setLabel] = useState<'Copy as Markdown' | 'Copied' | 'Couldn’t copy'>('Copy as Markdown');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    let next: 'Copied' | 'Couldn’t copy' = 'Copied';
    try {
      await navigator.clipboard.writeText(source);
    } catch (error) {
      console.error('Error copying the page:', error);
      next = 'Couldn’t copy';
    }
    setLabel(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLabel('Copy as Markdown'), 2000);
  };

  return (
    <button type="button" onClick={copy} className={cn(action, 'sm:ml-auto')}>
      {label}
    </button>
  );
}

/**
 * Everything under a page's heading: the transcript (or the line that stands in for it),
 * where it was sent, the actions and the original page. Shared by the notebook and the Stream.
 */
export const PageBody = memo(function PageBody({ page, loadPdf, now, headingLevel = 3 }: PageBodyProps) {
  const state = pageState(page, useResetDate(now));
  const [showPdf, setShowPdf] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  const [pdfUrl, setPdfBlob] = useObjectUrl();
  const requested = useRef(false);

  const canShowOriginal = !!loadPdf && state.kind !== 'unsynced' && (page.has_pdf ?? !!page.pdf_s3_key);

  const toggleOriginal = useCallback(async () => {
    if (showPdf) {
      setShowPdf(false);
      return;
    }
    setShowPdf(true);
    if (requested.current || !loadPdf) return;
    requested.current = true;
    setLoadingPdf(true);
    setPdfError(false);
    try {
      setPdfBlob(await loadPdf(page.id));
    } catch (error) {
      console.error('Error loading PDF:', error);
      requested.current = false;
      setPdfError(true);
    } finally {
      setLoadingPdf(false);
    }
  }, [showPdf, loadPdf, page.id, setPdfBlob]);

  // The stored text is what is copied; the screen drops a fence and a repeated title line
  const markdown = page.ocr_text ?? '';
  const shown = transcriptForDisplay(markdown, page.title);
  const components = useMemo(() => transcriptHeadings(headingLevel), [headingLevel]);

  return (
    <>
      {state.kind === 'text' ? (
        <div className="prose prose-lg mt-3 max-w-none text-foreground prose-p:text-foreground prose-ul:text-foreground prose-ol:text-foreground prose-li:text-foreground prose-strong:text-foreground prose-a:text-foreground">
          <ReactMarkdown components={components}>{shown.replace(/\n/g, '  \n')}</ReactMarkdown>
        </div>
      ) : (
        <p className={cn('mt-1 text-sm', state.kind === 'busy' || state.kind === 'failed' ? 'text-status-wait' : 'text-muted-foreground')}>
          {state.line}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-foreground empty:hidden">
        {state.kind === 'text' && (
          <>
            <SentTo variant="line" names={page.sent_to ?? []} />
            <CopyButton source={markdown} />
          </>
        )}
        {canShowOriginal && (
          <button type="button" onClick={toggleOriginal} className={action}>
            {showPdf ? 'Hide original page' : 'Original page'}
          </button>
        )}
      </div>

      {showPdf && (
        <div className="mt-4">
          {loadingPdf ? (
            <p className="text-sm text-muted-foreground" role="status">Loading the original page</p>
          ) : pdfUrl ? (
            <iframe
              src={pdfUrl}
              title={page.page_number ? `Original of page ${page.page_number}` : 'Original page'}
              className="h-[800px] w-full rounded-control border border-border"
            />
          ) : pdfError ? (
            <p className="text-sm text-status-wait" role="alert">The original page couldn’t be loaded</p>
          ) : null}
        </div>
      )}
    </>
  );
});
