import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { OnboardingChecklist, getDefaultOnboardingSteps } from '../../components/OnboardingChecklist';

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

describe('OnboardingChecklist', () => {
  it('speaks of transcribing, never OCR, and has no arrows', () => {
    render(<OnboardingChecklist steps={getDefaultOnboardingSteps({ hasOcr: false, hasNotion: false })} onDismiss={vi.fn()} />);
    expect(document.body.textContent).not.toMatch(/OCR|→/);
    expect(screen.getByText('Transcribe a page first')).toBeInTheDocument();
  });

  it('describes transcription in the first step', () => {
    render(<OnboardingChecklist steps={getDefaultOnboardingSteps({ hasOcr: false, hasNotion: false })} onDismiss={vi.fn()} />);
    expect(
      screen.getByText('Your pages are transcribed so you can search your notes and copy text from your handwriting.'),
    ).toBeInTheDocument();
  });

  it('marks a transcribed first page', () => {
    render(<OnboardingChecklist steps={getDefaultOnboardingSteps({ hasOcr: true, hasNotion: false })} onDismiss={vi.fn()} />);
    expect(screen.getAllByText('First page transcribed').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/OCR|→/);
  });

  it('links Set up to Connections without an arrow or icon', () => {
    render(<OnboardingChecklist steps={getDefaultOnboardingSteps({ hasOcr: true, hasNotion: false })} onDismiss={vi.fn()} />);
    const link = screen.getByRole('link', { name: 'Set up' });
    expect(link).toHaveAttribute('href', '/integrations');
    expect(link.querySelector('svg')).toBeNull();
  });

  it('dismisses', () => {
    const onDismiss = vi.fn();
    render(<OnboardingChecklist steps={getDefaultOnboardingSteps({ hasOcr: false, hasNotion: false })} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('button', { name: /dismiss onboarding checklist/i }));
    expect(onDismiss).toHaveBeenCalled();
  });
});
