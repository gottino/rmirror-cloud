'use client';

import { useState } from 'react';
import { formatNotebookDate, notebookDate, notebookState, plainExcerpt, visibleNotebooks } from '@/lib/library';
import { cn } from '@/lib/cn';
import { DeleteButton, GroupHeading, LibraryEmpty, ShowAll, openOnKey, type LibraryViewProps } from './NotebookCards';

export function NotebookList({ groups, onOpen, onDelete, folderName }: LibraryViewProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  if (groups.length === 0) return <LibraryEmpty folderName={folderName} />;

  return (
    <div>
      {groups.map((group) => {
        const shown = visibleNotebooks(group.notebooks, expanded.has(group.label));
        return (
          <section key={group.label}>
            <GroupHeading label={group.label} count={group.notebooks.length} />
            <div className="border-t border-border">
              {shown.map((n) => {
                const state = notebookState(n.sync_progress);
                const excerpt = plainExcerpt(n.preview);
                const pages = n.sync_progress?.total_pages;
                const open = () => onOpen(n.id);
                return (
                  <article
                    key={n.notebook_uuid}
                    tabIndex={0}
                    onClick={open}
                    onKeyDown={openOnKey(open)}
                    className="group grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-[22px] border-b border-border px-1 py-3 text-sm sm:grid-cols-[190px_minmax(0,1fr)_76px_92px] sm:py-2.5"
                  >
                    <h3 className="overflow-hidden text-ellipsis whitespace-nowrap font-display text-base font-bold leading-tight tracking-tight group-hover:underline group-hover:underline-offset-4">
                      {n.visible_name}
                    </h3>
                    <p className="hidden overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground sm:block">
                      {excerpt}
                    </p>
                    <span className="hidden text-right tabular-nums text-muted-foreground sm:block">
                      {pages ? `${pages} ${pages === 1 ? 'page' : 'pages'}` : ''}
                    </span>
                    <span className="flex items-center justify-end gap-2 text-muted-foreground">
                      {formatNotebookDate(notebookDate(n))}
                      {onDelete && <DeleteButton onClick={() => onDelete(n)} />}
                    </span>
                    {state && (
                      <p
                        className={cn(
                          'mt-0.5 hidden text-[13px] sm:col-start-2 sm:col-end-[-1] sm:block',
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
