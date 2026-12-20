'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  Download,
  CheckCircle,
  Monitor,
  Loader2,
  ArrowRight,
  ArrowLeft,
  ExternalLink,
  FolderOpen,
  ShieldCheck,
  KeyRound,
  Info,
} from 'lucide-react';
import {
  getLatestAgentVersion,
  getAgentStatus,
  getNotebooksTree,
  getQuotaStatus,
  trackAgentDownload,
  type AgentVersionInfo,
  type QuotaStatus,
  type NotebookTreeNode,
} from '@/lib/api';
import { useApiQuery } from '@/lib/useApiQuery';
import { trackEvent } from '@/lib/analytics';
import { DOWNLOAD_UNAVAILABLE_MESSAGE } from '@/lib/agentDownload';
import {
  WIZARD_STEPS,
  WIZARD_POLL_MS,
  allowanceLine,
  downloadFileName,
  firstSyncState,
  initialWizardStep,
  minimumMacOSLabel,
  stepIndex,
  syncBaseline,
  type NotebookUpload,
  type SyncBaseline,
  type WizardProgress,
  type WizardStep,
} from '@/lib/setupWizard';
import { Button, buttonClasses } from '@/components/ui';
import { cn } from '@/lib/cn';

interface SetupWizardProps {
  getToken: () => Promise<string | null>;
  onComplete: () => void;
  onboardingProgress?: WizardProgress;
}

function StepNumber({ n }: { n: number }) {
  return (
    <span className="flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold bg-primary text-primary-foreground">
      {n}
    </span>
  );
}

