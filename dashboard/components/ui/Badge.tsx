import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'neutral' | 'brand';

const soft: Record<BadgeTone, string> = {
  success: 'bg-sage-green-light text-sage-deep',
  warning: 'bg-amber-gold-light text-amber-deep',
  danger: 'bg-destructive-light text-destructive-text',
  neutral: 'bg-neutral-light text-muted-foreground',
  brand: 'bg-terracotta-light text-primary',
};

const solid: Record<BadgeTone, string> = {
  success: 'bg-success text-success-foreground',
  warning: 'bg-secondary text-secondary-foreground',
  danger: 'bg-destructive text-destructive-foreground',
  neutral: 'bg-warm-gray text-card',
  brand: 'bg-primary text-primary-foreground',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** Filled, uppercase: plan and product tags ("ACTIVE", "BETA"). */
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
        isSolid ? cn(solid[tone], 'uppercase tracking-wider') : soft[tone],
        className,
      )}
      {...props}
    >
      {dot && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />}
      {children}
    </span>
  );
}
