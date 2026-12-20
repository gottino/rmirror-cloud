'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { FirstSync } from '@/lib/api';
import { SentTo } from '@/components/SentTo';
import { parseServerDate } from '@/lib/serverDate';
import { useResetDate } from '@/lib/quota-context';
import { dayLabel, firstSyncLine, startOfLocalDay, timeOfDay } from '@/lib/stream';

export const FIRST_SYNC_VISIBLE = 8;

export function FirstSyncRows({ firstSync, now = new Date() }: { firstSync: FirstSync; now?: Date }) {
  const [all, setAll] = useState(false);
  const resetDate = useResetDate(now);
  const rows = all ? firstSync.notebooks : firstSync.notebooks.slice(0, FIRST_SYNC_VISIBLE);
  if (firstSync.notebooks.length === 0) return null;
  const hidden = firstSync.notebooks.length - rows.length;

  return (
    <>
      <h2 className="mb-3 mt-[30px] font-display text-[15px] font-medium leading-none text-muted-foreground sm:mt-10">
        {dayLabel(startOfLocalDay(parseServerDate(firstSync.ended_at) ?? new Date(NaN)), now)}
      </h2>
      {rows.map((n) => {
        const line = firstSyncLine(n, resetDate);
        return (
          <article key={n.notebook_id} className="block border-b border-border py-4 sm:grid sm:grid-cols-[64px_minmax(0,1fr)] sm:pb-[18px]">
            <time dateTime={n.arrived_at} className="float-right text-sm tabular-nums text-muted-foreground sm:float-none sm:pt-1">
              {timeOfDay(n.arrived_at)}
            </time>
            <div className="min-w-0">
              <h3 className="mb-2 flex flex-wrap items-baseline gap-x-[9px] gap-y-1 font-display text-[20px] font-bold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[21px]">
                {n.name}
                {' '}
                <span className="text-[14.5px] font-normal tracking-normal text-muted-foreground">
                  {n.pages} {n.pages === 1 ? 'page' : 'pages'}
                </span>
              </h3>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm">
                {line ? <span className="text-muted-foreground">{line}</span> : <SentTo variant="line" names={n.sent_to ?? []} />}
                <Link href={`/notebooks/${n.notebook_id}`} aria-label={`Show pages of ${n.name}`} className="underline underline-offset-4 hover:text-muted-foreground sm:ml-auto">
                  Show pages
                </Link>
              </div>
            </div>
          </article>
        );
      })}
      {hidden > 0 && (
        <p className="mt-4 text-[14.5px]">
          <button type="button" onClick={() => setAll(true)} className="underline underline-offset-4 hover:text-muted-foreground">
            {hidden === 1 ? 'Show the other notebook' : `Show the other ${hidden} notebooks`}
          </button>
        </p>
      )}
    </>
  );
}
