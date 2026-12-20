'use client';

import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** A text button: the default kind of action in a row. */
export const textButton =
  'text-[14.5px] underline underline-offset-4 hover:text-muted-foreground disabled:cursor-not-allowed disabled:text-disabled-text disabled:no-underline';
/** The quiet end of a row: stopping or disconnecting. */
export const softTextButton = cn(textButton, 'text-muted-foreground hover:text-foreground');
/** The sizing of a main button: full width on a phone. */
export const mainButton = 'w-full sm:w-auto';

/** One connection: its name in a 150 px column on desktop, above its content on a phone. */
export function ConnectionRow({ name, rowKey, children }: { name: string; rowKey?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      data-row={rowKey}
      className="grid max-w-[860px] grid-cols-1 gap-y-1 border-b border-border py-[18px] sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-x-6 sm:pb-6 sm:pt-[22px]"
    >
      <h3 id={id} tabIndex={-1} className="font-display text-[21px] font-bold leading-[1.3] tracking-[-0.02em] text-foreground">
        {name}
      </h3>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** The status line of a row: a chip (green or terracotta) and soft facts. */
export function StatusLine({
  tone,
  label,
  facts,
}: {
  tone: 'ok' | 'problem' | 'soft';
  label: string | null;
  facts: string | null;
}) {
  if (!label && !facts) return null;
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
      {label && (
        <span
          className={cn(
            'font-semibold',
            tone === 'ok' ? 'rounded-md bg-status-sent-bg px-[9px] py-0.5 text-status-sent' : 'text-status-wait',
          )}
        >
          {label}
        </span>
      )}
      {facts && <span className="text-muted-foreground">{facts}</span>}
    </div>
  );
}

/** A failed action, in words, inside the row or panel it belongs to. */
export function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-3 text-sm font-semibold text-status-wait">
      {children}
    </p>
  );
}
