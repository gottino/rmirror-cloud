import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'neutral' | 'brand';

const soft: Record<BadgeTone, string> = {
  success: 'bg-status-sent-bg text-status-sent',
  warning: 'bg-muted text-status-wait',
  danger: 'bg-muted text-status-wait',
  neutral: 'bg-muted text-muted-foreground',
  brand: 'bg-secondary text-foreground',
};

const solid: Record<BadgeTone, string> = {
  success: 'bg-status-sent text-primary-foreground',
  warning: 'bg-status-wait text-primary-foreground',
  danger: 'bg-status-wait text-primary-foreground',
  neutral: 'bg-secondary text-foreground',
  brand: 'bg-primary text-primary-foreground',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** Filled: plan and product tags ("Active", "Beta"). Sentence case, like every badge. */
  solid?: boolean;
  /** A leading dot. Decoration only: the badge always carries a word. */
  dot?: boolean;
}

/** A small pill that names a state. Never colour alone. */
export function Badge({ tone = 'neutral', solid: isSolid = false, dot = false, className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-semibold',
        isSolid ? solid[tone] : soft[tone],
        className,
      )}
      {...props}
    >
      {dot && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />}
      {children}
    </span>
  );
}
