'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { trackEvent } from '@/lib/analytics';
import { Button, Modal } from '@/components/ui';

interface TermsAcceptanceModalProps {
  onAccept: () => Promise<void>;
}

export function TermsAcceptanceModal({ onAccept }: TermsAcceptanceModalProps) {
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleAccept = async () => {
    setSubmitting(true);
    try {
      await onAccept();
      trackEvent({ name: 'terms_accepted', data: { tos_version: '1.0' } });
    } catch (error) {
      console.error('Failed to accept terms:', error);
      setSubmitting(false);
    }
  };

  return (
    <Modal open onClose={() => {}} dismissible={false} title="Terms and privacy policy">
      <p className="mb-6 text-muted-foreground text-body-sm leading-[1.6]">
        Before continuing, please review and accept our Terms of Service and Privacy Policy.
      </p>

      <div className="space-y-3 mb-6">
        <Link
          href="/legal/terms"
          target="_blank"
          className="flex items-center justify-between p-3 rounded-lg transition-colors hover:opacity-80 bg-muted border border-border text-foreground text-body-sm font-medium"
        >
          Terms of Service
          <ExternalLink className="w-4 h-4 text-muted-foreground" />
        </Link>

        <Link
          href="/legal/privacy"
          target="_blank"
          className="flex items-center justify-between p-3 rounded-lg transition-colors hover:opacity-80 bg-muted border border-border text-foreground text-body-sm font-medium"
        >
          Privacy Policy
          <ExternalLink className="w-4 h-4 text-muted-foreground" />
        </Link>
      </div>

      <label className="flex items-start gap-3 mb-6 cursor-pointer select-none text-body-sm text-foreground">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-0.5 w-4 h-4 rounded accent-terracotta"
        />
        <span>
          I have read and agree to the Terms of Service and Privacy Policy.
        </span>
      </label>

      <Button
        variant="primary"
        onClick={handleAccept}
        disabled={!checked || submitting}
        className="w-full"
      >
        {submitting ? 'Accepting…' : 'Continue'}
      </Button>
    </Modal>
  );
}
