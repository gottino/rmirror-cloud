'use client';

import type { KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';
import type { LibraryView } from '@/lib/library';

const TABS: { id: LibraryView; label: string }[] = [
  { id: 'stream', label: 'Stream' },
  { id: 'cards', label: 'Cards' },
  { id: 'list', label: 'List' },
];

/** The library's view switch. The page keeps the choice in the URL (?view=). */
export function LibraryTabs({ view, onChange }: { view: LibraryView; onChange: (view: LibraryView) => void }) {
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = TABS[(index + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    onChange(next.id);
    (e.currentTarget.parentElement?.querySelector(`[data-tab="${next.id}"]`) as HTMLElement | null)?.focus();
  };

  return (
    <div role="tablist" aria-label="View" className="mb-8 flex gap-6 border-b border-border">
      {TABS.map((tab, i) => {
        const selected = view === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-tab={tab.id}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              '-mb-px border-b-2 pb-2.5 font-display text-base font-medium',
              selected ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
