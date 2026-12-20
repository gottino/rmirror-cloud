import { describe, it, expect } from 'vitest';
import { groupByDate, plainExcerpt, notebookState, parseView, homeContent } from '@/lib/library';
import type { NotebookTreeNode } from '@/lib/api';

function nb(id: number, synced: string | null): NotebookTreeNode {
  return {
    id,
    notebook_uuid: `uuid-${id}`,
    visible_name: `Notebook ${id}`,
    document_type: 'notebook',
    parent_uuid: null,
    full_path: null,
    created_at: null,
    last_synced_at: synced,
    last_opened: null,
    is_folder: false,
    preview: null,
    sync_progress: null,
    latest_title: null,
    destinations: [],
    children: [],
  };
}

describe('plainExcerpt', () => {
  it('strips Markdown from an excerpt', () => {
    expect(plainExcerpt('**Date: 16-11-2026**\n---\n## Worktop samples\n- [ ] Call *Marta*')).toBe(
      'Worktop samples Call Marta'
    );
  });
  it('returns an empty string for no excerpt', () => {
    expect(plainExcerpt(null)).toBe('');
  });
  it('removes checked boxes and numbered-free bullets', () => {
    expect(plainExcerpt('- [x] Done thing\n* Other **bold** item')).toBe('Done thing Other bold item');
  });
});

describe('plainExcerpt, truncated previews', () => {
  it('drops markers a cut-off preview leaves unclosed, and a heading run on a later line', () => {
    expect(plainExcerpt('# Handoff checklist **Date: 14 Nov 2026, notes on `oak...')).toBe(
      'Handoff checklist Date: 14 Nov 2026, notes on oak...'
    );
    expect(plainExcerpt('Intro line ## Next part')).toBe('Intro line Next part');
  });
});

describe('plainExcerpt, inline Markdown', () => {
  it('strips underscore emphasis, links and quote marks', () => {
    expect(plainExcerpt('> _Note_: see [the plan](https://x.y) __now__')).toBe('Note: see the plan now');
  });
  it('keeps underscores inside words', () => {
    expect(plainExcerpt('see snake_case_name and file_v2')).toBe('see snake_case_name and file_v2');
  });
  it('keeps the alt text of an image and drops nested quote marks', () => {
    expect(plainExcerpt('>> ![sketch](a.png) done')).toBe('sketch done');
  });
});

describe('groupByDate', () => {
  const now = new Date('2026-11-16T12:00:00Z');
  it('groups by last sync and drops empty groups', () => {
    const nbs = [nb(1, '2026-11-16T08:00:00Z'), nb(2, '2026-11-12T08:00:00Z'), nb(3, '2025-12-01T08:00:00Z')];
    expect(groupByDate(nbs, now).map((g) => [g.label, g.notebooks.length])).toEqual([
      ['Today', 1],
      ['Last week', 1],
      ['Last year', 1],
    ]);
  });
  it('puts notebooks that never synced under Older, newest first within a group', () => {
    const nbs = [nb(1, null), nb(2, '2026-11-14T08:00:00Z'), nb(3, '2026-11-15T08:00:00Z')];
    const groups = groupByDate(nbs, now);
    expect(groups.map((g) => g.label)).toEqual(['Last week', 'Older']);
    expect(groups[0].notebooks.map((n) => n.id)).toEqual([3, 2]);
  });
});

describe('notebookState', () => {
  it('says what is still to do', () => {
    expect(notebookState({ total_pages: 9, synced_pages: 6, not_synced_pages: 3, pending_quota_pages: 0 })).toEqual({
      text: '3 pages not synced yet',
      tone: 'wait',
    });
    expect(notebookState({ total_pages: 9, synced_pages: 9, not_synced_pages: 0, pending_quota_pages: 0 })).toBeNull();
    expect(notebookState(null)).toBeNull();
  });
  it('names next month for pages waiting on the allowance', () => {
    const now = new Date('2026-11-16T12:00:00Z');
    expect(
      notebookState({ total_pages: 9, synced_pages: 4, not_synced_pages: 0, pending_quota_pages: 5 }, now)
    ).toEqual({ text: "5 pages wait for December's allowance", tone: 'soft' });
  });
  it('joins both, not-synced first, and uses the singular', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    expect(
      notebookState({ total_pages: 9, synced_pages: 7, not_synced_pages: 1, pending_quota_pages: 1 }, now)
    ).toEqual({ text: "1 page not synced yet, 1 page waits for January's allowance", tone: 'wait' });
  });
});

describe('parseView', () => {
  it.each([
    [null, 'stream'],
    ['cards', 'cards'],
    ['list', 'list'],
    ['grid', 'stream'],
    ['stream', 'stream'],
  ])('parseView(%s)', (param, view) => {
    expect(parseView(param)).toBe(view);
  });
});

describe('homeContent', () => {
  const base = { isSearchMode: false, hasResults: false, searchLoading: false, searchFailed: false, showWizard: false, view: 'stream' as const };
  it.each(['stream', 'cards', 'list'] as const)('shows the %s tab without a search', (view) => {
    expect(homeContent({ ...base, view })).toBe(view);
  });
  it('shows the wizard without a search', () => {
    expect(homeContent({ ...base, showWizard: true })).toBe('wizard');
  });
  it.each(['stream', 'cards', 'list'] as const)('shows "searching" on %s while a search has no results yet', (view) => {
    expect(homeContent({ ...base, isSearchMode: true, view })).toBe('searching');
    expect(homeContent({ ...base, isSearchMode: true, searchLoading: true, view })).toBe('searching');
  });
  it.each(['stream', 'cards', 'list'] as const)('shows search results on %s', (view) => {
    expect(homeContent({ ...base, isSearchMode: true, hasResults: true, view })).toBe('search');
  });
  it('keeps showing results while a refined search loads', () => {
    expect(homeContent({ ...base, isSearchMode: true, hasResults: true, searchLoading: true })).toBe('search');
  });
  it('shows the error when the search failed', () => {
    expect(homeContent({ ...base, isSearchMode: true, searchFailed: true })).toBe('search-error');
    expect(homeContent({ ...base, isSearchMode: true, searchFailed: true, searchLoading: true })).toBe('searching');
  });
  it('a search wins over the wizard', () => {
    expect(homeContent({ ...base, isSearchMode: true, hasResults: true, showWizard: true })).toBe('search');
  });
});
