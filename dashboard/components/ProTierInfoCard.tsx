'use client';

import { CheckCircle } from 'lucide-react';
import { PRO_TIER } from '@/lib/constants';
import { Badge } from '@/components/ui';
import { cn } from '@/lib/cn';

interface ProTierInfoCardProps {
  variant?: 'default' | 'billing';
  showPriceDetail?: boolean;
}

export function ProTierInfoCard({
  variant = 'default',
  showPriceDetail = false,
}: ProTierInfoCardProps) {
  const features = variant === 'billing' ? PRO_TIER.featuresBilling : PRO_TIER.features;

  return (
    <div className="p-6 rounded-lg relative overflow-hidden bg-card border-2 border-terracotta">
      {/* Coming soon badge */}
      <Badge tone="warning" solid className="absolute top-4 right-4">
        Coming Soon
      </Badge>

      <h3 className="text-2xl font-semibold text-foreground mb-1">
        Pro Tier
      </h3>
      <p className="text-lg text-primary font-medium mb-6">
        Launching {PRO_TIER.launchDate}
      </p>

      {/* Features */}
      <div className="space-y-3 mb-6">
        {features.map((feature, index) => (
          <div key={index} className="flex items-start gap-3">
            <CheckCircle className="w-5 h-5 flex-shrink-0 text-success" />
            <span className="text-body-sm text-foreground">{feature}</span>
          </div>
        ))}
      </div>

      {/* Pricing */}
      <div className="p-4 rounded-lg bg-muted">
        <div className="text-caption text-muted-foreground uppercase tracking-wider mb-1">
          Expected Pricing
        </div>
        <div className={cn('font-semibold text-foreground', variant === 'billing' ? 'text-[2.5rem]' : 'text-[2rem]')}>
          ${PRO_TIER.price}
          <span className={cn('text-muted-foreground font-normal', variant === 'billing' ? 'text-[1.25rem]' : 'text-[1rem]')}>/month</span>
        </div>
        {showPriceDetail && (
          <p className="text-body-sm text-muted-foreground mt-2 mb-0">
            ~$0.018 per page &middot; Cancel anytime
          </p>
        )}
      </div>

    </div>
  );
}