function ProgressSteps({ current }: { current: WizardStep }) {
  const currentIndex = stepIndex(current);
  return (
    <ol className="flex items-start gap-2 mb-12" aria-label="Setup progress">
      {WIZARD_STEPS.map(({ step, label }, index) => {
        const reached = currentIndex >= index;
        const done = currentIndex > index;
        return (
          <li key={step} className="flex items-start gap-2" aria-current={index === currentIndex ? 'step' : undefined}>
            <div className="flex flex-col items-center gap-1.5 w-16">
              <div
                className={cn(
                  'w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium transition-all',
                  reached ? 'bg-terracotta text-primary-foreground' : 'bg-muted text-muted-foreground border-2 border-border',
                )}
              >
                {done ? <CheckCircle className="w-4 h-4" /> : index + 1}
              </div>
              <span
                className={cn(
                  'text-xs',
                  reached ? 'text-foreground' : 'text-muted-foreground',
                  index === currentIndex ? 'font-semibold' : 'font-normal',
                )}
              >
                {label}
              </span>
            </div>
            {index < WIZARD_STEPS.length - 1 && (
              <div
                className={cn('w-6 h-0.5 mt-4', done ? 'bg-terracotta' : 'bg-border')}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function SetupWizard({ getToken, onComplete, onboardingProgress }: SetupWizardProps) {
  // Derived from backend milestones so a refresh resumes at the right step
  const [step, setStep] = useState<WizardStep>(() => initialWizardStep(onboardingProgress));
  const [agentConnected, setAgentConnected] = useState(false);
  const [tree, setTree] = useState<NotebookTreeNode[] | null>(null);
  const [baseline, setBaseline] = useState<SyncBaseline | null>(null);
  const [fetchFailures, setFetchFailures] = useState(0);
  // Set only when the sync step is entered, so an effect re-run cannot restart the help timer
  const syncStartedAtRef = useRef<number>(Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [arrived, setArrived] = useState<NotebookUpload | null>(null);
  const downloadTrackedRef = useRef(false);

  const versionQuery = useApiQuery<AgentVersionInfo>('agent-version', (signal) => getLatestAgentVersion(signal));
  const macosUrl = versionQuery.data?.platforms.macos?.url;
  const version = versionQuery.data?.version;
  const downloadName = downloadFileName(macosUrl);
  const minimumMacOS = minimumMacOSLabel(versionQuery.data?.platforms.macos?.min_os);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);

  // Sync step: show the account's real page allowance (never a fixed number)
  useEffect(() => {
    if (step !== 'sync') return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const status = await getQuotaStatus(token);
        if (!cancelled) setQuota(status);
      } catch {
        // The line falls back to wording without numbers
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [step, getToken]);

  // Download + Connect screen: poll for the Mac app from the moment it is shown
  useEffect(() => {
    if (step !== 'download' && step !== 'connect') return;
    let cancelled = false;
    let interval: ReturnType<typeof setInterval> | undefined;
    let advanceTimer: ReturnType<typeof setTimeout> | undefined;

    const checkAgent = async () => {
      try {
        const token = await getToken();
        if (!token || cancelled) return;
        const status = await getAgentStatus(token);
        if (cancelled || !status.has_agent_connected) return;
        setAgentConnected(true);
        clearInterval(interval);
        // Brief "Mac connected" confirmation before moving on
        advanceTimer = setTimeout(() => setStep('sync'), 1500);
      } catch {
        // Retry on the next poll
      }
    };

    void checkAgent();
    interval = setInterval(checkAgent, WIZARD_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
      if (advanceTimer) clearTimeout(advanceTimer);
    };
  }, [step, getToken]);

  // Entering the sync step: start the timer and forget the previous snapshot
  useEffect(() => {
    if (step !== 'sync') return;
    syncStartedAtRef.current = Date.now();
    setNow(syncStartedAtRef.current);
    setTree(null);
    setBaseline(null);
    setFetchFailures(0);
  }, [step]);

  // Sync screen: poll the notebook tree until the first notebook arrives
  useEffect(() => {
    if (step !== 'sync') return;
    let cancelled = false;

    const checkNotebooks = async () => {
      try {
        const token = await getToken();
        if (cancelled) return;
        if (!token) throw new Error('No session token');
        const data = await getNotebooksTree(token);
        if (cancelled) return;
        setTree(data.tree);
        // What was already there when the step opened does not count as arriving
        setBaseline((prev) => prev ?? syncBaseline(data.tree));
        setFetchFailures(0);
      } catch {
        // Retry on the next poll
        if (!cancelled) setFetchFailures((n) => n + 1);
      } finally {
        if (!cancelled) setNow(Date.now());
      }
    };

    void checkNotebooks();
    const interval = setInterval(checkNotebooks, WIZARD_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [step, getToken]);

  const syncState =
    step === 'sync'
      ? firstSyncState({ tree, baseline, waitedMs: now - syncStartedAtRef.current, fetchFailures })
      : null;

  const finishWith = useCallback((upload: NotebookUpload) => {
    setArrived(upload);
    setStep('done');
  }, []);

  // Advance on its own once a notebook has fully arrived
  const arrivedUpload = syncState?.phase === 'arrived' ? syncState.upload : null;
  useEffect(() => {
    if (arrivedUpload) finishWith(arrivedUpload);
  }, [arrivedUpload, finishWith]);

  const handleDownloadClick = useCallback(() => {
    // The <a href> starts the download; this only records it (once) and moves on
    setStep('connect');
    if (downloadTrackedRef.current) return;
    downloadTrackedRef.current = true;
    trackEvent({ name: 'agent_downloaded' });
    void (async () => {
      const token = await getToken();
      if (token) await trackAgentDownload(token);
    })().catch((err) => console.error('Failed to record the download:', err));
  }, [getToken]);

  const onInstallScreen = step === 'download' || step === 'connect';

  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center px-4 py-12">
      <ProgressSteps current={step} />

      <div className="w-full max-w-lg">
        {onInstallScreen && (
          <div className="text-center">
            <div className={cn('w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6', agentConnected ? 'bg-sage-green-light' : 'bg-terracotta-light')}>
              {agentConnected ? (
                <CheckCircle className="w-8 h-8 text-success" />
              ) : (
                <Monitor className="w-8 h-8 text-primary" />
              )}
            </div>
            <h1 className="text-2xl font-bold mb-3 text-foreground">
              {agentConnected ? 'Mac connected' : 'Install rMirror for Mac'}
            </h1>
            <p className={cn('text-base mb-6', agentConnected ? 'text-success' : 'text-muted-foreground')}>
              {agentConnected
                ? 'rMirror is running and connected to your account.'
                : 'Your reMarkable notebooks, searchable and synced to Notion. Setup takes a few minutes.'}
            </p>

            {!agentConnected && (
              <>
                <p className="text-sm mb-4 flex items-center justify-center gap-1.5 text-foreground">
                  <Info className="w-4 h-4 flex-shrink-0 text-muted-foreground" />
                  Before you start: have the reMarkable desktop app installed and synced on this Mac.
                </p>

                <div className="rounded-xl p-6 mb-6 bg-muted border border-border">
                  {macosUrl ? (
                    <>
                      <a
                        href={macosUrl}
                        onClick={handleDownloadClick}
                        className={buttonClasses('primary', 'lg')}
                      >
                        <Download className="w-4 h-4" />
                        Download for macOS
                      </a>
                      {version && (
                        <p className="text-xs mt-3 text-muted-foreground">
                          Version {version}
                          {minimumMacOS && <> &middot; {minimumMacOS}</>} &middot; Windows support coming soon
                        </p>
                      )}
                      {step === 'connect' && (
                        <p className="text-sm mt-3 text-muted-foreground">
                          Download didn&apos;t start?{' '}
                          <a href={macosUrl} onClick={handleDownloadClick} className="underline text-primary">
                            Download again
                          </a>
                        </p>
                      )}
                    </>
                  ) : versionQuery.error ? (
                    <div role="alert">
                      <p className="text-sm mb-3 text-warning-text">{DOWNLOAD_UNAVAILABLE_MESSAGE}</p>
                      <button
                        onClick={() => void versionQuery.reload()}
                        className="text-sm underline hover:opacity-80 text-primary"
                      >
                        Try again
                      </button>
                    </div>
                  ) : (
                    <Button variant="primary" size="lg" disabled>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Download for macOS
                    </Button>
                  )}
                </div>

                <div className="text-left rounded-xl p-6 mb-4 bg-muted border border-border">
                  <ol className="space-y-4">
                    <li className="flex gap-3">
                      <StepNumber n={1} />
                      <div>
                        <p className="font-medium text-foreground">Open the downloaded file</p>
                        <p className="text-sm text-muted-foreground">
                          {downloadName ? (
                            <>
                              Double-click{' '}
                              <code className="px-1 py-0.5 rounded text-xs bg-border">
                                {downloadName}
                              </code>{' '}
                              in your Downloads folder
                            </>
                          ) : (
                            <>Double-click the rMirror file (its name ends in .dmg) in your Downloads folder</>
                          )}
                        </p>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <StepNumber n={2} />
                      <div>
                        <p className="font-medium text-foreground">Drag rMirror to Applications</p>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <StepNumber n={3} />
                      <div>
                        <p className="font-medium text-foreground">Open rMirror</p>
                        <p className="text-sm text-muted-foreground">
                          Start it from Applications. Its window opens by itself the first time; later, click the
                          rMirror icon in the menu bar and choose &quot;Open rMirror&quot;.
                        </p>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <StepNumber n={4} />
                      <div>
                        <p className="font-medium text-foreground">Sign in</p>
                        <p className="text-sm text-muted-foreground">
                          Click &quot;Sign in&quot; in the rMirror window and sign in with this account in your browser.
                        </p>
                      </div>
                    </li>
                  </ol>
                </div>

                <div className="text-left rounded-xl p-5 mb-4 flex gap-3 bg-warning-light border border-warning-border">
                  <ShieldCheck className="w-6 h-6 flex-shrink-0 text-warning-accent" />
                  <div>
                    <p className="font-medium mb-1 text-warning-text">
                      macOS will ask if you want to open rMirror
                    </p>
                    <p className="text-sm text-warning-text">
                      Because rMirror comes from the internet, macOS asks &quot;Are you sure you want to open it?&quot;
                      the first time. Click &quot;Open&quot;. rMirror is signed and notarized by Apple.
                    </p>
                  </div>
                </div>

                <div className="text-left rounded-xl p-5 mb-6 flex gap-3 bg-muted border border-border">
                  <KeyRound className="w-6 h-6 flex-shrink-0 text-primary" />
                  <p className="text-sm text-muted-foreground">
                    rMirror will ask for permission to read your reMarkable folder (Full Disk Access in System Settings).
                    It needs this to find your notebooks, and the app guides you through each step.
                  </p>
                </div>

                <div className="flex items-center justify-center gap-2 mb-6 text-muted-foreground" role="status">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="text-sm">Waiting for your Mac to connect…</span>
                </div>

                <div className="flex justify-end">
                  <button
                    onClick={() => setStep('sync')}
                    className="text-sm underline hover:opacity-80 text-muted-foreground"
                  >
                    I already have rMirror installed and signed in
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {step === 'sync' && syncState && (
          <div className="text-center">
            <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6 bg-terracotta-light">
              <FolderOpen className="w-8 h-8 text-primary" />
            </div>
            <h1 className="text-2xl font-bold mb-3 text-foreground">
              Sync your first notebooks
            </h1>
            <p className="text-base mb-6 text-muted-foreground">
              In the rMirror window on your Mac, press the button under the suggested notebooks. It reads like
              &quot;Sync 3 notebooks (23 pages)&quot;. Can&apos;t see the window? Click the rMirror icon in the
              menu bar and choose &quot;Open rMirror&quot;.
            </p>

            <div className="rounded-xl p-6 mb-6 text-left bg-muted border border-border" role="status" aria-live="polite">
              {syncState.phase === 'waiting' ? (
                <div className="flex items-center justify-center gap-2 text-muted-foreground">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="text-sm">
                    {syncState.unreachable
                      ? "Can't reach rMirror right now. We'll keep trying."
                      : syncState.existing
                        ? 'Waiting for new notebooks…'
                        : 'Waiting for your first notebook…'}
                  </span>
                </div>
              ) : (
                <UploadProgress upload={syncState.upload} />
              )}
            </div>

            {syncState.phase === 'waiting' && syncState.existing && (
              <div className="rounded-xl p-5 mb-6 text-left border border-sage-green bg-sage-green-light">
                <p className="font-medium mb-1 text-foreground">
                  Your notebooks are already here
                </p>
                <p className="text-sm mb-3 text-muted-foreground">
                  rMirror has already synced notebooks to your account. Anything new you sync from your Mac appears
                  next to them.
                </p>
                <div className="flex flex-wrap gap-4 items-center">
                  <Button variant="primary" onClick={onComplete}>
                    Go to all notebooks
                    <ArrowRight className="w-4 h-4" />
                  </Button>
                  <Link
                    href={`/notebooks/${syncState.existing.id}`}
                    className="text-sm underline hover:opacity-80 text-primary"
                  >
                    Open {syncState.existing.name}
                  </Link>
                </div>
              </div>
            )}

            {syncState.phase === 'waiting' && syncState.showHelp && (
              <div className="rounded-xl p-5 mb-6 text-left bg-warning-light border border-warning-border">
                <p className="font-medium mb-2 text-warning-text">
                  Nothing has arrived yet. Please check:
                </p>
                <ul className="text-sm space-y-1.5 list-disc pl-5 text-warning-text">
                  <li>rMirror is open on your Mac: click its menu bar icon and choose &quot;Open rMirror&quot;.</li>
                  <li>
                    You pressed the button under the notebook list in the rMirror window (it starts with
                    &quot;Sync&quot; or &quot;Upload&quot;).
                  </li>
                  <li>
                    rMirror is allowed to read your reMarkable folder. If it asked for Full Disk Access, finish its
                    steps in System Settings.
                  </li>
                  <li>The reMarkable desktop app is installed and has synced your notebooks to this Mac.</li>
                </ul>
                <p className="text-sm mt-3 text-warning-text">
                  Still stuck? Write to{' '}
                  <a href="mailto:support@rmirror.io" className="underline">support@rmirror.io</a>.
                </p>
              </div>
            )}

            {syncState.phase === 'uploading' && (
              <Button variant="primary" size="lg" onClick={() => finishWith(syncState.upload)} className="mb-6">
                Continue
                <ArrowRight className="w-4 h-4" />
              </Button>
            )}

            <div className="rounded-xl p-5 mb-6 text-left bg-muted border border-border">
              <p className="text-sm text-muted-foreground">
                {allowanceLine(quota)}
              </p>
            </div>

            {!agentConnected && (
              <button
                onClick={() => setStep('connect')}
                className="flex items-center gap-1 text-sm hover:opacity-80 mx-auto text-muted-foreground"
              >
                <ArrowLeft className="w-4 h-4" /> Back to install steps
              </button>
            )}
          </div>
        )}

        {step === 'done' && arrived && (
          <div className="text-center">
            <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6 bg-sage-green-light">
              <CheckCircle className="w-8 h-8 text-success" />
            </div>
            <h1 className="text-2xl font-bold mb-3 text-foreground">
              You&apos;re All Set!
            </h1>
            <p className="text-base mb-8 text-muted-foreground">
              <strong className="text-foreground">{arrived.name}</strong> has arrived.{' '}
              {arrived.pendingQuotaPages > 0
                ? `${arrived.pendingQuotaPages === arrived.uploadedPages ? 'Its pages' : `${arrived.pendingQuotaPages} of its pages`} will be turned into text when your monthly page allowance resets; you can already see the handwriting.`
                : 'Its handwriting is turned into text in the background; this takes a minute or two.'}{' '}
              rMirror keeps running in your menu bar, so you don&apos;t need to keep this page open.
            </p>

            <div className="flex flex-col gap-3 items-center">
              <Link
                href={`/notebooks/${arrived.id}`}
                className={buttonClasses('primary', 'lg')}
              >
                Open {arrived.name}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <button
                onClick={onComplete}
                className="text-sm hover:opacity-80 text-foreground"
              >
                Go to all notebooks
              </button>
              <a
                href="/integrations/notion/setup"
                className="flex items-center gap-1 text-sm hover:opacity-80 text-primary"
              >
                Connect Notion <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function UploadProgress({ upload }: { upload: NotebookUpload }) {
  const percent = upload.totalPages > 0 ? Math.min(100, Math.round((upload.uploadedPages / upload.totalPages) * 100)) : 0;
  return (
    <div>
      <p className="text-sm mb-2 text-foreground">
        <strong>{upload.name}</strong> &middot; {upload.uploadedPages} of {upload.totalPages} pages uploaded
      </p>
      <div
        className="h-2 rounded-full overflow-hidden bg-border"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={upload.totalPages}
        aria-valuenow={upload.uploadedPages}
      >
        <div className="h-full transition-all bg-terracotta" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
