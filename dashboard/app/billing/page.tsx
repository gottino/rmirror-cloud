'use client';

import { useEffect } from 'react';
import { CheckCircle } from 'lucide-react';
import { useQuota } from '@/lib/quota-context';
import { QuotaDisplay } from '@/components/QuotaDisplay';
import { AppShell } from '@/components/shell/AppShell';
import { trackEvent } from '@/lib/analytics';
import { formatQuotaDate, knownPlanLabel, quotaFigures, quotaState } from '@/lib/plan';
import { getAccountDataSummary, type AccountDataSummary } from '@/lib/api';
import { useApiQuery } from '@/lib/useApiQuery';
import { useApiToken } from '@/lib/useApiToken';
import { ProTierInfoCard } from '@/components/ProTierInfoCard';
import { Badge, Card, LoadError, PageHeader } from '@/components/ui';

export default function BillingPage() {
  const { quota, loading } = useQuota();
  const getToken = useApiToken();
  // The tier comes from the account summary, so a Pro or Enterprise account never reads "Free plan"
  const summary = useApiQuery<AccountDataSummary>('account-data-summary', async (signal) => {
    const token = await getToken();
    if (!token) throw new Error('Failed to get authentication token');
    return getAccountDataSummary(token, signal);
  });
  const tier = summary.loading ? undefined : summary.data?.subscription ?? null;
  const plan = knownPlanLabel(tier, quota, loading);

  useEffect(() => {
    trackEvent({ name: 'billing_page_viewed' });
  }, []);

  const figures = quota ? quotaFigures(quota) : null;
  const state = quota ? quotaState(quota) : 'unknown';
  // A figure is shown only when the backend sent one: never a guessed number.
  const pagesLine =
    state === 'unlimited'
      ? 'Unlimited pages transcribed'
      : figures?.limit != null
        ? `${figures.limit} pages transcribed a month`
        : null;
  const resetDate = formatQuotaDate(quota?.reset_at);

  return (
    <AppShell>
        <PageHeader
          title="Billing"
          subtitle="Your plan and your monthly quota"
        />

        <div>
          {loading ? (
            <div className="py-12 text-center">
              <div className="mx-auto h-12 w-12 animate-spin rounded-full border-b-2 border-primary"></div>
              <p className="mt-4 text-muted-foreground">Loading billing information...</p>
            </div>
          ) : (
            <div className="mx-auto max-w-5xl space-y-6">
              <Card>
                <div className="mb-4 flex items-start justify-between">
                  <div>
                    {plan && (
                      <h2 className="mb-1 font-display text-2xl font-bold text-foreground">{plan} plan</h2>
                    )}
                    {summary.error ? (
                      <LoadError message="Couldn’t load your plan." onRetry={() => void summary.reload()} />
                    ) : (
                      <p className="text-body-sm text-muted-foreground">Your current plan</p>
                    )}
                  </div>
                  {plan && <Badge tone="success">Active</Badge>}
                </div>

                <div className="mb-6 space-y-2">
                  {[
                    ...(pagesLine ? [pagesLine] : []),
                    'Unlimited notebook syncing',
                    'PDF viewing in dashboard',
                    'Basic integrations (up to quota)',
                  ].map((feature) => (
                    <div key={feature} className="flex items-start gap-3">
                      <CheckCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
                      <span className="text-body-sm text-foreground">{feature}</span>
                    </div>
                  ))}
                </div>

                {quota && (
                  <div className="border-t border-border pt-4">
                    <QuotaDisplay />
                  </div>
                )}
              </Card>

              <ProTierInfoCard variant="billing" showPriceDetail />

              {quota?.is_beta && (
                <Card>
                  <h2 className="mb-2 font-display text-xl font-bold text-foreground">Beta program</h2>
                  <p className="text-body-sm text-muted-foreground">
                    You&apos;re part of the beta.{figures?.limit != null && <> Your plan includes {figures.limit} pages a month.</>} Thank you for being an early user.
                  </p>
                </Card>
              )}

              {resetDate && (
                <p className="text-center text-body-sm text-muted-foreground">
                  Your quota resets on <strong className="text-foreground">{resetDate}</strong>.
                </p>
              )}
            </div>
          )}
        </div>
    </AppShell>
  );
}
