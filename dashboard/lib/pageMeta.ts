import type { NotebookTreeNode, Page } from '@/lib/api';
import { plainExcerpt } from '@/lib/library';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '16 Nov'; '16 Nov 2025' when the year is not now's year. Splits the string; never new Date(iso). */
export function formatWrittenOn(isoDate: string, now: Date = new Date()): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const text = `${day} ${MONTHS[month - 1]}`;
  return year === now.getFullYear() ? text : `${text} ${year}`;
}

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
