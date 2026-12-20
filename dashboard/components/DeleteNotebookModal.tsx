'use client';

import { useEffect, useState } from 'react';
import { X, Trash2, Loader2, CheckCircle } from 'lucide-react';
import { deleteNotebook, type DeleteNotebookResponse } from '@/lib/api';
import { Button, Modal } from '@/components/ui';

interface DeleteNotebookModalProps {
  isOpen: boolean;
  onClose: () => void;
  notebook: {
    id: number;
    visible_name: string;
    page_count: number;
  } | null;
  hasNotion: boolean;
  getToken: () => Promise<string | null>;
  onDeleted: () => void;
}

export function DeleteNotebookModal({
  isOpen,
  onClose,
  notebook,
  hasNotion,
  getToken,
  onDeleted,
}: DeleteNotebookModalProps) {
  const [cleanupNotion, setCleanupNotion] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<DeleteNotebookResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reset state when modal opens/closes
  useEffect(() => {
    if (!isOpen) {
      setCleanupNotion(false);
      setDeleting(false);
      setResult(null);
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen || !notebook) return null;

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        setError('Authentication expired. Please refresh the page.');
        setDeleting(false);
        return;
      }
      const res = await deleteNotebook(token, notebook.id, cleanupNotion);
      setResult(res);
      // Auto-close after showing success
      setTimeout(() => {
        onDeleted();
        onClose();
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete notebook');
      setDeleting(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!deleting}
      className={result ? 'relative text-center' : 'relative'}
      title={
        result ? (
          <>
            <CheckCircle className="w-12 h-12 mx-auto mb-4 text-success" />
            Notebook deleted
          </>
        ) : (
          <>
            <span className="w-12 h-12 rounded-full flex items-center justify-center mb-4 bg-muted">
              <Trash2 className="w-6 h-6 text-foreground" />
            </span>
            Delete &ldquo;{notebook.visible_name}&rdquo;?
          </>
        )
      }
      actions={
        result ? undefined : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDelete} disabled={deleting}>
              {deleting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Deleting…
                </>
              ) : (
                'Delete for good'
              )}
            </Button>
          </>
        )
      }
    >
      {/* Close button */}
      {!deleting && (
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-2 rounded-lg hover:bg-muted transition-colors z-10 text-muted-foreground"
          aria-label="Close dialog"
        >
          <X className="w-5 h-5" />
        </button>
      )}

      {result ? (
        /* Success state */
        <p>
          {result.pages_deleted} pages removed, {result.sync_records_deleted} sync records cleaned up
        </p>
      ) : (
        /* Confirmation state */
        <>
          <p className="mt-2 mb-4 leading-relaxed">
            This will permanently delete:
          </p>
          <ul className="text-foreground mb-4 pl-5 leading-[1.8]">
            <li>{notebook.page_count} pages and their transcripts</li>
            <li>All generated PDFs</li>
            <li>Sync history to integrations</li>
          </ul>
          <div className="p-3 rounded-lg bg-muted border border-border">
            You can re-sync this notebook from your reMarkable, but transcribing its pages again uses this month’s pages again.
          </div>

          {/* Notion checkbox */}
          {hasNotion && (
            <label className="flex items-center gap-2 mt-4 cursor-pointer text-foreground">
              <input
                type="checkbox"
                checked={cleanupNotion}
                onChange={(e) => setCleanupNotion(e.target.checked)}
                className="rounded accent-primary"
              />
              Also remove from Notion
            </label>
          )}

          {error && (
            <p role="alert" className="mt-3 text-status-wait">
              {error}
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
