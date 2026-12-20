import { cn } from '@/lib/cn';

interface SkeletonProps {
  className?: string;
  /** Size only (width, height): colour comes from the tokens. */
  style?: React.CSSProperties;
}

export function Skeleton({ className, style }: SkeletonProps) {
  return <div className={cn('animate-pulse rounded-tile bg-secondary', className)} style={style} />;
}
