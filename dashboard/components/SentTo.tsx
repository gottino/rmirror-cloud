import { cn } from '@/lib/cn';

/**
 * Where a page or notebook went. `line` is the full sentence with one chip per app;
 * `short` is the one-line form for cards and rows.
 */
export function SentTo({ names, variant }: { names: string[]; variant: 'line' | 'short' }) {
  if (variant === 'short') {
    return (
      <span
        className={cn(
          'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
          names.length > 0 ? 'font-semibold text-status-sent' : 'font-normal text-muted-foreground'
        )}
      >
        {names.length > 0 ? names.join(', ') : 'Stays here'}
      </span>
    );
  }
  if (names.length === 0) {
    return <span className="text-muted-foreground">Stays here, not sent to any app</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <span className="text-muted-foreground">Sent to</span>
      {names.map((name) => (
        <span key={name} className="rounded-md bg-status-sent-bg px-[9px] py-0.5 font-semibold text-status-sent">
          {name}
        </span>
      ))}
    </span>
  );
}
