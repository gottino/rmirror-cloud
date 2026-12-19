import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface PageHeaderProps {
  title: ReactNode;
  /** One line of description. */
  subtitle?: ReactNode;
  /** Shown before the title: the mobile menu button. */
  leading?: ReactNode;
  /** At most one action, or the user menu. */
  action?: ReactNode;
  className?: string;
}

/** The sticky bar at the top of every signed-in page. Its title is the page's only `<h1>`. */
export function PageHeader({ title, subtitle, leading, action, className }: PageHeaderProps) {
  return (
    <header className={cn('sticky top-0 z-30 border-b border-border bg-card px-6 py-4', className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          {leading}
          <div className="min-w-0">
            <h1 className="text-h2 text-foreground">{title}</h1>
            {subtitle && <p className="text-body-sm text-muted-foreground">{subtitle}</p>}
          </div>
        </div>
        {action}
      </div>
    </header>
  );
}
