'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { Check, Circle, Download, X, ExternalLink, ChevronDown } from 'lucide-react';
import { trackEvent } from '@/lib/analytics';
import { Button, buttonClasses } from '@/components/ui';
import { cn } from '@/lib/cn';

interface OnboardingStep {
  id: number;
  title: string;
  description: string;
  completed: boolean;
  active: boolean;
  completedMessage?: string;
  action?: {
    label: string;
    onClick?: () => void;
    href?: string;
  };
}

interface OnboardingChecklistProps {
  steps: OnboardingStep[];
  onDismiss: () => void;
  onDownloadAgent?: () => void;
}

function StepIcon({ completed, active }: { completed: boolean; active: boolean }) {
  if (completed) {
    return (
      <div className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 transition-all duration-300 bg-sage-green">
        <Check className="w-3.5 h-3.5 text-white" />
      </div>
    );
  }

  return (
    <div
      className={cn('w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 transition-all duration-300 bg-transparent border-2', active ? 'border-terracotta' : 'border-border')}
    >
      {active && (
        <div
          className="w-2 h-2 rounded-full bg-terracotta"
        />
      )}
    </div>
  );
}

function StepAction({ action, onDownloadAgent }: {
  action: OnboardingStep['action'];
  onDownloadAgent?: () => void;
}) {
  if (!action) return null;

  // If the action has an href, render as a link
  if (action.href) {
    return (
      <Link
        href={action.href}
        className={buttonClasses('secondary', 'md', 'no-underline')}
      >
        {action.label}
        <ExternalLink className="w-3.5 h-3.5" />
      </Link>
    );
  }

  // Download button style
  const isDownload = action.label.toLowerCase().includes('download');
  return (
    <Button
      variant={isDownload ? 'primary' : 'secondary'}
      onClick={action.onClick ?? onDownloadAgent}
    >
      {isDownload && <Download className="w-3.5 h-3.5" />}
      {action.label}
    </Button>
  );
}

