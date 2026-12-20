import { describe, it, expect } from 'vitest';
import { folderFilter, folderChainOf, pathForFolder, shouldDropFolderParam } from '../../lib/folders';
import type { NotebookTreeNode } from '../../lib/api';

function node(uuid: string, name: string, children?: NotebookTreeNode[]): NotebookTreeNode {
  return {
    id: 0,
    notebook_uuid: uuid,
    visible_name: name,
    document_type: children ? 'folder' : 'notebook',
    is_folder: !!children,
    children: children ?? [],
  } as unknown as NotebookTreeNode;
}

// House{Renovation{Kitchen,Bathroom}, Garden}, Journal, Empty{}
const tree = [
  node('house', 'House', [
    node('renovation', 'Renovation', [node('kitchen', 'Kitchen'), node('bathroom', 'Bathroom')]),
    node('garden', 'Garden'),
  ]),
  node('journal', 'Journal'),
  node('empty', 'Empty', []),
];

describe('folderFilter', () => {
  it('top level lists folders that contain notebooks, with counts', () => {
    expect(folderFilter(tree, [])).toEqual({
      crumbs: [], folders: [{ uuid: 'house', name: 'House', count: 3 }], total: 4,
    });
  });

  it('a folder path narrows to its children', () => {
    const f = folderFilter(tree, ['house']);
    expect(f.crumbs).toEqual([{ uuid: 'house', name: 'House' }]);
    expect(f.folders).toEqual([{ uuid: 'renovation', name: 'Renovation', count: 2 }]);
    expect(f.total).toBe(3);
  });

  it('an unknown folder uuid falls back to the top level', () => {
    expect(folderFilter(tree, ['gone']).total).toBe(4);
    expect(folderFilter(tree, ['gone']).crumbs).toEqual([]);
  });
});

describe('folderChainOf', () => {
  const withIds = [
    { ...node('house', 'House', [{ ...node('renovation', 'Renovation', [{ ...node('kitchen', 'Kitchen'), id: 11 } as NotebookTreeNode]) } as NotebookTreeNode]) },
    { ...node('journal', 'Journal'), id: 12 } as NotebookTreeNode,
  ] as NotebookTreeNode[];

  it('lists the folders above a notebook, outermost first', () => {
    expect(folderChainOf(withIds, 11)).toEqual([
      { uuid: 'house', name: 'House' },
      { uuid: 'renovation', name: 'Renovation' },
    ]);
  });
  it('is empty at the top level and for an unknown id', () => {
    expect(folderChainOf(withIds, 12)).toEqual([]);
    expect(folderChainOf(withIds, 99)).toEqual([]);
  });
});

describe('pathForFolder', () => {
  it('resolves a folder uuid to the uuids from the top level down', () => {
    expect(pathForFolder(tree, 'renovation')).toEqual(['house', 'renovation']);
    expect(pathForFolder(tree, 'house')).toEqual(['house']);
  });
  it('is empty for an unknown uuid, a notebook, or no uuid', () => {
    expect(pathForFolder(tree, 'gone')).toEqual([]);
    expect(pathForFolder(tree, 'kitchen')).toEqual([]);
    expect(pathForFolder(tree, null)).toEqual([]);
  });
});

describe('shouldDropFolderParam', () => {
  it('keeps a valid ?folder= while the tree is not loaded, drops a stale one after it loads', () => {
    // Before the tree arrives the path is empty even for a valid uuid
    expect(shouldDropFolderParam({ treeLoaded: false, folderParam: 'renovation', path: pathForFolder([], 'renovation') })).toBe(false);
    expect(shouldDropFolderParam({ treeLoaded: true, folderParam: 'renovation', path: pathForFolder(tree, 'renovation') })).toBe(false);
    expect(shouldDropFolderParam({ treeLoaded: true, folderParam: 'gone', path: pathForFolder(tree, 'gone') })).toBe(true);
  });
  it('has nothing to drop without a ?folder=', () => {
    expect(shouldDropFolderParam({ treeLoaded: true, folderParam: null, path: [] })).toBe(false);
  });
});
