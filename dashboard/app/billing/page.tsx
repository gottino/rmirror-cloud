'use client';

import { useEffect } from 'react';
import { CheckCircle } from 'lucide-react';
import { useQuota } from '@/lib/quota-context';
import { QuotaDisplay } from '@/components/QuotaDisplay';
import { ProTierInfoCard } from '@/components/ProTierInfoCard';
import { AppShell } from '@/components/shell/AppShell';
import { trackEvent } from '@/lib/analytics';
import { Badge, Card, PageHeader } from '@/components/ui';

export default function BillingPage() {
  const { quota, loading } = useQuota();

  useEffect(() => {
    trackEvent({ name: 'billing_page_viewed' });
  }, []);

  const formatResetDate = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  };

  return (
    <AppShell>

      <main className="flex-1 overflow-auto">
        {/* Header */}
        <PageHeader
          title="Billing & Subscription"
          subtitle="Manage your quota and subscription tier"
        />

        {/* Content */}
        <div className="p-6 bg-muted">
          {loading ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 mx-auto border-terracotta"></div>
              <p className="mt-4 text-muted-foreground">Loading billing information...</p>
            </div>
          ) : (
            <div className="space-y-6 max-w-5xl mx-auto">
            {/* Current tier */}
            <Card>
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h2 className="text-2xl font-semibold text-foreground mb-1">
                    {quota?.is_beta ? 'Beta Tier' : 'Free Tier'}
                  </h2>
                  <p className="text-body-sm text-muted-foreground">
                    Your current subscription
                  </p>
                </div>
                <Badge tone="success" solid>
                  Active
                </Badge>
              </div>

              {/* Features */}
              <div className="space-y-2 mb-6">
                {[
                  quota?.is_beta ? '200 pages/month OCR transcription' : '30 pages/month OCR transcription',
                  'Unlimited notebook syncing',
                  'PDF viewing in dashboard',
                  'Basic integrations (up to quota)'
                ].map((feature, index) => (
                  <div key={index} className="flex items-start gap-3">
                    <CheckCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-success" />
                    <span className="text-body-sm text-foreground">{feature}</span>
                  </div>
                ))}
              </div>

              {/* Quota display */}
              {quota && (
                <div className="border-t pt-4 border-border">
                  <QuotaDisplay variant="full" />
                </div>
              )}
            </Card>

            {/* Pro tier preview */}
            <ProTierInfoCard variant="billing" showPriceDetail />

            {/* Beta note */}
            {quota?.is_beta && (
              <div className="p-6 rounded-lg bg-muted border border-border">
                <div className="flex items-start gap-3">
                  <CheckCircle className="w-5 h-5 flex-shrink-0 mt-0.5 text-success" />
                  <div>
                    <h3 className="text-base font-semibold text-foreground mb-2">
                      Beta Program
                    </h3>
                    <p className="text-body-sm text-muted-foreground">
                      You&apos;re part of our beta program — enjoy 200 pages/month as a thank you for being an early adopter!
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Quota reset info */}
            {quota && (
              <div className="p-4 rounded-lg text-center bg-card border border-border">
                <p className="text-body-sm text-muted-foreground">
                  Your quota will reset on{' '}
                  <strong className="text-foreground">
                    {formatResetDate(quota.reset_at)}
                  </strong>
                </p>
              </div>
            )}
            </div>
          )}
        </div>
      </main>
    </AppShell>
  );
}
