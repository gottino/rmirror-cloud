'use client';

import type { ReactElement } from 'react';
import { UserButton, useAuth } from '@clerk/nextjs';
import { Shield, CreditCard, MessageSquare, Mail, BarChart3 } from 'lucide-react';
import { isDevAuthMode } from '@/lib/useApiToken';

const ADMIN_USER_IDS = (process.env.NEXT_PUBLIC_ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const BETA_FEEDBACK_URL = 'https://gottino.notion.site/30ea6c5dacd0808a9d6df5656e847b4b';
const SUPPORT_MAILTO = 'mailto:support@rmirror.io';

/** The account button. Its menu also carries the links that used to sit at the bottom of the sidebar. */
export default function UserMenu() {
  const { userId } = useAuth();
  const isAdmin = isDevAuthMode() || (!!userId && ADMIN_USER_IDS.includes(userId));

  // Clerk reads the menu children by type, so build a list of elements only (no `false` entries).
  const items: ReactElement[] = [
    <UserButton.Link key="privacy" label="Data & Privacy" labelIcon={<Shield className="w-4 h-4" />} href="/settings" />,
    <UserButton.Link key="billing" label="Billing" labelIcon={<CreditCard className="w-4 h-4" />} href="/billing" />,
    <UserButton.Action
      key="feedback"
      label="Beta feedback"
      labelIcon={<MessageSquare className="w-4 h-4" />}
      onClick={() => window.open(BETA_FEEDBACK_URL, '_blank', 'noopener,noreferrer')}
    />,
    <UserButton.Action
      key="support"
      label="Support"
      labelIcon={<Mail className="w-4 h-4" />}
      onClick={() => { window.location.href = SUPPORT_MAILTO; }}
    />,
  ];
  if (isAdmin) {
    items.push(<UserButton.Link key="admin" label="Admin" labelIcon={<Shield className="w-4 h-4" />} href="/admin/waitlist" />);
    const umamiUrl = process.env.NEXT_PUBLIC_UMAMI_URL;
    if (umamiUrl) {
      items.push(
        <UserButton.Action
          key="analytics"
          label="Analytics"
          labelIcon={<BarChart3 className="w-4 h-4" />}
          onClick={() => window.open(umamiUrl, '_blank', 'noopener,noreferrer')}
        />,
      );
    }
  }

  return (
    <UserButton
      afterSignOutUrl="/"
      showName
      appearance={{
        elements: {
          userButtonBox: 'w-full flex-row-reverse justify-end',
          userButtonTrigger: 'w-full justify-start rounded-control',
          userButtonOuterIdentifier: 'text-body-sm text-foreground',
        },
      }}
    >
      <UserButton.MenuItems>{items}</UserButton.MenuItems>
    </UserButton>
  );
}
