import type { NotebookTreeNode, Page } from '@/lib/api';
import { plainExcerpt } from '@/lib/library';
import { formatWrittenOn } from '@/lib/dates';

export { formatWrittenOn };

/** Heading parts for a page: title or null, and the folio line. */
export function pageHeading(
  page: Pick<Page, 'page_number' | 'title' | 'written_on'>,
  now: Date = new Date()
): { title: string | null; folio: string } {
  // The date is only shown beside a title; an untitled page is just its number
  const folio = page.title && page.written_on
    ? `Page ${page.page_number}, dated ${formatWrittenOn(page.written_on, now)}`
    : `Page ${page.page_number}`;
  return { title: page.title || null, folio };
}

/** Bold title and plain excerpt for a card or row; drops a leading repeat of the title from the excerpt. */
export function cardLead(node: Pick<NotebookTreeNode, 'latest_title' | 'preview'>): {
  title: string | null;
  text: string;
} {
  const title = node.latest_title || null;
  let text = plainExcerpt(node.preview);
  if (title && text.startsWith(title) && (text.length === title.length || /\s/.test(text[title.length]))) {
    text = text.slice(title.length).trim();
  }
  return { title, text };
}

/**
 * The page a `?page=` link asks for, in 1..totalPages: 0 or a negative number lands on page 1,
 * a number past the end on the last page. Null for anything that is not a whole number, or an
 * empty notebook, so no window is fetched in vain.
 */
export function targetPageNumber(param: string | null, totalPages: number | null): number | null {
  if (param === null || !/^\s*-?\d+\s*$/.test(param)) return null;
  if (totalPages !== null && totalPages < 1) return null;
  const n = Math.max(1, parseInt(param, 10));
  return totalPages !== null ? Math.min(n, totalPages) : n;
}
