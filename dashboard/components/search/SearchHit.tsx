import Link from 'next/link';
import type { SearchResult } from '@/lib/api';
import { findRanges, folderOf, markRanges, PAGES_PER_HIT, type Segment } from '@/lib/searchView';
import { formatWrittenOn } from '@/lib/pageMeta';
import { stripSnippet } from '@/lib/markdownText';

/** Text with its marked segments in <mark>; never HTML. */
export function Marked({ segments }: { segments: Segment[] }) {
  return (
    <>
      {segments.map((s, i) =>
        s.mark ? (
          <mark key={i} className="rounded-[3px] bg-secondary px-0.5 font-semibold text-foreground">
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}

/** A snippet without markdown markers, its highlights moved with the text. */
export function Snippet({ snippet }: { snippet: { text: string; highlights: [number, number][] } }) {
  const plain = stripSnippet(snippet);
  return <Marked segments={markRanges(plain.text, plain.highlights)} />;
}

export const markQuery = (text: string, query: string) => markRanges(text, findRanges(text, query));

export interface SearchHitProps {
  result: SearchResult;
  query: string;
  now?: Date;
}

export function SearchHit({ result, query, now = new Date() }: SearchHitProps) {
  const { notebook_id: id, visible_name: name, matched_pages: pages, total_matched_pages: total } = result;
  const folder = folderOf(result.full_path);
  const count = `${total} matching ${total === 1 ? 'page' : 'pages'}`;

  return (
    <article className="border-b border-border pb-[22px] pt-5">
      <h2 className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 font-display text-[21px] font-bold leading-[1.2] tracking-[-0.02em] text-foreground">
        <Link href={`/notebooks/${id}`} className="hover:underline hover:underline-offset-4">
          <Marked segments={markQuery(name, query)} />
        </Link>
        <span className="min-w-0 max-w-full break-words font-sans text-[14.5px] font-normal tracking-normal text-muted-foreground">
          {[folder, count].filter(Boolean).join(' / ')}
        </span>
      </h2>
      {pages.slice(0, PAGES_PER_HIT).map((p) => (
        <Link
          key={p.page_id}
          href={`/notebooks/${id}?page=${p.page_number}`}
          className="group block w-full max-w-[720px] pt-2.5 text-left"
        >
          <b className="block text-[15px] font-semibold leading-[1.3] text-foreground">
            {p.title ? (
              <>
                <Marked segments={markQuery(p.title, query)} />
                {p.written_on && (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">{formatWrittenOn(p.written_on, now)}</span>
                )}
              </>
            ) : (
              `Page ${p.page_number}`
            )}
          </b>
          <p className="text-[15.5px] leading-normal text-muted-foreground group-hover:text-foreground">
            <Snippet snippet={p.snippet} />
          </p>
        </Link>
      ))}
      {total > Math.min(pages.length, PAGES_PER_HIT) && (
        <Link href={`/notebooks/${id}`} className="mt-2.5 inline-block text-[14.5px] text-foreground underline underline-offset-4">
          All {total} matching pages in {name}
        </Link>
      )}
    </article>
  );
}
