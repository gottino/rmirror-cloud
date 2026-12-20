import { render, screen, within, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SearchView, type SearchViewProps } from '../../../components/search/SearchView';
import type { MatchedPage, SearchResult } from '../../../lib/api';

const now = new Date(2026, 10, 20, 12, 0);

const onRange = vi.fn();
const onClear = vi.fn();
const onSearchAllNotebooks = vi.fn();
const onLoadMore = vi.fn();

function matched(over: Partial<MatchedPage> = {}): MatchedPage {
  return {
    page_id: 1,
    page_uuid: null,
    page_number: 13,
    snippet: { text: '...three oak samples', highlights: [[9, 12]] },
    score: 1,
    title: 'Worktop samples',
    written_on: '2026-11-16',
    ...over,
  };
}

function result(over: Partial<SearchResult> = {}): SearchResult {
  const pages = over.matched_pages ?? [matched()];
  return {
    notebook_id: 7,
    notebook_uuid: 'nb-7',
    visible_name: 'Kitchen',
    document_type: 'notebook',
    full_path: 'House/Renovation/Kitchen',
    name_match: false,
    name_score: 0,
    matched_pages: pages,
    total_matched_pages: pages.length,
    best_score: 1,
    updated_at: '2026-11-16T10:00:00Z',
    ...over,
  };
}

function nameOnly(id: number, name = `Oak notebook ${id}`): SearchResult {
  return result({
    notebook_id: id,
    notebook_uuid: `nb-${id}`,
    visible_name: name,
    full_path: `Garden/${name}`,
    name_match: true,
    matched_pages: [],
    total_matched_pages: 0,
  });
}

