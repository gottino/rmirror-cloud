import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const nav = vi.hoisted(() => ({ search: 'folder=gone', replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/todos',
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api')>()),
  getNotebooksTree: async () => ({ tree: [{ id: 1, notebook_uuid: 'house', visible_name: 'House', document_type: 'folder', is_folder: true, children: [] }] }),
}));
vi.mock('../../lib/useApiToken', () => ({ useApiToken: () => async () => 'tok', isDevAuthMode: () => false }));
vi.mock('../../components/shell/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('../../components/todos/TodosView', () => ({ TodosView: () => <p>view</p> }));

import TodosPage from '../../app/todos/page';

describe('/todos', () => {
  beforeEach(() => nav.replace.mockReset());

  it('drops a stale ?folder= once the tree is there', async () => {
    nav.search = 'folder=gone&show=done';
    render(<TodosPage />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/todos?show=done', { scroll: false }));
  });

  it('keeps a folder that exists', async () => {
    nav.search = 'folder=house';
    render(<TodosPage />);
    await new Promise((r) => setTimeout(r, 20));
    expect(nav.replace).not.toHaveBeenCalled();
  });
});