export function OnboardingChecklist({ steps, onDismiss, onDownloadAgent }: OnboardingChecklistProps) {
  const [expandedStepId, setExpandedStepId] = useState<number | null>(
    () => steps.find((s) => s.active && !s.completed)?.id ?? null
  );

  // Track newly completed steps
  const prevCompletedRef = useRef<Set<number>>(new Set(steps.filter(s => s.completed).map(s => s.id)));
  useEffect(() => {
    const prevCompleted = prevCompletedRef.current;
    for (const step of steps) {
      if (step.completed && !prevCompleted.has(step.id)) {
        trackEvent({ name: 'onboarding_step', data: { step: step.title, completed: true } });
      }
    }
    prevCompletedRef.current = new Set(steps.filter(s => s.completed).map(s => s.id));
  }, [steps]);

  const completedCount = steps.filter((s) => s.completed).length;
  const totalCount = steps.length;
  const progressPercent = (completedCount / totalCount) * 100;

  // Determine which steps are "waiting" -- not active, not completed
  const getWaitingMessage = (step: OnboardingStep): string | null => {
    if (step.completed || step.active) return null;

    switch (step.id) {
      case 2:
        return 'Complete OCR first';
      default:
        return null;
    }
  };

  const toggleStep = (stepId: number) => {
    setExpandedStepId((prev) => (prev === stepId ? null : stepId));
  };

  return (
    <div className="rounded-xl overflow-hidden transition-all duration-300 bg-card border border-border shadow-raised">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border">
        <div>
          <h3
            className="text-lg font-semibold text-foreground m-0 leading-[1.3]"
          >
            Next Steps
          </h3>
          <p
            className="text-caption text-muted-foreground mt-1 mb-0"
          >
            Get the most out of your notebooks
          </p>
        </div>
        <button
          onClick={onDismiss}
          className="p-1.5 rounded-lg transition-colors duration-200 cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Dismiss onboarding checklist"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Steps */}
      <div className="px-6 py-3">
        {steps.map((step, index) => {
          const isExpanded = expandedStepId === step.id;
          const waitingMessage = getWaitingMessage(step);

          return (
            <div
              key={step.id}
              className={cn('transition-all duration-300', index < steps.length - 1 && 'border-b border-border')}
            >
              {/* Step row */}
              <button
                onClick={() => toggleStep(step.id)}
                className="w-full flex items-center gap-3 px-0 py-3.5 text-left cursor-pointer transition-opacity duration-200 bg-transparent border-0 hover:opacity-80"
              >
                <StepIcon completed={step.completed} active={step.active} />

                <div className="flex-1 min-w-0">
                  <span
                    className={cn('text-body-sm', step.active && !step.completed ? 'font-semibold' : 'font-medium', step.completed ? 'text-muted-foreground' : 'text-foreground')}
                  >
                    {step.title}
                  </span>

                  {/* Completed message inline */}
                  {step.completed && step.completedMessage && (
                    <span
                      className="text-caption text-success ml-2 font-medium"
                    >
                      {step.completedMessage}
                    </span>
                  )}

                  {/* Waiting message inline */}
                  {waitingMessage && (
                    <span
                      className="text-caption text-muted-foreground ml-2 italic"
                    >
                      {waitingMessage}
                    </span>
                  )}
                </div>

                <ChevronDown
                  className={cn('w-4 h-4 flex-shrink-0 transition-transform duration-200 text-muted-foreground', isExpanded && 'rotate-180')}
                />
              </button>

              {/* Expanded content */}
              <div
                className={cn('overflow-hidden transition-all duration-300 ease-in-out', isExpanded ? 'max-h-[200px] opacity-100' : 'max-h-0 opacity-0')}
              >
                <div
                  className="pb-4 pl-9 -mt-1"
                >
                  <p
                    className="text-body-sm text-muted-foreground mt-0 mb-3"
                  >
                    {step.description}
                  </p>

                  {/* Action button (only for non-completed active or actionable steps) */}
                  {!step.completed && step.action && (step.active || step.action.href) && (
                    <StepAction
                      action={step.action}
                      onDownloadAgent={onDownloadAgent}
                    />
                  )}

                  {/* Completed state in expanded view */}
                  {step.completed && step.completedMessage && (
                    <div
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-caption text-success font-medium bg-sage-green-light"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {step.completedMessage}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Progress bar */}
      <div className="px-6 py-4 border-t border-border">
        <div className="flex items-center justify-between mb-2">
          <span
            className="text-caption font-medium text-foreground"
          >
            {completedCount}/{totalCount} complete
          </span>
          {completedCount === totalCount && (
            <span
              className="text-caption font-medium text-success"
            >
              All done!
            </span>
          )}
        </div>
        <div className="h-2 rounded-full overflow-hidden bg-muted">
          <div
            className={cn('h-full rounded-full transition-all duration-500 ease-out', completedCount === totalCount ? 'bg-sage-green' : 'bg-terracotta')}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Default onboarding steps configuration.
 * Use this helper to generate the steps array based on the user's current state.
 */
export function getDefaultOnboardingSteps({
  hasOcr,
  hasNotion,
}: {
  hasOcr: boolean;
  hasNotion: boolean;
}): OnboardingStep[] {
  return [
    {
      id: 1,
      title: 'See your handwriting as text',
      description:
        "We'll OCR your pages so you can search your notes and copy text from your handwriting.",
      completed: hasOcr,
      active: !hasOcr,
      completedMessage: 'OCR complete',
    },
    {
      id: 2,
      title: 'Connect Notion (optional)',
      description:
        'Push your notes to Notion with one click. Keep your digital notebook in sync with your favorite tools.',
      completed: hasNotion,
      active: hasOcr && !hasNotion,
      completedMessage: 'Notion connected',
      action: {
        label: 'Set up \u2192',
        href: '/integrations/notion/setup',
      },
    },
  ];
}
