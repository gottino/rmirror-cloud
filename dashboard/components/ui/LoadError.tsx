import { cn } from '@/lib/cn';
import { Button } from './Button';

export interface LoadErrorProps {
  /** One plain line naming what could not be loaded ("Couldn’t load your notebooks."); never the raw error. */
  message: string;
  onRetry: () => void;
  className?: string;
}

/** The one load error of every screen: a plain line and a secondary "Try again". */
export function LoadError({ message, onRetry, className }: LoadErrorProps) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2', className)}>
      <p role="alert" className="text-sm text-status-wait">{message}</p>
      <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button>
    </div>
  );
}
