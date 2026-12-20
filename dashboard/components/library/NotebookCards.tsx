'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import type { NotebookTreeNode } from '@/lib/api';
import { formatNotebookDate, notebookDate, notebookState, visibleNotebooks, type DateGroup } from '@/lib/library';
import { cn } from '@/lib/cn';
import { cardLead } from '@/lib/pageMeta';
import { SentTo } from '@/components/SentTo';
import { trackEvent } from '@/lib/analytics';
import { useResetDate } from '@/lib/quota-context';

export interface LibraryViewProps {
  groups: DateGroup[];
  /** Shows a delete control on each notebook when given. */
  onDelete?: (notebook: NotebookTreeNode) => void;
  /** Name of the folder being filtered, for the empty message. */
  folderName?: string;
}

export function LibraryEmpty({ folderName }: { folderName?: string }) {
  return (
    <p className="py-10 text-muted-foreground">
      {folderName ? `No notebooks in ${folderName}.` : 'Nothing here yet. Notebooks appear once the Mac app has synced them.'}
    </p>
  );
}

/** Date heading with its count, used by Cards and List. */
export function GroupHeading({ label, count }: { label: string; count: number }) {
  return (
    <h2 className="mb-3 flex items-baseline gap-2.5 font-display text-[15px] font-medium text-muted-foreground">
      {label}
      <span className="font-sans text-[13.5px] font-normal tabular-nums">{count}</span>
    </h2>
  );
}

export function ShowAll({ count, label, onClick }: { count: number; label: string; onClick: () => void }) {
  return (
    <p className="mt-4 text-[14.5px]">
      <button type="button" onClick={onClick} className="underline underline-offset-4 hover:text-muted-foreground">
        {`Show all ${count} in ${label.toLowerCase()}`}
      </button>
    </p>
  );
}

/**
 * The notebook name as a link. Its `after:` layer stretches over the whole card or row
 * (the article is `relative`), so the entire item is the link target.
 */
export function NotebookLink({ id, name }: { id: number; name: string }) {
  return (
    <Link
      href={`/notebooks/${id}`}
      onClick={() => trackEvent({ name: 'notebook_opened', data: { notebook_id: String(id) } })}
      className="after:absolute after:inset-0"
    >
      {name}
    </Link>
  );
}

export function DeleteButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Delete ${name}`}
      title={`Delete ${name}`}
      onClick={onClick}
      // Above the stretched link; always visible where there is no hover
      className="relative z-10 rounded-full p-1.5 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
    >
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  );
}

export function NotebookCards({ groups, onDelete, folderName }: LibraryViewProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const resetDate = useResetDate();

  if (groups.length === 0) return <LibraryEmpty folderName={folderName} />;

  return (
    <div>
      {groups.map((group) => {
        const shown = visibleNotebooks(group.notebooks, expanded.has(group.label));
        return (
          <section key={group.label} className="mt-10 first:mt-0">
            <GroupHeading label={group.label} count={group.notebooks.length} />
            <div className="grid grid-cols-[repeat(auto-fill,minmax(212px,1fr))] gap-3">
              {shown.map((n) => {
                const state = notebookState(n.sync_progress, resetDate);
                const lead = cardLead(n);
                return (
                  <article
                    key={n.notebook_uuid}
                    className="group relative flex flex-col rounded-[10px] border border-border bg-card px-4 pb-3.5 pt-3.5 hover:border-foreground focus-within:border-foreground"
                  >
                    <h3 className="mb-1.5 overflow-hidden text-ellipsis whitespace-nowrap font-display text-[17px] font-bold leading-tight tracking-tight">
                      <NotebookLink id={n.id} name={n.visible_name} />
                    </h3>
                    {(lead.title || lead.text) && (
                      <p className="line-clamp-3 text-[13.5px] leading-[1.45] text-muted-foreground">
                        {lead.title && <b className="mr-[7px] font-semibold text-foreground">{lead.title}</b>}
                        {lead.text}
                      </p>
                    )}
                    {state && (
                      <p className={cn('mt-1.5 text-[13px]', state.tone === 'wait' ? 'text-status-wait' : 'text-muted-foreground')}>
                        {state.text}
                      </p>
                    )}
                    <div className="mt-auto flex items-center justify-between gap-2.5 pt-2.5 text-[13px] text-muted-foreground">
                      <span className="flex min-w-0 text-[13px]">
                        <SentTo names={n.destinations} variant="short" />
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {formatNotebookDate(notebookDate(n))}
                        {onDelete && <DeleteButton name={n.visible_name} onClick={() => onDelete(n)} />}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
            {shown.length < group.notebooks.length && (
              <ShowAll
                count={group.notebooks.length}
                label={group.label}
                onClick={() => setExpanded((prev) => new Set(prev).add(group.label))}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
