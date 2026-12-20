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

/** The header at the top of every signed-in page. Its title is the page's only `<h1>`. */
export function PageHeader({ title, subtitle, leading, action, className }: PageHeaderProps) {
  return (
    <header className={cn('px-6 py-4', className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          {leading}
          <div className="min-w-0">
            <h1 className="font-display text-[30px] font-bold leading-none tracking-tight text-foreground">{title}</h1>
            {subtitle && <p className="mt-2 text-body-sm text-muted-foreground">{subtitle}</p>}
          </div>
        </div>
        {action}
      </div>
    </header>
  );
}
