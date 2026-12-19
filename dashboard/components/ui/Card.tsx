import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/** The raised white surface that groups one topic on the page ground. */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-card border border-border bg-card p-6 text-card-foreground shadow-card', className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('mb-1 text-h3 text-card-foreground', className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-body-sm text-muted-foreground', className)} {...props} />;
}

/** A quiet panel inside a card: cream fill, no shadow. */
export function CardInset({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-control border border-border bg-muted p-4', className)} {...props} />;
}
