'use client';

import { useAuth, useUser } from '@clerk/nextjs';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Trash2, Loader2 } from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { trackEvent } from '@/lib/analytics';
import { useQuota } from '@/lib/quota-context';
import { planLabel } from '@/lib/plan';
import { parseServerDate } from '@/lib/serverDate';
import { Button, Card, Input, Modal, PageHeader } from '@/components/ui';
import { getAccountDataSummary, exportAccountData, deleteAccount, type AccountDataSummary } from '@/lib/api';

export default function SettingsPage() {
  const { isSignedIn, signOut } = useAuth();
  const getToken = useApiToken();
  const { user: clerkUser } = useUser();
  const router = useRouter();
  const { quota } = useQuota();
  const [dataSummary, setDataSummary] = useState<AccountDataSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deleteUnderstood, setDeleteUnderstood] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const isDevelopmentMode = isDevAuthMode();
  const effectiveIsSignedIn = isDevelopmentMode || isSignedIn;

  const getAuthToken = async (): Promise<string> => {
    const token = await getToken();
    if (!token && !isDevelopmentMode) throw new Error('Failed to get authentication token');
    return token ?? '';
  };

  useEffect(() => {
    const fetchSummary = async () => {
      if (!effectiveIsSignedIn) {
        setLoading(false);
        return;
      }

      try {
        const token = await getAuthToken();
        setDataSummary(await getAccountDataSummary(token));
      } catch (err) {
        console.error('Error fetching data summary:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchSummary();
  }, [effectiveIsSignedIn]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const token = await getAuthToken();
      const { blob, filename } = await exportAccountData(token);

      trackEvent({ name: 'data_exported' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename
        || `rmirror-export-${new Date().toISOString().split('T')[0]}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export error:', err);
    } finally {
      setExporting(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError('');
    try {
      const token = await getAuthToken();
      await deleteAccount(token, deleteConfirmation);

      // Sign out and redirect to landing page
      if (signOut) {
        await signOut();
      }
      router.push('/?deleted=true');
    } catch (err: any) {
      setDeleteError(err.message || 'Failed to delete account');
    } finally {
      setDeleting(false);
    }
  };

  const formatDate = (dateStr: string | null) => {
    const date = parseServerDate(dateStr);
    if (!date) return 'Unknown';
    return date.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const canDelete = deleteConfirmation === 'delete my account' && deleteUnderstood;

  const closeDeleteModal = () => {
    setShowDeleteModal(false);
    setDeleteConfirmation('');
    setDeleteUnderstood(false);
    setDeleteError('');
  };

  return (
    <AppShell>

      <main className="flex-1 overflow-auto">
        <PageHeader
          title="Settings"
          subtitle="Manage your account and data"
        />

        <div className="p-6">
          {loading ? (
            <div className="py-12 text-center">
              <div className="mx-auto h-12 w-12 animate-spin rounded-full border-b-2 border-primary" />
              <p className="mt-4 text-muted-foreground">Loading settings...</p>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6">
              <Card>
                <h2 className="mb-4 font-display text-xl font-bold text-foreground">Account</h2>

                <dl className="m-0">
                  <div className="flex items-center justify-between border-b border-border py-2">
                    <dt className="text-body-sm text-muted-foreground">Email</dt>
                    <dd className="m-0 text-body-sm font-medium text-foreground">
                      {clerkUser?.primaryEmailAddress?.emailAddress || 'N/A'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-border py-2">
                    <dt className="text-body-sm text-muted-foreground">Name</dt>
                    <dd className="m-0 text-body-sm font-medium text-foreground">
                      {clerkUser?.fullName || 'N/A'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between border-b border-border py-2">
                    <dt className="text-body-sm text-muted-foreground">Member since</dt>
                    <dd className="m-0 text-body-sm font-medium text-foreground">
                      {formatDate(dataSummary?.member_since ?? null)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-body-sm text-muted-foreground">Plan</dt>
                    <dd className="m-0 text-body-sm font-medium text-foreground">
                      {planLabel(dataSummary?.subscription, quota?.is_beta)}
                    </dd>
                  </div>
                </dl>
              </Card>

              <Card>
                <h2 className="mb-4 font-display text-xl font-bold text-foreground">Export your data</h2>

                <p className="mb-4 text-body-sm leading-[1.6] text-muted-foreground">
                  Download a ZIP file containing all your notebooks as PDFs and transcripts as text files,
                  plus account metadata. Your folder structure is preserved.
                </p>

                {dataSummary && (
                  <p className="mb-4 text-body-sm text-muted-foreground">
                    Your export will include {dataSummary.notebooks} notebook{dataSummary.notebooks !== 1 ? 's' : ''} with {dataSummary.pages} page{dataSummary.pages !== 1 ? 's' : ''}.
                  </p>
                )}

                <Button variant="secondary" onClick={handleExport} disabled={exporting}>
                  {exporting ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Generating export...
                    </>
                  ) : (
                    <>
                      <Download />
                      Download my data
                    </>
                  )}
                </Button>
              </Card>

              <Card>
                <h2 className="mb-4 font-display text-xl font-bold text-foreground">Delete account</h2>

                <p className="mb-2 text-body-sm leading-[1.6] text-foreground">
                  Permanently delete your account and all associated data. This action is
                  <strong> immediate and irreversible</strong>.
                </p>

                {dataSummary && (
                  <p className="mb-4 text-body-sm text-muted-foreground">
                    This will delete {dataSummary.notebooks} notebook{dataSummary.notebooks !== 1 ? 's' : ''}, {dataSummary.pages} page{dataSummary.pages !== 1 ? 's' : ''}, {dataSummary.files} stored file{dataSummary.files !== 1 ? 's' : ''}
                    {dataSummary.integrations.length > 0 && (
                      <>, and disconnect {dataSummary.integrations.join(', ')} integration{dataSummary.integrations.length !== 1 ? 's' : ''}</>
                    )}
                    .
                  </p>
                )}

                <Button variant="danger" onClick={() => setShowDeleteModal(true)}>
                  <Trash2 />
                  Delete account
                </Button>
              </Card>
            </div>
          )}
        </div>
      </main>

      {/* Delete Confirmation Modal */}
      <Modal
        open={showDeleteModal}
        onClose={closeDeleteModal}
        title="Delete your account?"
        actions={
          <>
            <Button variant="ghost" onClick={closeDeleteModal}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDelete} disabled={!canDelete || deleting}>
              {deleting ? (
                <>
                  <Loader2 className="animate-spin" />
                  Deleting...
                </>
              ) : (
                'Delete my account forever'
              )}
            </Button>
          </>
        }
      >
        {/* Download reminder */}
        <div className="mb-4 mt-2 flex items-start gap-3 rounded-control border border-border bg-muted p-3">
          <Download className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
          <div>
            <p className="m-0 text-body-sm font-medium text-foreground">
              Download your data first
            </p>
            <button
              onClick={() => {
                setShowDeleteModal(false);
                handleExport();
              }}
              className="cursor-pointer border-0 bg-transparent p-0 text-caption text-foreground underline"
            >
              Export my data before deleting
            </button>
          </div>
        </div>

        <p className="mb-4 text-body-sm text-muted-foreground leading-[1.6]">
          All your notebooks, pages, files, and integration data will be
          permanently removed. Your Notion pages will <strong>not</strong> be affected.
        </p>

        {/* Confirmation input */}
        <Input
          label={<>Type <strong>delete my account</strong> to confirm:</>}
          type="text"
          value={deleteConfirmation}
          onChange={(e) => setDeleteConfirmation(e.target.value)}
          placeholder="delete my account"
          wrapperClassName="mb-4"
        />

        {/* Checkbox */}
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={deleteUnderstood}
            onChange={(e) => setDeleteUnderstood(e.target.checked)}
            className="mt-0.5 accent-destructive"
          />
          <span className="text-body-sm text-foreground">
            I understand this action is permanent and cannot be undone
          </span>
        </label>

        {deleteError && (
          <div className="mt-4 rounded-control border border-border bg-muted p-3">
            <p className="m-0 text-body-sm text-status-wait">{deleteError}</p>
          </div>
        )}
      </Modal>
    </AppShell>
  );
}
