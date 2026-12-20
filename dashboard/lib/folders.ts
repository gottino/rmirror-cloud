import type { NotebookTreeNode } from '@/lib/api';

// Check if a folder contains any notebooks in its hierarchy
export function folderHasNotebooks(node: NotebookTreeNode): boolean {
  // If this is a notebook itself
  if (!node.is_folder && node.document_type === 'notebook') {
    return true;
  }

  // Check children recursively
  if (node.children && node.children.length > 0) {
    return node.children.some(child => folderHasNotebooks(child));
  }

  return false;
}

// Get all notebooks from a node and its descendants
export function getNotebooksFromNode(node: NotebookTreeNode): NotebookTreeNode[] {
  const results: NotebookTreeNode[] = [];

  if (!node.is_folder && node.document_type === 'notebook') {
    results.push(node);
  }

  if (node.children && node.children.length > 0) {
    for (const child of node.children) {
      results.push(...getNotebooksFromNode(child));
    }
  }

  return results;
}

// Get all notebooks from an array of nodes
export function getAllNotebooks(nodes: NotebookTreeNode[]): NotebookTreeNode[] {
  const results: NotebookTreeNode[] = [];
  for (const node of nodes) {
    results.push(...getNotebooksFromNode(node));
  }
  return results;
}

// Get folders at a specific level that contain notebooks
export function getFoldersWithNotebooks(nodes: NotebookTreeNode[]): NotebookTreeNode[] {
  return nodes.filter(node => node.is_folder && folderHasNotebooks(node));
}

// Find a node by UUID in the tree
export function findNodeByUuid(nodes: NotebookTreeNode[], uuid: string): NotebookTreeNode | null {
  for (const node of nodes) {
    if (node.notebook_uuid === uuid) {
      return node;
    }
    if (node.children && node.children.length > 0) {
      const found = findNodeByUuid(node.children, uuid);
      if (found) return found;
    }
  }
  return null;
}

// Children of the folder at the end of `folderPath` (the tree root when empty)
export function getCurrentFolderNodes(tree: NotebookTreeNode[], folderPath: string[]): NotebookTreeNode[] {
  let currentNodes = tree;
  for (const folderUuid of folderPath) {
    const found = findNodeByUuid(currentNodes, folderUuid);
    if (found && found.children) {
      currentNodes = found.children;
    } else {
      return [];
    }
  }
  return currentNodes;
}

/** Sidebar model for a folder path: crumbs, child folders with notebook counts, total in scope. */
export function folderFilter(tree: NotebookTreeNode[], folderPath: string[]): {
  crumbs: { uuid: string; name: string }[];
  folders: { uuid: string; name: string; count: number }[];
  total: number;
} {
  const crumbs: { uuid: string; name: string }[] = [];
  let scope = tree;
  for (const uuid of folderPath) {
    const found = findNodeByUuid(scope, uuid);
    if (!found) {
      // Unknown folder: show the top level rather than an empty sidebar
      return folderFilter(tree, []);
    }
    crumbs.push({ uuid: found.notebook_uuid, name: found.visible_name });
    scope = found.children ?? [];
  }
  return {
    crumbs,
    folders: getFoldersWithNotebooks(scope).map(folder => ({
      uuid: folder.notebook_uuid,
      name: folder.visible_name,
      count: getNotebooksFromNode(folder).length,
    })),
    total: getAllNotebooks(scope).length,
  };
}

/** The folders above a notebook, outermost first, found by its numeric id; `[]` at the top level or if unknown. */
export function folderChainOf(tree: NotebookTreeNode[], notebookId: number): { uuid: string; name: string }[] {
  const walk = (nodes: NotebookTreeNode[], chain: { uuid: string; name: string }[]): { uuid: string; name: string }[] | null => {
    for (const node of nodes) {
      if (node.is_folder) {
        const found = walk(node.children ?? [], [...chain, { uuid: node.notebook_uuid, name: node.visible_name }]);
        if (found) return found;
      } else if (node.id === notebookId) {
        return chain;
      }
    }
    return null;
  };
  return walk(tree, []) ?? [];
}

/**
 * The uuids of the folders from the top level down to the folder `uuid`, for `?folder=`.
 * `[]` for no uuid, an unknown uuid, or a uuid that is not a folder.
 */
export function pathForFolder(tree: NotebookTreeNode[], uuid: string | null): string[] {
  if (!uuid) return [];
  const walk = (nodes: NotebookTreeNode[], path: string[]): string[] | null => {
    for (const node of nodes) {
      if (!node.is_folder) continue;
      const here = [...path, node.notebook_uuid];
      if (node.notebook_uuid === uuid) return here;
      const found = walk(node.children ?? [], here);
      if (found) return found;
    }
    return null;
  };
  return walk(tree, []) ?? [];
}

/**
 * Whether `?folder=` should be removed from the URL: only once the tree has arrived
 * (an empty tree before that would make every folder look stale) and the uuid did not resolve.
 */
export function shouldDropFolderParam({ treeLoaded, folderParam, path }: {
  treeLoaded: boolean;
  folderParam: string | null;
  path: string[];
}): boolean {
  return treeLoaded && !!folderParam && path.length === 0;
}
