'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Image from 'next/image';
import { HomeIcon, Puzzle, X, MessageSquare, Mail, Shield } from 'lucide-react';
import { useAuth } from '@clerk/nextjs';
import { isDevAuthMode } from '@/lib/useApiToken';
import { useAgentStatus } from '@/lib/useAgentStatus';
import { AgentStatusPanel } from './AgentStatusPanel';
import { cn } from '@/lib/cn';

interface SidebarProps {
  open?: boolean;
  onClose?: () => void;
}

const ADMIN_USER_IDS = (process.env.NEXT_PUBLIC_ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);

export default function Sidebar({ open = true, onClose }: SidebarProps) {
  const pathname = usePathname();
  const { isSignedIn, userId } = useAuth();

  // Development mode bypass — only works on localhost, backend still enforces auth
  const isDevelopmentMode = isDevAuthMode()
    && typeof window !== 'undefined' && window.location.hostname === 'localhost';
  const effectiveIsSignedIn = isDevelopmentMode || isSignedIn;

  // Poll every 60 seconds
  const agentStatus = useAgentStatus({ enabled: !!effectiveIsSignedIn, pollMs: 60000 });

  const isActive = (path: string) => {
    if (path === '/') {
      return pathname === '/';
    }
    return pathname?.startsWith(path);
  };

  return (
    <aside
      className={`
        fixed lg:static inset-y-0 left-0 z-50
        w-64 border-r flex flex-col h-screen
        transform transition-transform duration-200 ease-in-out
        lg:transform-none
        ${open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'} border-border bg-card`}
    >
      {/* Logo */}
      <div className="p-6 border-b border-border">
        <div className="flex items-center justify-between">
          <div className="flex items-center">
            <Image
              src="/rm-icon.png"
              alt="rMirror"
              width={32}
              height={32}
              className="mr-2 mt-[3px]"
            />
            <h1 className="font-semibold text-foreground m-0 text-[1.375rem]">
              rMirror
            </h1>
            <span
              className="font-bold text-primary-foreground bg-primary rounded-full tracking-wider text-[0.625rem] px-1.5 py-px ml-1.5 self-center"
            >
              BETA
            </span>
          </div>
          {onClose && (
            <button
              aria-label="Close menu"
              onClick={onClose}
              className="lg:hidden p-2 text-muted-foreground"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
        <p className="text-body-sm text-muted-foreground mt-1">
          Cloud Sync
        </p>
      </div>

      {/* Navigation */}
      <div className="flex-1 flex flex-col">
        <div className="p-4 border-b border-border">
          <Link
            href="/dashboard"
            className={cn('w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-body-sm font-medium', isActive('/dashboard') && !isActive('/integrations') ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted')}
          >
            <HomeIcon className="w-5 h-5" />
            All Notebooks
          </Link>
        </div>

        <div className="flex-1" />

        {/* Bottom navigation */}
        <div className="border-t p-4 space-y-1 border-border">
          <Link
            href="/integrations"
            className={cn('flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-body-sm font-medium', isActive('/integrations') ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted')}
          >
            <Puzzle className="w-5 h-5" />
            Integrations
          </Link>
          <a
            href="https://gottino.notion.site/30ea6c5dacd0808a9d6df5656e847b4b"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-foreground text-body-sm font-medium hover:bg-muted"
          >
            <MessageSquare className="w-5 h-5" />
            Beta Feedback
          </a>
          <a
            href="mailto:support@rmirror.io"
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-foreground text-body-sm font-medium hover:bg-muted"
          >
            <Mail className="w-5 h-5" />
            Support
          </a>
          {(isDevelopmentMode || (userId && ADMIN_USER_IDS.includes(userId))) && (
            <Link
              href="/admin/waitlist"
              className={cn('flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-body-sm font-medium', isActive('/admin') ? 'bg-primary text-primary-foreground' : 'text-foreground hover:bg-muted')}
            >
              <Shield className="w-5 h-5" />
              Admin
            </Link>
          )}
        </div>

        {/* Mac app status */}
        {agentStatus && <AgentStatusPanel status={agentStatus} />}
      </div>
    </aside>
  );
}
