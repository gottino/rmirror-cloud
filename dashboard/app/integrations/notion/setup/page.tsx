'use client';

import { Suspense, useEffect, useState } from 'react';
import { useApiToken } from '@/lib/useApiToken';
import UserMenu from '@/components/UserMenu';
import { useRouter, useSearchParams } from 'next/navigation';
import { Menu } from 'lucide-react';
import Sidebar from '@/components/Sidebar';
import {
  listNotionDatabases,
  listNotionPages,
  createNotionDatabase,
  selectNotionDatabase,
  NotionDatabase,
  NotionPage,
} from '@/lib/api';
import { trackEvent } from '@/lib/analytics';
import { Button, Card, PageHeader } from '@/components/ui';

function NotionSetupContent() {
  const getToken = useApiToken();
  const router = useRouter();
  const searchParams = useSearchParams();
  const databaseType = (searchParams.get('type') as 'notebooks' | 'todos') || 'notebooks';
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [step, setStep] = useState<'choose' | 'select' | 'create'>('choose');
  const [databases, setDatabases] = useState<NotionDatabase[]>([]);
  const [pages, setPages] = useState<NotionPage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create new database state
  const [newDbTitle, setNewDbTitle] = useState(
    databaseType === 'todos' ? 'rMirror Tasks' : 'rMirror Notebooks'
  );
  const [selectedParentPage, setSelectedParentPage] = useState<string>('');

  useEffect(() => {
    if (step === 'select') {
      loadDatabases();
    } else if (step === 'create') {
      loadPages();
    }
  }, [step]);

  async function loadDatabases() {
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) return;

      const data = await listNotionDatabases(token);
      setDatabases(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load databases');
    } finally {
      setLoading(false);
    }
  }

  async function loadPages() {
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) return;

      const data = await listNotionPages(token);
      setPages(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load pages');
    } finally {
      setLoading(false);
    }
  }

  async function handleSelectDatabase(databaseId: string) {
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) return;

      await selectNotionDatabase(token, databaseId, databaseType);
      trackEvent({ name: 'notion_database_configured', data: { action: 'select' } });
      router.push('/integrations?success=true');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to select database');
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateDatabase() {
    if (!newDbTitle.trim()) {
      setError('Please enter a database title');
      return;
    }

    setLoading(true);
    try {
      const token = await getToken();
      if (!token) return;

      await createNotionDatabase(
        token,
        newDbTitle,
        databaseType,
        selectedParentPage || undefined
      );
      trackEvent({ name: 'notion_database_configured', data: { action: 'create' } });
      router.push('/integrations?success=true');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create database');
    } finally {
      setLoading(false);
    }
  }

  const title = databaseType === 'todos' ? 'Notion Todos' : 'Notion Notebooks';
  const description =
    databaseType === 'todos'
      ? 'Set up a Notion database to sync your extracted todos'
      : 'Set up a Notion database to sync your notebooks';

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {/* Overlay for mobile */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <main className="flex-1 overflow-auto">
        {/* Header */}
        <PageHeader
          title={<>{title} Setup</>}
          subtitle={description}
          leading={
            <button
              aria-label="Open menu"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden p-2 hover:bg-muted rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
          }
          action={<UserMenu />}
        />

        {/* Content */}
        <div className="p-6 bg-muted">
          <div className="max-w-3xl mx-auto"
>

        {error && (
          <div className="px-4 py-3 rounded mb-6 bg-destructive-bg border border-destructive-border-solid text-destructive-text">
            {error}
            <button
              onClick={() => setError(null)}
              className="float-right text-destructive-text"
            >
              ×
            </button>
          </div>
        )}

        {/* Step 1: Choose action */}
        {step === 'choose' && (
          <div className="space-y-4">
            <Card>
              <h2 className="font-semibold text-lg mb-2">Select Existing Database</h2>
              <p className="text-sm text-muted-foreground mb-4">
                Choose from your existing Notion databases
              </p>
              <Button onClick={() => setStep('select')} variant="primary">
                Browse Databases
              </Button>
            </Card>

            <Card>
              <h2 className="font-semibold text-lg mb-2">Create New Database</h2>
              <p className="text-sm text-muted-foreground mb-4">
                Create a new database configured for rMirror sync
              </p>
              <Button onClick={() => setStep('create')} variant="secondary">
                Create Database
              </Button>
            </Card>

            <button
              onClick={() => router.push('/integrations')}
              className="w-full px-4 py-2 text-muted-foreground hover:text-foreground"
            >
              ← Back to Integrations
            </button>
          </div>
        )}

        {/* Step 2: Select existing database */}
        {step === 'select' && (
          <div>
            <button
              onClick={() => setStep('choose')}
              className="mb-4 text-muted-foreground hover:text-foreground"
            >
              ← Back
            </button>

            {loading ? (
              <div className="flex justify-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-terracotta"></div>
              </div>
            ) : databases.length === 0 ? (
              <Card className="text-center">
                <p className="text-muted-foreground mb-4">No databases found</p>
                <Button onClick={() => setStep('create')} variant="primary">
                  Create New Database
                </Button>
              </Card>
            ) : (
              <div className="space-y-3">
                {databases.map((db) => (
                  <div
                    key={db.id}
                    className="rounded-card border border-border bg-card shadow-card p-4 hover:shadow-raised transition-shadow cursor-pointer"
                    onClick={() => handleSelectDatabase(db.id)}
                  >
                    <h3 className="font-semibold">{db.title}</h3>
                    <p className="text-sm text-muted-foreground">
                      Created: {new Date(db.created_time).toLocaleDateString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Step 3: Create new database */}
        {step === 'create' && (
          <Card>
            <button
              onClick={() => setStep('choose')}
              className="mb-4 text-muted-foreground hover:text-foreground"
            >
              ← Back
            </button>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-2">
                  Database Title
                </label>
                <input
                  type="text"
                  value={newDbTitle}
                  onChange={(e) => setNewDbTitle(e.target.value)}
                  className="w-full px-3 py-2 border border-input bg-card text-foreground rounded-md focus:outline-none focus:ring-2 focus:ring-ring"
                  placeholder="Enter database name"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">
                  Parent Page (Optional)
                </label>
                <select
                  value={selectedParentPage}
                  onChange={(e) => setSelectedParentPage(e.target.value)}
                  className="w-full px-3 py-2 border border-input bg-card text-foreground rounded-md focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="">Create new "rMirror" page</option>
                  {pages.map((page) => (
                    <option key={page.id} value={page.id}>
                      {page.title}
                    </option>
                  ))}
                </select>
                <p className="text-sm text-muted-foreground mt-1">
                  If not selected, a new "rMirror" page will be created to organize your content
                </p>
              </div>

              <Button
                onClick={handleCreateDatabase}
                disabled={loading}
                variant="primary"
                className="w-full"
              >
                {loading ? 'Creating...' : 'Create Database'}
              </Button>
            </div>
          </Card>
        )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function NotionSetupPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-screen bg-muted">
          <div className="rounded-lg shadow-lg p-8 bg-card border border-border">
            <div className="flex justify-center mb-4">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-terracotta"></div>
            </div>
            <h2 className="text-xl font-semibold text-center text-foreground">Loading...</h2>
          </div>
        </div>
      }
    >
      <NotionSetupContent />
    </Suspense>
  );
}
