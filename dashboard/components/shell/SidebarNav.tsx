'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { useEffect, useMemo, useState, type ReactNode, type Ref } from 'react';
import { Loader2, Notebook, Plug, SquareCheck, type LucideIcon } from 'lucide-react';
import type { NotebookTreeNode } from '@/lib/api';
import { folderFilter } from '@/lib/folders';
import { useQuota } from '@/lib/quota-context';
import { quotaFigures, quotaState } from '@/lib/plan';
import { useAgentStatus } from '@/lib/useAgentStatus';
import { useConnections } from '@/lib/useConnections';
import { useOpenTodoCount } from '@/lib/useTodoCounts';
import { connectedCount, hasUnknown, sidebarPlaces } from '@/lib/connections';
import { describeAgentActivity } from '@/lib/agentActivity';
import { isDevAuthMode } from '@/lib/useApiToken';
import { SETUP_WIZARD_HREF } from '@/lib/setupWizard';
import UserMenu from '@/components/UserMenu';
import { Wordmark } from '@/components/Wordmark';
import { cn } from '@/lib/cn';

export interface SidebarNavProps {
  filter?: { tree: NotebookTreeNode[]; path: string[]; onChange: (path: string[]) => void };
  search?: { value: string; onChange: (q: string) => void; busy?: boolean };
  searchRef?: Ref<HTMLInputElement>;
  /** Called after a navigation or a search was submitted, so the drawer can close. */
  onNavigate?: () => void;
}

const itemClass = (current: boolean) =>
  cn(
    'flex w-full items-center justify-between gap-2.5 rounded-tile px-2.5 py-[7px] text-left text-body-sm',
    current ? 'bg-secondary font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
  );

// Stand-ins for the account menu, which needs Clerk and is hidden in dev-auth mode
const DEV_LINKS = [
  { href: '/settings', label: 'Settings' },
  { href: '/billing', label: 'Billing' },
  { href: '/admin/waitlist', label: 'Admin' },
];

const countClass = 'text-[13px] tabular-nums';

/** The label of one of the three places, with its icon. Folders carry none: they are filters, not places. */
function Place({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Icon aria-hidden="true" strokeWidth={1.5} className="h-4 w-4 shrink-0" />
      {children}
    </span>
  );
}

// Folders, crumbs and "No subfolders" start under the label of "All notebooks", past its icon
const underAll = 'pl-9';