function props(over: Partial<SearchViewProps> = {}): SearchViewProps {
  return {
    results: [result()],
    hasMore: false,
    query: 'oak',
    folderName: null,
    range: 'any',
    loadingMore: false,
    onRange,
    onClear,
    onSearchAllNotebooks,
    onLoadMore,
    now,
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe('snippets without markdown markers', () => {
  it('strips markers and keeps the highlight on the matched word', () => {
    const text = '# Handoff checklist **Date: 3 Dec** three oak samples';
    const at = text.indexOf('oak');
    render(<SearchView {...props({ results: [result({ matched_pages: [matched({ snippet: { text, highlights: [[at, at + 3]] } })] })] })} />);
    expect(screen.getByText(/Handoff checklist Date: 3 Dec three/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[#*]/);
    const mark = Array.from(document.querySelectorAll('mark')).find((m) => m.closest('p'));
    expect(mark).toHaveTextContent(/^oak$/);
  });
});

describe('SearchView', () => {
  it('shows date tabs with the current one selected and a clear button', () => {
    render(<SearchView {...props({ range: 'month' })} />);
    const tabs = within(screen.getByRole('tablist', { name: 'When' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Any time', 'Last week', 'Last month', 'Last year']);
    expect(screen.getByRole('tab', { name: 'Last month' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Any time' })).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByRole('tab', { name: 'Last week' }));
    expect(onRange).toHaveBeenCalledWith('week');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('writes the lead as headline and line', () => {
    render(<SearchView {...props()} />);
    expect(screen.getByRole('heading', { level: 1, name: '1 page mentions “oak”.' })).toBeInTheDocument();
    expect(screen.getByText('In 1 notebook.')).toBeInTheDocument();
  });

  it('groups page matches per notebook and links each to its page', () => {
    render(<SearchView {...props()} />);
    expect(screen.getByRole('link', { name: /Worktop samples/ })).toHaveAttribute('href', '/notebooks/7?page=13');
    expect(screen.getByText('16 Nov')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kitchen' })).toHaveAttribute('href', '/notebooks/7');
    const h2 = screen.getByRole('heading', { level: 2 });
    expect(within(h2).getByText('House / Renovation / 1 matching page')).toBeInTheDocument();
  });

  it('heads an untitled match "Page N" and a dateless title without a date', () => {
    render(
      <SearchView
        {...props({
          results: [
            result({
              matched_pages: [
                matched({ page_id: 1, page_number: 4, title: null, written_on: null }),
                matched({ page_id: 2, page_number: 5, title: 'Beds', written_on: null }),
              ],
            }),
          ],
        })}
      />
    );
    expect(screen.getByText('Page 4')).toBeInTheDocument();
    const beds = screen.getByRole('link', { name: /Beds/ });
    expect(within(beds).getByText('Beds').children).toHaveLength(0);
    expect(within(beds).queryByText(/Nov/)).toBeNull();
  });

  it('marks snippet highlights with <mark>', () => {
    render(<SearchView {...props()} />);
    const marks = screen.getAllByText('oak', { selector: 'mark' });
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.some((m) => m.closest('p'))).toBe(true);
  });

  it('marks the query in the title and the notebook name', () => {
    render(<SearchView {...props({ results: [result({ visible_name: 'Oak Kitchen', matched_pages: [matched({ title: 'Oak top' })] })] })} />);
    expect(within(screen.getByRole('heading', { level: 2 })).getByText('Oak', { selector: 'mark' })).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Oak top/ })).getAllByText(/oak/i, { selector: 'mark' }).length).toBeGreaterThan(0);
  });

  it('shows at most five pages and a link to the rest', () => {
    const pages = Array.from({ length: 7 }, (_, i) => matched({ page_id: i + 1, page_number: i + 1, title: `Entry ${i + 1}` }));
    render(<SearchView {...props({ results: [result({ matched_pages: pages, total_matched_pages: 9 })] })} />);
    expect(screen.getAllByRole('link', { name: /Entry/ })).toHaveLength(5);
    expect(screen.getByRole('link', { name: 'All 9 matching pages in Kitchen' })).toHaveAttribute('href', '/notebooks/7');
  });

  it('lists name-only notebooks under their heading, first eight', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => nameOnly(100 + i));
    render(<SearchView {...props({ results: [result(), ...twelve] })} />);
    expect(screen.getByRole('heading', { name: /Notebooks with “oak” in the name/ })).toBeInTheDocument();
    expect(within(screen.getByTestId('name-matches')).getAllByRole('link')).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 12' }));
    expect(within(screen.getByTestId('name-matches')).getAllByRole('link')).toHaveLength(12);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('omits the group heading when no page matched', () => {
    render(<SearchView {...props({ results: [nameOnly(1), nameOnly(2)] })} />);
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
    expect(within(screen.getByTestId('name-matches')).getAllByRole('link')).toHaveLength(2);
  });

  it('offers to widen an empty search, one filter per button', () => {
    render(<SearchView {...props({ results: [], folderName: 'Garden', range: 'week' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Search any time' }));
    expect(onRange).toHaveBeenCalledWith('any');
    fireEvent.click(screen.getByRole('button', { name: 'Search all notebooks' }));
    expect(onSearchAllNotebooks).toHaveBeenCalledTimes(1);
  });

  it('offers nothing to widen when nothing is filtered', () => {
    render(<SearchView {...props({ results: [] })} />);
    expect(screen.queryByRole('button', { name: 'Search any time' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search all notebooks' })).toBeNull();
  });

  it('shows "Show more results" only while there is more', () => {
    const { rerender } = render(<SearchView {...props()} />);
    expect(screen.queryByRole('button', { name: 'Show more results' })).toBeNull();
    rerender(<SearchView {...props({ hasMore: true })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show more results' }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    rerender(<SearchView {...props({ hasMore: true, loadingMore: true })} />);
    expect(screen.getByRole('button', { name: 'Loading…' })).toBeDisabled();
  });

  it('renders a snippet as literal text, never as HTML', () => {
    const snippet = { text: '<script>x</script> &amp; oak', highlights: [[24, 27]] as [number, number][] };
    const { container } = render(
      <SearchView {...props({ results: [result({ matched_pages: [matched({ snippet })] })] })} />
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>x</script> &amp; oak');
  });

  it('links to all matching pages when more exist than are listed', () => {
    const pages = Array.from({ length: 2 }, (_, i) => matched({ page_id: i + 1, page_number: i + 1 }));
    render(<SearchView {...props({ results: [result({ matched_pages: pages, total_matched_pages: 9 })] })} />);
    expect(screen.getByRole('link', { name: 'All 9 matching pages in Kitchen' })).toBeInTheDocument();
  });

  it('links to all matching pages when more than five are listed', () => {
    const pages = Array.from({ length: 7 }, (_, i) => matched({ page_id: i + 1, page_number: i + 1 }));
    render(<SearchView {...props({ results: [result({ matched_pages: pages, total_matched_pages: 7 })] })} />);
    expect(screen.getByRole('link', { name: 'All 7 matching pages in Kitchen' })).toBeInTheDocument();
  });

  it('has no "all pages" link when every matching page is listed', () => {
    const pages = Array.from({ length: 3 }, (_, i) => matched({ page_id: i + 1, page_number: i + 1 }));
    render(<SearchView {...props({ results: [result({ matched_pages: pages, total_matched_pages: 3 })] })} />);
    expect(screen.queryByRole('link', { name: /All \d+ matching pages/ })).toBeNull();
  });

  it('keeps Clear search outside the tablist', () => {
    render(<SearchView {...props()} />);
    const clear = screen.getByRole('button', { name: 'Clear search' });
    expect(clear.closest('[role="tablist"]')).toBeNull();
    expect(within(screen.getByRole('tablist')).getAllByRole('tab')).toHaveLength(4);
  });

  it('collapses the expanded name list when the query changes', () => {
    const names = Array.from({ length: 10 }, (_, i) => nameOnly(i + 1));
    const { rerender } = render(<SearchView {...props({ results: names })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 10' }));
    expect(within(screen.getByTestId('name-matches')).getAllByRole('link')).toHaveLength(10);
    rerender(<SearchView {...props({ results: names, query: 'oa' })} />);
    expect(screen.getByRole('button', { name: 'Show all 10' })).toBeInTheDocument();
    expect(within(screen.getByTestId('name-matches')).getAllByRole('link')).toHaveLength(8);
  });

  it('renders exactly one h1', () => {
    render(<SearchView {...props({ results: [result(), nameOnly(2)] })} />);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('renders no notebook list for no name matches', () => {
    render(<SearchView {...props()} />);
    expect(screen.queryByTestId('name-matches')).toBeNull();
  });
});
