'use client';

import { useState } from 'react';
import { formatNotebookDate, notebookDate, notebookState, visibleNotebooks } from '@/lib/library';
import { cardLead } from '@/lib/pageMeta';
import { SentTo } from '@/components/SentTo';
import { cn } from '@/lib/cn';
import { useResetDate } from '@/lib/quota-context';
import { DeleteButton, GroupHeading, LibraryEmpty, NotebookLink, ShowAll, type LibraryViewProps } from './NotebookCards';

export function NotebookList({ groups, onDelete, folderName }: LibraryViewProps) {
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
            <div className="border-t border-border">
              {shown.map((n) => {
                const state = notebookState(n.sync_progress, resetDate);
                const lead = cardLead(n);
                const pages = n.sync_progress?.total_pages;
                return (
                  <article
                    key={n.notebook_uuid}
                    className="group relative grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-[22px] border-b border-border px-1 py-3 text-sm sm:grid-cols-[190px_minmax(0,1fr)_76px_92px] sm:py-2.5 lg:grid-cols-[190px_minmax(0,1fr)_150px_76px_92px]"
                  >
                    <h3 className="overflow-hidden text-ellipsis whitespace-nowrap font-display text-base font-bold leading-tight tracking-tight group-hover:underline group-hover:underline-offset-4">
                      <NotebookLink id={n.id} name={n.visible_name} />
                    </h3>
                    <p className="hidden overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground sm:block">
                      {lead.title && <b className="mr-[7px] font-semibold text-foreground">{lead.title}</b>}
                      {lead.text}
                    </p>
                    <span className="hidden min-w-0 text-[13px] lg:flex">
                      <SentTo names={n.destinations} variant="short" />
                    </span>
                    <span className="hidden text-right tabular-nums text-muted-foreground sm:block">
                      {pages ? `${pages} ${pages === 1 ? 'page' : 'pages'}` : ''}
                    </span>
                    <span className="flex items-center justify-end gap-2 text-muted-foreground">
                      {formatNotebookDate(notebookDate(n))}
                      {onDelete && <DeleteButton name={n.visible_name} onClick={() => onDelete(n)} />}
                    </span>
                    {state && (
                      <p
                        className={cn(
                          'mt-0.5 hidden text-[13px] sm:col-start-2 sm:-col-end-1 sm:block',
                          state.tone === 'wait' ? 'text-status-wait' : 'text-muted-foreground'
                        )}
                      >
                        {state.text}
                      </p>
                    )}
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