/** Everything inside the sidebar: wordmark, search, folder filter, Todos, Connections, usage and account. */
export function SidebarNav({ filter, search, searchRef, onNavigate }: SidebarNavProps) {
  const pathname = usePathname() ?? '';
  const { isSignedIn } = useAuth();
  const { quota } = useQuota();
  // Decided after mount: the server cannot see the hostname, so the first client render must match it
  const [isDevelopmentMode, setDevelopmentMode] = useState(false);
  useEffect(() => {
    setDevelopmentMode(isDevAuthMode() && window.location.hostname === 'localhost');
  }, []);
  const signedIn = !!(isDevelopmentMode || isSignedIn);
  const agentStatus = useAgentStatus({ enabled: signedIn, pollMs: 60000 });
  const { states: connections } = useConnections(signedIn);
  // With any connection unknown, say nothing rather than "Nothing connected yet".
  const places = connections && !hasUnknown(connections) ? sidebarPlaces(connections) : null;
  const connectionCount = connections ? connectedCount(connections) : 0;
  const onTodos = pathname === '/todos' || pathname.startsWith('/todos/');
  const onLibrary = pathname === '/dashboard';
  const currentFolder = filter?.path.at(-1) ?? null;
  const openTodos = useOpenTodoCount(currentFolder, signedIn);
  // Todos and Home keep the folder filter, so the count beside Todos is what the link opens
  const withFolder = (path: string) => (currentFolder ? `${path}?folder=${encodeURIComponent(currentFolder)}` : path);

  const model = useMemo(
    () => (filter ? folderFilter(filter.tree, filter.path) : null),
    [filter],
  );
  const rootTotal = useMemo(
    () => (filter ? folderFilter(filter.tree, []).total : null),
    [filter],
  );

  const choose = (path: string[]) => {
    filter?.onChange(path);
    onNavigate?.();
  };

  const filtered = !!model && model.crumbs.length > 0;
  const searchPlaceholder = filtered ? `Search in ${model!.crumbs[model!.crumbs.length - 1].name}` : 'Search your notes';
  const activity = agentStatus ? describeAgentActivity(agentStatus) : null;
  const macConnected = activity !== null && activity.kind !== 'not-set-up';
  const macStale = activity?.kind === 'active' && activity.stale;

  const figures = quota ? quotaFigures(quota) : null;
  const usedUp = !!quota && quotaState(quota) === 'used-up';
  // A bar only where there is a real limit to measure against
  const limit = figures?.limit ?? null;

  return (
    <>
      <Link href="/dashboard" onClick={onNavigate} className="px-2.5 text-foreground">
        <Wordmark />
      </Link>

      {search && (
        <div className="relative">
          <input
            ref={searchRef}
            type="search"
            aria-label="Search"
            aria-busy={search.busy ? true : undefined}
            autoComplete="off"
            placeholder={searchPlaceholder}
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') onNavigate?.(); }}
            className="w-full rounded-control border border-input bg-background py-[9px] pl-3 pr-9 text-body-sm [&::-webkit-search-cancel-button]:appearance-none text-foreground placeholder:text-muted-foreground"
          />
          {search.busy && (
            <Loader2
              data-testid="search-spinner"
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground motion-safe:animate-spin"
            />
          )}
          {/* Always rendered: a live region must exist before its text changes to be announced */}
          <span role="status" className="sr-only">{search.busy ? 'Searching' : ''}</span>
        </div>
      )}

      <nav aria-label="Notebooks" className="flex flex-col gap-1">
        {filter && model ? (
          <>
            {onLibrary ? (
              <button
                type="button"
                onClick={() => choose([])}
                aria-current={model.crumbs.length === 0 ? 'page' : undefined}
                className={itemClass(model.crumbs.length === 0)}
              >
                <Place icon={Notebook}>All notebooks</Place>
                <span className={countClass}>{rootTotal}</span>
              </button>
            ) : (
              // Off the library (Todos) the folders filter that screen; this is the way back to the notebooks
              <Link href="/dashboard" onClick={onNavigate} className={itemClass(false)}>
                <Place icon={Notebook}>All notebooks</Place>
                <span className={countClass}>{rootTotal}</span>
              </Link>
            )}

            {filtered && (
              <p className={cn('flex flex-wrap gap-x-1.5 pr-2.5 pt-0.5 text-[13px] text-muted-foreground', underAll)}>
                {model.crumbs.map((crumb, index) => {
                  const last = index === model.crumbs.length - 1;
                  return last ? (
                    <b key={crumb.uuid} className="font-semibold text-foreground">{crumb.name}</b>
                  ) : (
                    <span key={crumb.uuid} className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => choose(filter.path.slice(0, index + 1))}
                        className="underline underline-offset-[3px] hover:text-foreground"
                      >
                        {crumb.name}
                      </button>
                      <span aria-hidden="true">/</span>
                    </span>
                  );
                })}
              </p>
            )}

            {model.folders.map((folder) => (
              <button
                key={folder.uuid}
                type="button"
                onClick={() => choose([...filter.path, folder.uuid])}
                className={cn(itemClass(false), underAll)}
              >
                <span className="truncate">{folder.name}</span>
                <span className={countClass}>{folder.count}</span>
              </button>
            ))}

            {filtered && model.folders.length === 0 && (
              <p className={cn('py-1 pr-2.5 text-body-sm text-muted-foreground', underAll)}>No subfolders</p>
            )}
          </>
        ) : (
          <Link
            href="/dashboard"
            onClick={onNavigate}
            aria-current={pathname === '/dashboard' ? 'page' : undefined}
            className={itemClass(pathname === '/dashboard')}
          >
            <Place icon={Notebook}>All notebooks</Place>
          </Link>
        )}
      </nav>

      <div className="flex flex-col gap-1 border-t border-border pt-3.5">
        <Link
          // Already on Todos, the link shows every todo again: the way out of a folder there
          href={onTodos ? '/todos' : withFolder('/todos')}
          onClick={onNavigate}
          aria-current={onTodos ? 'page' : undefined}
          aria-label={openTodos !== null && openTodos > 0 ? `Todos, ${openTodos} open` : undefined}
          className={itemClass(onTodos)}
        >
          <Place icon={SquareCheck}>Todos</Place>
          {openTodos !== null && openTodos > 0 && (
            <span className={countClass}>{openTodos}</span>
          )}
        </Link>
        <Link
          href="/integrations"
          onClick={onNavigate}
          aria-current={pathname.startsWith('/integrations') ? 'page' : undefined}
          className={itemClass(pathname.startsWith('/integrations'))}
        >
          <Place icon={Plug}>Connections</Place>
          {connectionCount > 0 && <span className={countClass}>{connectionCount}</span>}
        </Link>
      </div>

      <div className="mt-auto px-2.5 text-[13px]">
        {places && (
          <div className="mb-4">
            <h3 id="where-pages-go" className="mb-1.5 text-[13px] font-normal text-muted-foreground">Where your pages go</h3>
            <ul aria-labelledby="where-pages-go" className="flex flex-col gap-1">
              {places.length === 0 ? (
                <li className="text-muted-foreground">Nothing connected yet</li>
              ) : (
                places.map(({ name, reconnect }) => (
                  <li key={name} className="flex items-baseline justify-between gap-2.5">
                    <span className="text-foreground">{name}</span>
                    {reconnect ? (
                      <Link
                        href="/integrations"
                        onClick={onNavigate}
                        aria-label={`Reconnect ${name}`}
                        className="font-bold text-status-wait underline underline-offset-[3px]"
                      >
                        Reconnect
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">Up to date</span>
                    )}
                  </li>
                ))
              )}
            </ul>
          </div>
        )}

        {quota && (
          <p className="text-muted-foreground" data-testid="quota-line">
            {limit !== null
              ? `${figures!.used} of ${limit} pages transcribed this month`
              : `${figures!.used} pages transcribed this month`}
            {limit !== null && (
              <span
                role="progressbar"
                aria-label="Pages transcribed this month"
                aria-valuemin={0}
                aria-valuemax={limit}
                aria-valuenow={Math.min(figures!.used, limit)}
                className="mt-[7px] block h-1 rounded-sm bg-border"
              >
                <span
                  className={cn('block h-full rounded-sm', usedUp ? 'bg-status-wait' : 'bg-foreground')}
                  style={{ width: `${figures!.percent}%` }}
                />
              </span>
            )}
          </p>
        )}

        {activity && (
          <p className="mt-4 text-muted-foreground" data-testid="mac-app">
            <b className="block font-semibold text-foreground">
              <span
                aria-hidden="true"
                className={cn(
                  'mr-[7px] inline-block h-[7px] w-[7px] rounded-full align-[1px]',
                  !macConnected ? 'border border-input' : macStale ? 'bg-status-wait' : 'bg-status-sent',
                )}
              />
              {macConnected ? 'Mac app connected' : 'Mac app not connected'}
            </b>
            {!macConnected && (
              <Link href={SETUP_WIZARD_HREF} onClick={onNavigate} className="underline underline-offset-[3px] hover:text-foreground">
                Set up the Mac app
              </Link>
            )}
            {activity.kind === 'no-activity' && 'No activity yet'}
            {activity.kind === 'active' && (macStale ? 'No recent activity' : activity.label)}
          </p>
        )}

        <div className="mt-3.5 border-t border-border pt-3.5">
          {isDevelopmentMode ? (
            <div className="flex flex-col gap-1">
              <p className="text-caption text-muted-foreground">Dev mode</p>
              {DEV_LINKS.map(({ href, label }) => (
                <Link key={href} href={href} onClick={onNavigate} className={itemClass(pathname.startsWith(href))}>
                  {label}
                </Link>
              ))}
            </div>
          ) : (
            isSignedIn && <UserMenu />
          )}
        </div>
      </div>
    </>
  );
}
