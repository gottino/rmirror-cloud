'use client';

import { useAuth } from '@clerk/nextjs';
import { Suspense, useCallback, useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/shell/AppShell';
import { TodosView } from '@/components/todos/TodosView';
import { Skeleton } from '@/components/Skeleton';
import { folderFilter, pathForFolder, shouldDropFolderParam } from '@/lib/folders';
import { getNotebooksTree, type NotebookTree } from '@/lib/api';
import { useApiQuery } from '@/lib/useApiQuery';
import { isDevAuthMode, useApiToken } from '@/lib/useApiToken';

function TodosContent() {
  const { isSignedIn } = useAuth();
  const getToken = useApiToken();
  const router = useRouter();
  const searchParams = useSearchParams();
  const signedIn = isDevAuthMode() || !!isSignedIn;

  const notebooks = useApiQuery<NotebookTree>(signedIn ? 'notebooks-tree' : null, async (signal) => {
    const token = await getToken();
    if (!token) throw new Error('Failed to get authentication token');
    return getNotebooksTree(token, signal);
  });
  const tree = useMemo(() => notebooks.data?.tree ?? [], [notebooks.data]);

  // The folder lives in the URL (?folder=<uuid>); an unknown uuid means all notebooks
  const folderParam = searchParams.get('folder');
  const path = useMemo(() => pathForFolder(tree, folderParam), [tree, folderParam]);
  const folder = path.at(-1) ?? null;
  const folderName = useMemo(() => folderFilter(tree, path).crumbs.at(-1)?.name ?? null, [tree, path]);

  const onChange = useCallback(
    (next: string[]) => {
      const params = new URLSearchParams(searchParams.toString());
      const last = next.at(-1);
      if (last) params.set('folder', last);
      else params.delete('folder');
      router.replace(params.toString() ? `/todos?${params}` : '/todos', { scroll: false });
    },
    [router, searchParams]
  );

  // A uuid in ?folder= that is not a folder of this tree (stale link, deleted folder) is dropped
  useEffect(() => {
    const treeLoaded = !notebooks.loading && !notebooks.error && notebooks.data !== null;
    if (!shouldDropFolderParam({ treeLoaded, folderParam, path })) return;
    onChange([]);
  }, [notebooks.loading, notebooks.error, notebooks.data, folderParam, path, onChange]);

  // With a ?folder= still waiting for the tree, hold the list back so it does not load unfiltered first
  const folderPending = folderParam !== null && notebooks.data === null && !notebooks.error;

  return (
    <AppShell filter={{ tree, path, onChange }} busy={folderPending}>
      {folderPending ? <TodosSkeleton /> : <TodosView folder={folder} folderName={folderName} />}
    </AppShell>
  );
}

function TodosSkeleton() {
  return (
    <div role="status" aria-label="Loading todos" className="max-w-[860px]">
      <h1 className="sr-only">Todos</h1>
      <Skeleton className="mb-3 h-11 w-2/3 max-w-md" />
      <Skeleton className="mb-10 h-5 w-1/2 max-w-sm" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="mb-6 h-24 w-full" />
      ))}
    </div>
  );
}

// Wrap in Suspense for useSearchParams; the fallback sits inside the shell so the sidebar does not pop in
export default function TodosPage() {
  return (
    <Suspense
      fallback={
        <AppShell busy>
          <TodosSkeleton />
        </AppShell>
      }
    >
      <TodosContent />
    </Suspense>
  );
}
