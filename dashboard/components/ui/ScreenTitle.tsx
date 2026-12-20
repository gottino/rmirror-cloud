import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** The class of every screen title; for an h1 that cannot be this component. */
export const SCREEN_TITLE_CLASS = 'font-display text-h1 text-foreground sm:text-display';

/** A screen's one visible `<h1>`: 32 px on a phone, 44 px from sm, from the h1 and display tokens. */
export function ScreenTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h1 className={cn(SCREEN_TITLE_CLASS, className)}>{children}</h1>;
}
