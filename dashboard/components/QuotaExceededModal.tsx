'use client';

import Link from 'next/link';
import { X } from 'lucide-react';
import type { QuotaStatus } from '@/lib/api';
import { formatQuotaDate, quotaFigures, quotaState } from '@/lib/plan';
import { ProTierInfoCard } from '@/components/ProTierInfoCard';
import { buttonClasses, CardInset, Modal } from '@/components/ui';

interface QuotaExceededModalProps {
  isOpen: boolean;
  onClose: () => void;
  quota: QuotaStatus | null;
}

export function QuotaExceededModal({ isOpen, onClose, quota }: QuotaExceededModalProps) {
  if (!isOpen || !quota) return null;

  const figures = quotaFigures(quota);
  const state = quotaState(quota);
  const resetDate = formatQuotaDate(quota.reset_at);

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      className="relative"
      title={state === 'used-up' ? 'This month’s pages are used up' : 'Pages and transcription'}
      actions={
        <Link href="/billing" className={buttonClasses('secondary')} onClick={onClose}>
          See plans
        </Link>
      }
    >
      {/* Close button */}
      <button
        aria-label="Close"
        onClick={onClose}
        className="absolute top-4 right-4 p-2 rounded-lg hover:bg-muted transition-colors z-10 text-muted-foreground"
      >
        <X className="w-5 h-5" />
      </button>

      {state !== 'used-up' ? (
        <p className="text-base text-muted-foreground m-0">That couldn’t be done on your current plan.</p>
      ) : (
        <>
          {figures.limit !== null && (
            <p className="text-base text-muted-foreground mb-6">
              {figures.used} of {figures.limit} pages transcribed this month.
            </p>
          )}

          <CardInset className="mb-6">
            <ul className="text-body-sm text-muted-foreground m-0 pl-5 list-disc space-y-1">
              <li>Your notebooks keep syncing.</li>
              <li>Original pages stay available.</li>
              <li>{resetDate ? `Transcription waits until ${resetDate}.` : 'Transcription waits until the month resets.'}</li>
              <li>Sending to Notion, Obsidian and Todoist waits too.</li>
            </ul>
          </CardInset>

          <ProTierInfoCard />

          <CardInset className="mt-6">
            <p className="text-body-sm text-foreground mb-1">
              <strong>Beta tester who needs more pages?</strong>
            </p>
            <p className="text-body-sm text-muted-foreground m-0">
              <a href="mailto:support@rmirror.io" className="text-foreground underline">
                Contact us
              </a>{' '}
              for early access to more pages.
            </p>
          </CardInset>
        </>
      )}
    </Modal>
  );
}
