'use client';

import Link from 'next/link';
import { Laptop } from 'lucide-react';
import type { AgentStatus } from '@/lib/api';
import { describeAgentActivity } from '@/lib/agentActivity';
import { cn } from '@/lib/cn';

/** Link that opens the setup wizard even when notebooks already exist. */
export const SETUP_WIZARD_HREF = '/dashboard?setup=1';

/**
 * Sidebar footer showing the Mac app's state: a setup link when no app has
 * connected, otherwise when the Mac app last synced anything. Green means connected and
 * seen within a day, terracotta means silent for longer, grey means connected
 * but nothing synced yet. The words say the same, so colour is never the only signal.
 */
export function AgentStatusPanel({ status }: { status: AgentStatus }) {
  const activity = describeAgentActivity(status);

  if (activity.kind === 'not-set-up') {
    return (
      <div className="p-4 border-t border-border">
        <Link
          href={SETUP_WIZARD_HREF}
          className="flex items-center gap-2 px-3 py-2 rounded-lg transition-all hover:bg-muted text-primary text-body-sm font-medium"
        >
          <Laptop className="w-4 h-4" aria-hidden="true" />
          Set up the Mac app
        </Link>
      </div>
    );
  }

  const stale = activity.kind === 'active' && activity.stale;
  const healthy = activity.kind === 'active' && !stale;
  const dotColor = stale ? 'bg-status-wait' : healthy ? 'bg-status-sent' : 'bg-muted-foreground';

  return (
    <div className="p-4 border-t space-y-1 border-border" data-testid="agent-status">
      <div className="flex items-center space-x-2">
        <div className={cn('w-2 h-2 rounded-full', dotColor)} aria-hidden="true" />
        <span className="text-body-sm text-foreground font-medium">
          {stale ? 'No recent activity' : 'Mac app connected'}
        </span>
      </div>
      <div className={cn('text-caption', stale ? 'text-status-wait' : 'text-muted-foreground')}>
        {activity.kind === 'active' ? activity.label : 'No activity yet'}
      </div>
      {stale && (
        <div className="text-caption text-status-wait">
          Is rMirror running on your Mac?
        </div>
      )}
    </div>
  );
}
