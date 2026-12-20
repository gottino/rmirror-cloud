'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Page } from '@/lib/api';
import { pageState } from '@/lib/pageState';
import { useObjectUrl } from '@/lib/useObjectUrl';
import { cn } from '@/lib/cn';
import { pageHeading } from '@/lib/pageMeta';
import { SentTo } from '@/components/SentTo';

export interface NotebookPageEntryProps {
  page: Page;
  /** Fetches the page's PDF; called once, the first time "Original page" is used. */
  loadPdf: (pageId: number) => Promise<Blob>;
}

const action = 'text-sm underline underline-offset-4 hover:text-muted-foreground disabled:no-underline';

function PageHeading({ page }: { page: Page }) {
  const { title, folio } = pageHeading(page);
  return (
    <>
      <h2 className="font-display text-[17px] font-bold leading-tight text-foreground">{title ?? folio}</h2>
      {title && <p className="mt-0.5 text-sm text-muted-foreground">{folio}</p>}
    </>
  );
}

function CopyButton({ source }: { source: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source);
    } catch (error) {
      console.error('Error copying the page:', error);
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button type="button" onClick={copy} className={action}>
      {copied ? 'Copied' : 'Copy as Markdown'}
    </button>
  );
}

// Memoised: with incrementally loaded pages, loading more must not re-render
// (and re-parse the markdown of) every entry already on screen.
export const NotebookPageEntry = memo(function NotebookPageEntry({ page, loadPdf }: NotebookPageEntryProps) {
  const state = pageState(page);
  const [showPdf, setShowPdf] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  const [pdfUrl, setPdfBlob] = useObjectUrl();
  const requested = useRef(false);

  const canShowOriginal = state.kind !== 'unsynced' && !!page.pdf_s3_key;

  const toggleOriginal = useCallback(async () => {
    if (showPdf) {
      setShowPdf(false);
      return;
    }
    setShowPdf(true);
    if (requested.current) return;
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
    <section id={`page-${page.page_number}`} className="scroll-mt-6 max-w-[720px] border-b border-border py-7">
      <PageHeading page={page} />

      {state.kind === 'text' ? (
        <div className="prose prose-lg mt-3 max-w-none text-foreground prose-headings:font-display prose-headings:text-foreground prose-p:text-foreground prose-ul:text-foreground prose-ol:text-foreground prose-li:text-foreground prose-strong:text-foreground prose-a:text-foreground">
          <ReactMarkdown>{markdown.replace(/^```\w*\n?/, '').replace(/\n?```$/, '').replace(/\n/g, '  \n')}</ReactMarkdown>
        </div>
      ) : (
        <p className={cn('mt-1 text-sm', state.kind === 'busy' || state.kind === 'failed' ? 'text-status-wait' : 'text-muted-foreground')}>
          {state.line}
        </p>
      )}

      <PageFooter>
        {state.kind === 'text' && (
          <>
            <SentTo variant="line" names={page.sent_to} />
            <CopyButton source={markdown} />
          </>
        )}
        {canShowOriginal && (
          <button type="button" onClick={toggleOriginal} className={action}>
            {showPdf ? 'Hide original page' : 'Original page'}
          </button>
        )}
      </PageFooter>

      {showPdf && (
        <div className="mt-4">
          {loadingPdf ? (
            <p className="text-sm text-muted-foreground" role="status">Loading the original page</p>
          ) : pdfUrl ? (
            <iframe src={pdfUrl} title={`Original of page ${page.page_number}`} className="h-[800px] w-full rounded-control border border-border" />
          ) : pdfError ? (
            <p className="text-sm text-status-wait" role="alert">The original page couldn’t be loaded</p>
          ) : null}
        </div>
      )}
    </section>
  );
});

// The row under a page's content: where it was sent, then the page's actions.
function PageFooter({ children }: { children: React.ReactNode }) {
  return <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-foreground empty:hidden">{children}</div>;
}
