'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Page } from '@/lib/api';
import { pageState } from '@/lib/pageState';
import { useObjectUrl } from '@/lib/useObjectUrl';
import { cn } from '@/lib/cn';
import { SentTo } from '@/components/SentTo';

export interface PageBodyProps {
  page: Pick<Page, 'id' | 'ocr_status' | 'ocr_text'> & {
    sent_to?: string[] | null;
    page_number?: number;
    /** A notebook page's PDF key; the original is offered only when set. */
    pdf_s3_key?: string | null;
    /** The Stream's flag for the same thing. */
    has_pdf?: boolean;
  };
  /** For the month named in a waiting page's line. */
  now?: Date;
  /** Fetches the page's PDF; called once, the first time "Original page" is used. Without it no original is offered. */
  loadPdf?: (pageId: number) => Promise<Blob>;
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
export const PageBody = memo(function PageBody({ page, loadPdf, now }: PageBodyProps) {
  const state = pageState(page, now);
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

  const markdown = page.ocr_text ?? '';

  return (
    <>
      {state.kind === 'text' ? (
        <div className="prose prose-lg mt-3 max-w-none text-foreground prose-headings:font-display prose-headings:text-foreground prose-p:text-foreground prose-ul:text-foreground prose-ol:text-foreground prose-li:text-foreground prose-strong:text-foreground prose-a:text-foreground">
          <ReactMarkdown>{markdown.replace(/^```\w*\n?/, '').replace(/\n?```$/, '').replace(/\n/g, '  \n')}</ReactMarkdown>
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
