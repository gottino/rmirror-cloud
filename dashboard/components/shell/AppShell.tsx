'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Menu, Search, X } from 'lucide-react';
import type { NotebookTreeNode } from '@/lib/api';
import { Wordmark } from '@/components/Wordmark';
import { SidebarNav } from './SidebarNav';
import { cn } from '@/lib/cn';

export interface AppShellProps {
  children: ReactNode;
  /** Present on the home page only; other pages show "All notebooks" as a link to /dashboard. */
  filter?: { tree: NotebookTreeNode[]; path: string[]; onChange: (path: string[]) => void };
  /** `busy` while a search request is in flight. */
  search?: { value: string; onChange: (q: string) => void; busy?: boolean };
  /** The page's scroll container, for pages that observe scrolling (the notebook page). */
  mainRef?: Ref<HTMLElement>;
  /** Marks the page as loading (`aria-busy`). */
  busy?: boolean;
}

const WIDE_QUERY = '(min-width: 1024px)';

const iconButton = 'grid h-11 w-11 place-items-center rounded-control text-foreground hover:bg-secondary';

/** Padding and scrolling of every signed-in page; pages bring no `<main>` or outer padding of their own. */
export const MAIN_CLASS = 'flex-1 overflow-y-auto px-5 py-8 sm:px-6 lg:px-8';

/**
 * The signed-in frame: the sidebar (folder filter, Connections, usage, account) beside the page.
 * Below 1024 px the sidebar is a drawer, opened from a top bar, over a scrim; while it is open
 * the page behind it is inert.
 */
export function AppShell({ children, filter, search, mainRef, busy }: AppShellProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const wantSearch = useRef(false);

  const close = useCallback(() => setOpen(false), []);

  // From 1024 px the sidebar is part of the page, not a drawer: close the drawer
  // when the window grows (a tablet rotated with the menu open) and never make
  // the page inert at that width
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(WIDE_QUERY);
    setWide(query.matches);
    const onChange = (e: { matches: boolean }) => {
      setWide(e.matches);
      if (e.matches) setOpen(false);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Move focus into the drawer when it opens and back to the menu button when it closes
  useEffect(() => {
    if (open) (wantSearch.current ? searchRef.current : closeRef.current)?.focus();
    else if (wasOpen.current && !wide) menuRef.current?.focus();
    wasOpen.current = open;
    wantSearch.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- focus follows `open` only
  }, [open]);

  // The drawer is hidden until it opens, so focus waits for the effect above
  const openSearch = () => {
    wantSearch.current = true;
    setOpen(true);
  };

  // React 18 does not know `inert`; an empty string sets the attribute
  const inert = open && !wide ? ({ inert: '' } as Record<string, string>) : {};

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background lg:flex-row">
      <header {...inert} className="flex items-center justify-between border-b border-border bg-muted px-2 py-1.5 lg:hidden">
        <button
          ref={menuRef}
          type="button"
          aria-label="Open menu"
          aria-expanded={open}
          aria-controls="app-nav"
          onClick={() => setOpen(true)}
          className={iconButton}
        >
          <Menu className="h-[22px] w-[22px]" aria-hidden="true" />
        </button>
        <Wordmark />
        {search ? (
          <button type="button" aria-label="Search" onClick={openSearch} className={iconButton}>
            <Search className="h-[22px] w-[22px]" aria-hidden="true" />
          </button>
        ) : (
          <span className="h-11 w-11" aria-hidden="true" />
        )}
      </header>

      {open && (
        <div
          data-testid="scrim"
          aria-hidden="true"
          onClick={close}
          className="fixed inset-0 z-40 bg-foreground opacity-40 lg:hidden"
        />
      )}

      <aside
        id="app-nav"
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[min(300px,86vw)] flex-col gap-[18px] overflow-y-auto border-r border-border bg-muted px-4 pb-5 pt-6 shadow-modal',
          'transition-[transform,visibility] duration-200 ease-in-out',
          'lg:static lg:w-[252px] lg:flex-none lg:translate-x-0 lg:shadow-none lg:visible',
          open ? 'translate-x-0' : '-translate-x-full invisible',
        )}
      >
        <button
          ref={closeRef}
          type="button"
          aria-label="Close menu"
          onClick={close}
          className={cn(iconButton, 'absolute right-2 top-3 lg:hidden')}
        >
          <X className="h-[22px] w-[22px]" aria-hidden="true" />
        </button>
        <SidebarNav filter={filter} search={search} searchRef={searchRef} onNavigate={close} />
      </aside>

      <div {...inert} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <main ref={mainRef} aria-busy={busy ? true : undefined} className={MAIN_CLASS}>
          {children}
        </main>
      </div>
    </div>
  );
}
