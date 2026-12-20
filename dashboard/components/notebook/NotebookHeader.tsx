'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, FileDown, FileText } from 'lucide-react';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { SentTo } from '@/components/SentTo';
import { parseServerDate } from '@/lib/serverDate';
import { formatDay } from '@/lib/dates';

export interface NotebookHeaderProps {
  name: string;
  /** Folders above the notebook, outermost first; each links to the library filtered to it. */
  folders: { uuid: string; name: string }[];
  totalPages: number;
  lastSyncedAt: string | null;
  createdAt: string | null;
  /** Names of the apps any page of the notebook was sent to. */
  destinations: string[];
  exporting: boolean;
  searchOpen: boolean;
  onExport: (format: 'markdown' | 'pdf') => void;
  onSearch: () => void;
}

// Naive UTC from the backend; "14 Nov", with the year when it is not this one
const date = (iso: string | null, empty: string) => {
  const d = parseServerDate(iso);
  return d ? formatDay(d) : empty;
};

export function NotebookHeader({ name, folders, totalPages, lastSyncedAt, createdAt, destinations, exporting, searchOpen, onExport, onSearch }: NotebookHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-export-menu]')) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const choose = (format: 'markdown' | 'pdf') => {
    setMenuOpen(false);
    onExport(format);
  };

  const link = 'underline underline-offset-4 hover:text-foreground';

  return (
    <header className="mb-2">
      <nav aria-label="Breadcrumb" className="mb-6 flex flex-wrap gap-x-1.5 gap-y-0.5 text-sm text-muted-foreground">
        <Link href="/dashboard" className={link}>All notebooks</Link>
        {folders.map((folder) => (
          <span key={folder.uuid} className="flex gap-1.5">
            <span aria-hidden="true">/</span>
            <Link href={`/dashboard?folder=${encodeURIComponent(folder.uuid)}`} className={link}>{folder.name}</Link>
          </span>
        ))}
        <span aria-hidden="true">/</span>
        <span aria-current="page" className="font-semibold text-foreground">{name}</span>
      </nav>

      <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <h1 className="min-w-0 break-words font-display text-4xl font-bold leading-none tracking-tight text-foreground sm:text-5xl">
          {name}
        </h1>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button onClick={onSearch} aria-expanded={searchOpen}>Search in this notebook</Button>
          <div className="relative" data-export-menu>
            <Button
              variant="primary"
              className="w-full"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              disabled={exporting}
              onClick={() => setMenuOpen((v) => !v)}
            >
              {exporting ? 'Exporting' : 'Export'}
              {!exporting && <ChevronDown aria-hidden="true" />}
            </Button>
            {menuOpen && !exporting && (
              <div role="menu" className="absolute right-0 top-full z-20 mt-2 w-56 rounded-card border border-border bg-card shadow-raised">
                <button role="menuitem" type="button" onClick={() => choose('markdown')} className="flex w-full items-start gap-3 rounded-t-card px-4 py-3 text-left hover:bg-muted">
                  <FileText aria-hidden="true" className="mt-0.5 h-5 w-5" />
                  <span>
                    <span className="block font-medium text-foreground">Markdown</span>
                    <span className="block text-xs text-muted-foreground">The transcript as a .md file</span>
                  </span>
                </button>
                <button role="menuitem" type="button" onClick={() => choose('pdf')} className={cn('flex w-full items-start gap-3 rounded-b-card border-t border-border px-4 py-3 text-left hover:bg-muted')}>
                  <FileDown aria-hidden="true" className="mt-0.5 h-5 w-5" />
                  <span>
                    <span className="block font-medium text-foreground">PDF</span>
                    <span className="block text-xs text-muted-foreground">The original pages in one PDF</span>
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <dl className="mb-2 grid grid-cols-2 gap-x-4 gap-y-2.5 border-y border-t-[1.5px] border-b-border border-t-foreground py-3 text-[13.5px] sm:flex sm:flex-wrap sm:gap-x-9">
        <Fact term="Pages" value={String(totalPages)} />
        <Fact term="Last synced" value={date(lastSyncedAt, 'Never')} />
        <Fact term="Created" value={date(createdAt, 'Unknown')} />
        <Fact term="Sent to" value={<SentTo variant="short" names={destinations} />} />
      </dl>
    </header>
  );
}

function Fact({ term, value }: { term: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="m-0 font-semibold text-foreground">{value}</dd>
    </div>
  );
}
