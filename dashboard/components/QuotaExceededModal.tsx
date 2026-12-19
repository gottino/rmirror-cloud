'use client';

import { X } from 'lucide-react';
import type { QuotaStatus } from '@/lib/api';
import { ProTierInfoCard } from '@/components/ProTierInfoCard';
import { CardInset, Modal } from '@/components/ui';

interface QuotaExceededModalProps {
  isOpen: boolean;
  onClose: () => void;
  quota: QuotaStatus | null;
}

export function QuotaExceededModal({ isOpen, onClose, quota }: QuotaExceededModalProps) {
  if (!isOpen || !quota) return null;

  const formatResetDate = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      className="relative"
      title={
        <>
          <span
            aria-hidden="true"
            className="w-12 h-12 rounded-full flex items-center justify-center mb-4 bg-terracotta-light text-2xl"
          >
            📊
          </span>
          Free Tier Limit Reached
        </>
      }
    >
      {/* Close button */}
      <button
        aria-label="Close"
        onClick={onClose}
        className="absolute top-4 right-4 p-2 rounded-lg hover:bg-black/5 transition-colors z-10 text-muted-foreground"
      >
        <X className="w-5 h-5" />
      </button>

      <p className="text-base text-muted-foreground mb-6">
        You&apos;ve used all {quota.limit} free pages this month
      </p>

      {/* Current status */}
      <CardInset className="mb-6">
        <p className="text-body-sm text-foreground mb-2">
          <strong>What happens now:</strong>
        </p>
        <ul className="text-body-sm text-muted-foreground m-0 pl-5">
          <li>✓ Your notebooks will continue syncing to the cloud</li>
          <li>✓ PDFs remain available for viewing in the dashboard</li>
          <li>✗ OCR transcription is paused</li>
          <li>✗ Integrations (Notion, Readwise) are paused</li>
        </ul>
        <p className="text-body-sm text-muted-foreground mt-3 mb-0">
          Your quota will reset on <strong>{formatResetDate(quota.reset_at)}</strong>
        </p>
      </CardInset>

      {/* Pro tier preview */}
      <ProTierInfoCard />

      {/* Beta tester note */}
      <CardInset className="mt-6">
        <p className="text-body-sm text-foreground mb-1">
          <strong>Beta tester who needs more pages?</strong>
        </p>
        <p className="text-body-sm text-muted-foreground m-0">
          <a
            href="mailto:support@rmirror.io"
            className="text-primary underline"
          >
            Contact us
          </a>
          {' '}for early access to increased quota.
        </p>
      </CardInset>
    </Modal>
  );
}
