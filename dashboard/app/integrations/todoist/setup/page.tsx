'use client';

import { Suspense, useEffect, useState } from 'react';
import { useApiToken } from '@/lib/useApiToken';
import UserMenu from '@/components/UserMenu';
import { useRouter } from 'next/navigation';
import { Menu } from 'lucide-react';
import Sidebar from '@/components/Sidebar';
import { getTodoistProjects, setTodoistProject, createTodoistProject, TodoistProject } from '@/lib/api';
import { trackEvent } from '@/lib/analytics';
import { cn } from '@/lib/cn';
import { Button, Card, PageHeader } from '@/components/ui';

function TodoistSetupContent() {
  const getToken = useApiToken();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [projects, setProjects] = useState<TodoistProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadProjects();
  }, []);

  async function loadProjects() {
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) return;

      const data = await getTodoistProjects(token);
      setProjects(data);

      // Pre-select inbox project if available
      const inbox = data.find((p) => p.is_inbox_project);
      if (inbox) {
        setSelectedProjectId(inbox.id);
      } else if (data.length > 0) {
        setSelectedProjectId(data[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateProject() {
    setCreating(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) return;

      const newProject = await createTodoistProject(token, 'reMarkable Notes');
      setProjects((prev) => [newProject, ...prev]);
      setSelectedProjectId(newProject.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  }

  async function handleSave() {
    if (!selectedProjectId) {
      setError('Please select a project');
      return;
    }

    const project = projects.find((p) => p.id === selectedProjectId);
    if (!project) return;

    setSaving(true);
    try {
      const token = await getToken();
      if (!token) return;

      await setTodoistProject(token, project.id, project.name);
      trackEvent({ name: 'todoist_project_configured', data: { project_id: project.id } });
      router.push('/integrations?success=true');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save project selection');
    } finally {
      setSaving(false);
    }
  }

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
          title="Todoist Setup"
          subtitle="Choose which Todoist project to sync your todos into"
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
          <div className="max-w-3xl mx-auto">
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

            <Card>
              <h2 className="font-semibold text-lg mb-2 text-foreground">
                Select a Project
              </h2>
              <p className="text-sm mb-6 text-muted-foreground">
                Extracted todos from your reMarkable notebooks will be added to this project.
              </p>

              {loading ? (
                <div className="flex justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-terracotta"></div>
                </div>
              ) : projects.length === 0 ? (
                <div className="text-center py-6">
                  <p className="mb-4 text-muted-foreground">
                    No projects found in your Todoist account.
                  </p>
                  <Button onClick={() => router.push('/integrations')} variant="ghost">
                    ← Back to Integrations
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  <button
                    onClick={handleCreateProject}
                    disabled={creating}
                    className="w-full px-4 py-3 rounded-md text-sm font-medium transition-colors border-2 border-dashed disabled:opacity-50 border-terracotta text-primary bg-transparent"
                  >
                    {creating ? 'Creating...' : '+ Create "reMarkable Notes" project'}
                  </button>

                  <div className="space-y-2">
                    {projects.map((project) => (
                      <label
                        key={project.id}
                        className={cn(
                          'flex items-center gap-3 p-3 rounded-md cursor-pointer transition-colors border',
                          selectedProjectId === project.id
                            ? 'border-terracotta bg-terracotta-light'
                            : 'border-border bg-card',
                        )}
                      >
                        <input
                          type="radio"
                          name="project"
                          value={project.id}
                          checked={selectedProjectId === project.id}
                          onChange={() => setSelectedProjectId(project.id)}
                          className="sr-only"
                        />
                        <div
                          className={cn(
                            'w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0',
                            selectedProjectId === project.id ? 'border-terracotta' : 'border-border',
                          )}
                        >
                          {selectedProjectId === project.id && (
                            <div
                              className="w-2 h-2 rounded-full bg-terracotta"
                            />
                          )}
                        </div>
                        <div className="flex-1">
                          <span className="font-medium text-foreground">
                            {project.name}
                          </span>
                          {project.is_inbox_project && (
                            <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-amber-gold-light text-amber-deep">
                              Inbox
                            </span>
                          )}
                        </div>
                      </label>
                    ))}
                  </div>

                  <div className="flex gap-3 pt-2">
                    <Button
                      onClick={handleSave}
                      disabled={saving || !selectedProjectId}
                      variant="primary"
                    >
                      {saving ? 'Saving...' : 'Save Project'}
                    </Button>
                    <Button onClick={() => router.push('/integrations')} variant="ghost">
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function TodoistSetupPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-screen bg-muted">
          <div className="rounded-lg shadow-lg p-8 bg-card border border-border">
            <div className="flex justify-center mb-4">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-terracotta"></div>
            </div>
            <h2 className="text-xl font-semibold text-center text-foreground">
              Loading...
            </h2>
          </div>
        </div>
      }
    >
      <TodoistSetupContent />
    </Suspense>
  );
}
