'use client';

import { useAuth, useUser } from '@clerk/nextjs';
import UserMenu from '@/components/UserMenu';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Settings, Download, Trash2, AlertTriangle, Menu, Loader2 } from 'lucide-react';
import Sidebar from '@/components/Sidebar';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';
import { trackEvent } from '@/lib/analytics';
import { Badge, Button, Card, Input, Modal, PageHeader } from '@/components/ui';
import { getAccountDataSummary, exportAccountData, deleteAccount, type AccountDataSummary } from '@/lib/api';

export default function SettingsPage() {
  const { isSignedIn, signOut } = useAuth();
  const getToken = useApiToken();
  const { user: clerkUser } = useUser();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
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
    if (!dateStr) return 'Unknown';
    return new Date(dateStr).toLocaleDateString('en-US', {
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
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <main className="flex-1 overflow-auto">
        {/* Header */}
        <PageHeader
          title="Settings"
          subtitle="Manage your account and data"
          leading={
            <button
              aria-label="Open menu"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden p-2 hover:bg-muted rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
          }
          action={
            isDevelopmentMode ? (
              <div className="text-caption text-muted-foreground p-2 bg-muted rounded-control border border-border">
                DEV MODE
              </div>
            ) : (
              isSignedIn && <UserMenu />
            )
          }
        />

        {/* Content */}
        <div className="p-6 bg-muted">
          {loading ? (
            <div className="text-center py-12">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 mx-auto border-terracotta" />
              <p className="mt-4 text-muted-foreground">Loading settings...</p>
            </div>
          ) : (
            <div className="space-y-6 max-w-3xl mx-auto">
              {/* Account Information */}
              <Card>
                <div className="flex items-center gap-3 mb-4">
                  <Settings className="w-5 h-5 text-foreground" />
                  <h2 className="text-xl font-semibold text-foreground">
                    Account Information
                  </h2>
                </div>

                <div className="space-y-3">
                  <div className="flex justify-between items-center py-2 border-b border-border">
                    <span className="text-body-sm text-muted-foreground">Email</span>
                    <span className="text-body-sm text-foreground font-medium">
                      {clerkUser?.primaryEmailAddress?.emailAddress || 'N/A'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-2 border-b border-border">
                    <span className="text-body-sm text-muted-foreground">Name</span>
                    <span className="text-body-sm text-foreground font-medium">
                      {clerkUser?.fullName || 'N/A'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-2 border-b border-border">
                    <span className="text-body-sm text-muted-foreground">Member since</span>
                    <span className="text-body-sm text-foreground font-medium">
                      {formatDate(dataSummary?.member_since ?? null)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-2">
                    <span className="text-body-sm text-muted-foreground">Subscription</span>
                    <Badge tone="success" solid>
                      {dataSummary?.subscription || 'free'}
                    </Badge>
                  </div>
                </div>
              </Card>

              {/* Data Export */}
              <Card>
                <div className="flex items-center gap-3 mb-4">
                  <Download className="w-5 h-5 text-foreground" />
                  <h2 className="text-xl font-semibold text-foreground">
                    Data Export
                  </h2>
                </div>

                <p className="mb-4 text-body-sm text-muted-foreground leading-[1.6]">
                  Download a ZIP file containing all your notebooks as PDFs and OCR text files,
                  plus account metadata. Your folder structure is preserved.
                </p>

                {dataSummary && (
                  <p className="mb-4 text-body-sm text-muted-foreground">
                    Your export will include {dataSummary.notebooks} notebook{dataSummary.notebooks !== 1 ? 's' : ''} with {dataSummary.pages} page{dataSummary.pages !== 1 ? 's' : ''}.
                  </p>
                )}

                <Button variant="primary" onClick={handleExport} disabled={exporting}>
                  {exporting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Generating export...
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      Download My Data
                    </>
                  )}
                </Button>
              </Card>

              {/* Danger Zone */}
              <div className="p-6 rounded-lg bg-destructive-bg border-2 border-destructive-border-solid">
                <div className="flex items-center gap-3 mb-4">
                  <AlertTriangle className="w-5 h-5 text-destructive-text" />
                  <h2 className="text-xl font-semibold text-destructive-text">
                    Danger Zone
                  </h2>
                </div>

                <p className="mb-2 text-body-sm text-foreground leading-[1.6]">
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
                  <Trash2 className="w-4 h-4" />
                  Delete Account
                </Button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Delete Confirmation Modal */}
      <Modal
        open={showDeleteModal}
        onClose={closeDeleteModal}
        title={
          <span className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="w-10 h-10 rounded-full flex flex-shrink-0 items-center justify-center bg-destructive-bg"
            >
              <AlertTriangle className="w-5 h-5 text-destructive-text" />
            </span>
            Delete your account?
          </span>
        }
        actions={
          <>
            <Button variant="ghost" onClick={closeDeleteModal}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDelete} disabled={!canDelete || deleting}>
              {deleting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                'Delete My Account Forever'
              )}
            </Button>
          </>
        }
      >
        {/* Download reminder */}
        <div className="p-3 rounded-lg mb-4 mt-2 flex items-start gap-3 bg-warning-light border border-warning-border">
          <Download className="w-4 h-4 mt-0.5 flex-shrink-0 text-warning-accent" />
          <div>
            <p className="text-body-sm text-warning-text font-medium m-0">
              Download your data first
            </p>
            <button
              onClick={() => {
                setShowDeleteModal(false);
                handleExport();
              }}
              className="text-caption text-warning-accent underline bg-transparent border-0 cursor-pointer p-0"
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
          <div className="mt-4 p-3 rounded-lg bg-destructive-bg border border-destructive-border-solid">
            <p className="text-body-sm text-destructive-text m-0">{deleteError}</p>
          </div>
        )}
      </Modal>
    </div>
  );
}
