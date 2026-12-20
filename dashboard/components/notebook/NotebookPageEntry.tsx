'use client';

import { memo } from 'react';
import type { Page } from '@/lib/api';
import { pageHeading } from '@/lib/pageMeta';
import { PageBody } from '@/components/notebook/PageBody';

export interface NotebookPageEntryProps {
  page: Page;
  /** Fetches the page's PDF; called once, the first time "Original page" is used. */
  loadPdf: (pageId: number) => Promise<Blob>;
}

function PageHeading({ page }: { page: Page }) {
  const { title, folio } = pageHeading(page);
  return (
    <>
      <h2 className="font-display text-[17px] font-bold leading-tight text-foreground">{title ?? folio}</h2>
      {title && <p className="mt-0.5 text-sm text-muted-foreground">{folio}</p>}
    </>
  );
}

// Memoised: with incrementally loaded pages, loading more must not re-render
// (and re-parse the markdown of) every entry already on screen.
export const NotebookPageEntry = memo(function NotebookPageEntry({ page, loadPdf }: NotebookPageEntryProps) {
  return (
    <section id={`page-${page.page_number}`} className="scroll-mt-6 max-w-[720px] border-b border-border py-7">
      <PageHeading page={page} />
      <PageBody page={page} loadPdf={loadPdf} headingLevel={2} />
    </section>
  );
});
