# Dashboard Redesign, Phase 4: Search Results Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A search on the home page shows page matches grouped by notebook with highlighted snippets, a compact list of notebooks that match by name only, date tabs, honest counts and a no-results state, in the new design.

**Architecture:** The existing `GET /search` stays; the backend adds the Phase 2 page fields `title` and `written_on` to each `MatchedPage` from the rows it already loads, so no statement is added. The dashboard keeps all wording and highlight logic in a pure module (`lib/searchView.ts`) and renders through `components/search/`, which replaces `components/SearchResults.tsx`. The home page keeps its search state, URL parameters and paging; the date chips move from the page header into the search view.

**Tech Stack:** FastAPI, SQLAlchemy 2, pytest (SQLite); Next.js 15, React 18, Tailwind 3.4, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-20-dashboard-redesign-design.md` (row "Search"). Visual reference: `docs/design-directions/merged.html` (`searchView`, `snippet`, `mark`, CSS block "Todos and search": `.tabs .clear`, `.hit`, `.pg`, `.names`, `mark`). Roadmap: `2026-12-20-dashboard-redesign-roadmap.md`. Consumes Phase 1 (`AppShell`, `SidebarNav`, `lib/folders.ts` including `pathForFolder`), Phase 2 (`pages.title`, `pages.written_on`, `formatWrittenOn` in `lib/pageMeta.ts`) and Phase 3 (`folder_notebook_filter` in `app/services/recent_pages.py`, already called by the SQLite search branch) by the names their plans define.

## Decisions taken in this plan

- **Counts come from what is loaded.** `GET /search` pages by notebook and does not return a page total across all notebooks. The headline counts `total_matched_pages` over the loaded results; while `has_more` is true it says "More than N pages mention “q”." rather than a number that is too small.
- **Name and title highlights are found in the browser** (case-insensitive substring of the query), because the API returns highlight positions for snippets only. Snippet highlights use the API's positions.
- **No page count per notebook.** `SearchResult` has no page total, so a hit shows its folder path and "N matching pages"; the name-only list shows name and folder path.
- **"All N matching pages in <notebook>"** links to `/notebooks/{id}` when `total_matched_pages` is more than the five shown.
- **The search cue** is an ink spinner at the right end of the sidebar search field plus a visually hidden "Searching" status, shown while the first window of a search loads.
- **`?folder=` is read on load.** Today `/dashboard` writes `?folder=` during a search but never reads it. If Phase 1 already restores the folder path from `?folder=` with `pathForFolder`, keep that; otherwise Task 4 adds it. A folder change writes `?folder=<last uuid>` (removed at the top level) and keeps `q`, `range` and `view`.

## Global Constraints

- Commit directly on branch `redesign` in `/Users/gottino/Code/rmirror-redesign`. Stage files by path; never stage untracked files you did not create. No push, no PR. Commit with the personal (gmail) git identity; check `git config user.email` before the first commit. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Backend commands run in `backend/` through `poetry run`. Before every backend commit: `poetry run ruff check .` and `SECRET_KEY=test-only-key poetry run pytest -x -q --ignore=test_notion_properties.py`, both green.
- Dashboard commands run in `dashboard/`. Before every dashboard commit: `npm test` (7 known failures under local Node 25 in the apiClient / useApiToken tests are pre-existing; nothing else may fail), `npm run lint` (includes the design lint), and the build as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_test_$(printf 'example.clerk.accounts.dev$' | base64)" NEXT_PUBLIC_API_URL=https://rmirror.io npm run build`.
- Colour only through token classes; no new `EXEMPT` entries in `design/check-styles.mjs`. Highlights are ink on `secondary`, never terracotta.
- Copy: "transcribed", never "OCR" or "read". Sentence case. No all-caps labels. No arrows on buttons. Curly quotes around the query exactly as written below.
- Blocking calls stay off the event loop (`run_off_loop`, `app/utils/concurrency.py`); this phase adds none.
- No secrets in code, logs, commits or chat.
- Update root `CLAUDE.md` when an endpoint or route changes (Task 1 changes a response shape).
- Keep working: `?q=`, `?range=`, `?folder=`, `?view=`, `?setup=1` on `/dashboard`; a query shorter than 2 characters shows the tabs, not results; the 300 ms debounce; "load more" dropping results for an old query; the `search_performed` analytics event.

## Review Focus

1. A snippet whose API highlight positions overlap, run past the end of the text, or are given out of order: the text renders once, in order, with each matched span marked once and nothing lost (Task 2).
2. A query with regular-expression characters (`c++ (draft)`): name and title highlights still work and nothing throws (Task 2).
3. A search with more notebooks than one window: the headline never states a smaller total than exists ("More than N pages"), and "Show more results" appends without repeating a notebook (Tasks 2 and 3).
4. A filter that hides everything (folder and date range set): the no-results sentence names both, and each button removes only its own filter (Tasks 2 and 3).
5. A page with no title, or a title but no written date: the match is headed "Page N", or the title without an empty date span (Task 3).

## File Structure

| File | Responsibility |
|---|---|
| `backend/app/schemas/search.py` (modify) | `title`, `written_on` on `MatchedPage` |
| `backend/app/services/search_service.py` (modify) | carry the two fields through both backends |
| `dashboard/lib/api.ts` (modify) | `MatchedPage` type |
| `dashboard/lib/searchView.ts` (create) | ranges, highlight segments, result split, lead copy |
| `dashboard/components/search/SearchView.tsx`, `SearchHit.tsx`, `NameMatches.tsx` (create) | the results screen |
| `dashboard/components/SearchResults.tsx` (delete) | replaced |
| `dashboard/components/shell/AppShell.tsx`, `SidebarNav.tsx` (modify) | `search.busy` cue |
| `dashboard/app/dashboard/page.tsx` (modify) | wire the view, remove header chips, `?folder=` |

---

### Task 1: Title and written date on matched pages

**Files:**
- Modify: `backend/app/schemas/search.py`, `backend/app/services/search_service.py` (`RawSearchMatch`, the Postgres phase 2 SQL, the SQLite content loop, `aggregate_results`), `CLAUDE.md` (root)
- Test: `backend/tests/unit/test_search_service.py` (extend), `backend/tests/unit/test_query_counts.py` (extend)

**Interfaces:**
- Consumes: `Page.title: str | None`, `Page.written_on: date | None` (Phase 2); `count_statements` and the `client_user` fixture in `tests/unit/test_query_counts.py`.
- Produces:

```python
# app/schemas/search.py
class MatchedPage(BaseModel):
    ...                       # existing fields unchanged
    title: str | None = None
    written_on: date | None = None

# app/services/search_service.py
@dataclass
class RawSearchMatch:
    ...                       # existing fields unchanged
    title: str | None = None
    written_on: date | None = None
```

Postgres phase 2 selects `p.title, p.written_on` next to `p.ocr_text`; the SQLite content loop reads `page.title`, `page.written_on` from the `Page` it already has; name-only matches leave both None. `aggregate_results` passes them to `MatchedPage`. No new statement on either backend.

- [ ] **Step 1: Write the failing tests**

```python
# tests/unit/test_search_service.py (extend, class TestSearchResponseStructure)
def test_matched_page_carries_title_and_written_on(self, db, search_user):
    # notebook "Kitchen", page 1: ocr_text "## Worktop samples\nOak", title "Worktop samples",
    # written_on date(2026, 11, 16), completed; page 2: ocr_text "oak again", no title
    page = search(db, search_user.id, "oak").results[0].matched_pages
    by_number = {p.page_number: p for p in page}
    assert (by_number[1].title, by_number[1].written_on) == ("Worktop samples", date(2026, 11, 16))
    assert (by_number[2].title, by_number[2].written_on) == (None, None)

def test_aggregate_results_passes_title_through(self):
    # build a RawSearchMatch with every field, as the existing aggregate tests do,
    # with page_id=1, page_number=3, ocr_text="oak", content_score=1.0 and:
    m = RawSearchMatch(..., title="Beds", written_on=date(2026, 11, 3))
    assert aggregate_results([m], "oak")[0].matched_pages[0].model_dump()["title"] == "Beds"
```

```python
# tests/unit/test_query_counts.py (extend)
def test_search_query_count_is_constant(client_user, db, db_engine):
    client, user = client_user
    # few: 2 notebooks named "Oak ..." with 1 page each containing "oak"
    # many: 25 notebooks, 6 pages each containing "oak", titles and written dates set
    # count statements of GET /v1/search?q=oak&limit=50 for each seed
    assert len(many) == len(few)
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_search_service.py tests/unit/test_query_counts.py -q -k "title or search_query_count"`
Expected: FAIL (`MatchedPage` has no field `title`).

- [ ] **Step 3: Implement** the schema fields, the dataclass fields and the three code paths.

- [ ] **Step 4: Run the checks**

Run: `poetry run pytest tests/unit/test_search_service.py tests/unit/test_query_counts.py -q`, then ruff and the full suite.
Expected: green; the two statement counts are equal.

- [ ] **Step 5: Update root `CLAUDE.md`**: under "Key Architectural Patterns", one line: `GET /search` returns `title` and `written_on` on each matched page (from `pages`, no extra query).

- [ ] **Step 6: Commit**

```bash
git add backend/app/schemas/search.py backend/app/services/search_service.py backend/tests/unit/test_search_service.py backend/tests/unit/test_query_counts.py CLAUDE.md
git commit -m "feat(search): page title and written date on matched pages"
```

---

### Task 2: Search view logic

**Files:**
- Create: `dashboard/lib/searchView.ts`
- Modify: `dashboard/lib/api.ts` (`MatchedPage`)
- Test: `dashboard/__tests__/lib/searchView.test.ts` (create)

**Interfaces:**
- Consumes: `SearchResult`, `MatchedPage` from `lib/api.ts`.
- Produces:

```ts
// lib/api.ts
export interface MatchedPage { /* existing */ title: string | null; written_on: string | null /* YYYY-MM-DD */ }

// lib/searchView.ts
export type SearchRange = 'any' | 'week' | 'month' | 'year';
export const RANGES: { key: SearchRange; label: string }[];   // Any time, Last week, Last month, Last year
export const PAGES_PER_HIT = 5;
export const NAME_LIST_CAP = 8;
export function parseRange(param: string | null): SearchRange;              // unknown -> 'any'
export function rangeStart(range: SearchRange, now?: Date): string | undefined;  // ISO; 7, 30, 365 days back
export type Segment = { text: string; mark: boolean };
export function markRanges(text: string, ranges: [number, number][]): Segment[];
export function findRanges(text: string, query: string): [number, number][];
export function splitResults(results: SearchResult[]): { withPages: SearchResult[]; nameOnly: SearchResult[] };
export function folderOf(fullPath: string | null): string;                 // 'House/Renovation/Kitchen' -> 'House / Renovation'
export function searchLead(input: { results: SearchResult[]; hasMore: boolean; query: string;
  folderName: string | null; range: SearchRange }): { headline: string; line: string; empty: boolean };
```

`rangeStart` replaces `getDateFromRange` in `app/dashboard/page.tsx` with the same day counts. `markRanges` sorts ranges, clamps them to `[0, text.length]`, merges overlapping or touching ones, drops empty ones, and returns segments whose texts join back to `text`. `findRanges` is a case-insensitive `indexOf` loop (no `RegExp`), non-overlapping, empty for a query shorter than 1 character. `splitResults` keeps API order; a result is in `withPages` when `matched_pages.length > 0`.

`searchLead` copy, with `where` = ` in <folderName>` or empty and `when` = ` from the last week|month|year` or empty for `any`; `pages` = sum of `total_matched_pages` over `results`; `named` = results with `name_match`; `n notebooks` pluralised ("1 notebook"):

| Situation | headline | line |
|---|---|---|
| no results | `Nothing mentions “q”{where}{when}.` | `Search looks at notebook names and transcribed text. Pages still waiting to be transcribed can’t be found yet.` |
| pages > 0 | `N pages mention “q”.` / `1 page mentions “q”.`; with `hasMore`: `More than N pages mention “q”.` | `In {withPages} notebooks{where}{when}.` then, when named > 0, ` {named} notebooks have it in the name.` / ` 1 notebook has it in the name.` |
| pages = 0 | `N notebooks named “q”.` / `1 notebook named “q”.`; with `hasMore`: `More than N notebooks named “q”.` | `Searched{where or " all notebooks"}{when}.` |

`empty` is true only for no results.

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/searchView.test.ts
it('marks API ranges in order, merging overlaps and clamping', () => {
  expect(markRanges('oak and Oak', [[8, 11], [0, 3], [1, 2], [9, 40]])).toEqual([
    { text: 'oak', mark: true }, { text: ' and ', mark: false }, { text: 'Oak', mark: true },
  ]);
  expect(markRanges('plain', [])).toEqual([{ text: 'plain', mark: false }]);
});
it('finds a query with regex characters, case-insensitively', () => {
  expect(findRanges('Draft C++ (draft)', 'c++ (draft)')).toEqual([[6, 17]]);
  expect(findRanges('Oak oak', 'OAK')).toEqual([[0, 3], [4, 7]]);
});
it('splits page matches from name-only matches in API order', ...);
it('shows the folder above a notebook', () => {
  expect(folderOf('House/Renovation/Kitchen')).toBe('House / Renovation');
  expect(folderOf('Journal')).toBe('');
  expect(folderOf(null)).toBe('');
});
it('heads page matches', () => {
  const lead = searchLead({ results: [hit('Kitchen', 3, true), hit('Garden', 1, false)], hasMore: false,
    query: 'oak', folderName: 'House', range: 'month' });
  expect(lead).toEqual({ headline: '4 pages mention “oak”.',
    line: 'In 2 notebooks in House from the last month. 1 notebook has it in the name.', empty: false });
});
it('never understates a partial window', () => {
  expect(searchLead({ results: [hit('Kitchen', 40, false)], hasMore: true, query: 'oak', folderName: null, range: 'any' }).headline)
    .toBe('More than 40 pages mention “oak”.');
});
it('heads name-only matches', () => {
  expect(searchLead({ results: [nameOnly('Oak floor')], hasMore: false, query: 'oak', folderName: null, range: 'any' }))
    .toEqual({ headline: '1 notebook named “oak”.', line: 'Searched all notebooks.', empty: false });
});
it('says nothing mentions the query, naming the filters', () => {
  expect(searchLead({ results: [], hasMore: false, query: 'oak', folderName: 'Garden', range: 'week' }).headline)
    .toBe('Nothing mentions “oak” in Garden from the last week.');
});
it.each([[null, 'any'], ['week', 'week'], ['decade', 'any']])('parseRange(%s)', (p, r) => expect(parseRange(p)).toBe(r));
```

`hit(name, pages, nameMatch)` and `nameOnly(name)` build `SearchResult` objects in the test file.

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- searchView`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** the type fields and `lib/searchView.ts`.

- [ ] **Step 4: Run the checks**

Run: `npm test -- searchView && npm run lint`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/api.ts dashboard/lib/searchView.ts dashboard/__tests__/lib/searchView.test.ts
git commit -m "feat(dashboard): search lead copy, ranges and highlight segments"
```

---

### Task 3: Search view components

**Files:**
- Create: `dashboard/components/search/SearchView.tsx`, `dashboard/components/search/SearchHit.tsx`, `dashboard/components/search/NameMatches.tsx`
- Delete: `dashboard/components/SearchResults.tsx` (in Task 4, once nothing imports it)
- Test: `dashboard/__tests__/components/search/SearchView.test.tsx` (create)

**Interfaces:**
- Consumes: Task 2; `formatWrittenOn(isoDate: string, now?: Date): string` from `lib/pageMeta.ts` (Phase 2).
- Produces:

```tsx
export interface SearchViewProps {
  results: SearchResult[]; hasMore: boolean; query: string;
  folderName: string | null; range: SearchRange;
  loadingMore: boolean;
  onRange: (range: SearchRange) => void;
  onClear: () => void;            // "Clear search"
  onSearchAllNotebooks: () => void;  // clears the folder filter only
  onLoadMore: () => void;
  now?: Date;
}
export function SearchView(props: SearchViewProps): JSX.Element;
export function SearchHit(props: { result: SearchResult; query: string; now?: Date }): JSX.Element;
export function NameMatches(props: { results: SearchResult[]; query: string; withHeading: boolean }): JSX.Element;
export function Marked(props: { segments: Segment[] }): JSX.Element;   // in SearchHit.tsx; <mark> for marked segments
```

Layout (mockup `searchView`), top to bottom:
1. Tabs row `role="tablist"` `aria-label="When"`: one `role="tab"` per `RANGES` entry with `aria-selected`; at its right a text button "Clear search" (on phones it moves above the tabs, mockup `.tabs .clear` media rule).
2. Lead: `h1` headline, `p` line (mockup `.lead`).
3. When `empty`: a row of quiet buttons: "Search all notebooks" when `folderName` is set (calls `onSearchAllNotebooks`), "Search any time" when `range !== 'any'` (calls `onRange('any')`). Nothing else.
4. Each `withPages` result as `<article>` (`SearchHit`, mockup `.hit`): `h2` in `font-display` 21 px with the notebook name as a link to `/notebooks/{id}` (name highlighted with `findRanges`), then a soft span joining `folderOf(full_path)` (when not empty) and `N matching pages` with " / ". Up to `PAGES_PER_HIT` page links (mockup `.pg`), each to `/notebooks/{id}?page={page_number}`: bold line with the highlighted title and a soft `formatWrittenOn(written_on)` span when both exist, the title alone when there is no date, `Page N` when there is no title; under it the snippet as `<Marked segments={markRanges(snippet.text, snippet.highlights)} />` in soft text that turns ink on hover. When `total_matched_pages > matched_pages.length`: a link "All N matching pages in <name>" to `/notebooks/{id}`.
5. `nameOnly` results (`NameMatches`, mockup `.names`): when `withHeading` (there are page matches), an `h3` group heading "Notebooks with “q” in the name" with the count; rows linking to `/notebooks/{id}` with the highlighted name in `font-display` and the folder path; first `NAME_LIST_CAP`, then a button "Show all N" that reveals the rest.
6. When `hasMore`: a text button "Show more results" (reads "Loading…" and is disabled while `loadingMore`).

`<mark>` style: `rounded-[3px] bg-secondary px-0.5 font-semibold text-foreground`. No icons, no cards, hairline `border-b border-border` between hits.

- [ ] **Step 1: Write the failing tests**

```tsx
// __tests__/components/search/SearchView.test.tsx
it('shows date tabs with the current one selected and a clear button', ...);
  // tabs ['Any time','Last week','Last month','Last year']; range 'month' -> 'Last month' aria-selected; click 'Clear search' -> onClear
it('groups page matches per notebook and links each to its page', ...);
  // link named /Worktop samples/ has href '/notebooks/7?page=13'; text '16 Nov' present
it('heads an untitled match "Page N" and a dateless title without a date', ...);
  // title null -> 'Page 4'; title 'Beds', written_on null -> 'Beds' and no empty span
it('marks snippet highlights with <mark>', ...);
  // snippet { text: '...three oak samples', highlights: [[15, 18]] } -> mark element with text 'oak'
it('shows at most five pages and a link to the rest', ...);   // total 9 -> 5 page links + 'All 9 matching pages in Kitchen'
it('lists name-only notebooks under their heading, first eight', () => {
  render(<SearchView {...props({ results: [pageHit, ...twelveNameOnly], query: 'oak' })} />);
  expect(screen.getByRole('heading', { name: /Notebooks with “oak” in the name/ })).toBeInTheDocument();
  expect(within(screen.getByTestId('name-matches')).getAllByRole('link')).toHaveLength(8);
  fireEvent.click(screen.getByRole('button', { name: 'Show all 12' }));
  expect(within(screen.getByTestId('name-matches')).getAllByRole('link')).toHaveLength(12);
});
it('offers to widen an empty search, one filter per button', () => {
  render(<SearchView {...props({ results: [], folderName: 'Garden', range: 'week' })} />);
  fireEvent.click(screen.getByRole('button', { name: 'Search any time' }));
  expect(onRange).toHaveBeenCalledWith('any');
  fireEvent.click(screen.getByRole('button', { name: 'Search all notebooks' }));
  expect(onSearchAllNotebooks).toHaveBeenCalledTimes(1);
});
it('shows "Show more results" only while there is more', ...);
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- SearchView`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** the three components.

- [ ] **Step 4: Run the checks**

Run: `npm test -- SearchView && npm run lint`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components/search dashboard/__tests__/components/search
git commit -m "feat(dashboard): search results grouped by notebook with highlights"
```

---

### Task 4: Wire search into the home page and the sidebar

**Files:**
- Modify: `dashboard/app/dashboard/page.tsx`, `dashboard/components/shell/AppShell.tsx`, `dashboard/components/shell/SidebarNav.tsx`
- Delete: `dashboard/components/SearchResults.tsx`
- Test: `dashboard/__tests__/components/shell/AppShell.test.tsx` (extend)

**Interfaces:**
- Consumes: `SearchView` (Task 3); `parseRange`, `rangeStart`, `SearchRange` (Task 2); `pathForFolder(tree: NotebookTreeNode[], uuid: string | null): string[]` from `lib/folders.ts` (Phase 1).
- Produces:

```ts
// AppShell / SidebarNav prop, widened
search?: { value: string; onChange: (q: string) => void; busy?: boolean };
```

With `busy`, the search field gets `aria-busy="true"`, an ink spinner inside its right edge (`motion-safe:animate-spin`, `aria-hidden`), and a visually hidden `role="status"` reading "Searching". Without it, neither exists.

Home page changes:
- Delete the date chips from the `<header>` (the `QuotaDisplay` compact stays there; Phase 7 restyles it). The tabs area (`LibraryTabs` and the view below it, or the Stream after Phase 3) is replaced by `<SearchView>` while `isSearchMode && searchResults`; the onboarding checklist stays hidden during a search as today.
- `dateRange` uses `SearchRange`; `getDateFromRange` is replaced by `rangeStart`; the initial range comes from `parseRange(searchParams.get('range'))`.
- `onRange` = the existing `handleDateRangeChange`; `onClear` = the existing `clearSearch`; `onSearchAllNotebooks` sets the folder path to `[]`, rewrites the URL without `folder` and runs the same query again; `onLoadMore` = `loadMoreSearchResults`; `loadingMore` = `searchLoadingMore`; `busy` = `searchLoading`.
- `folderName` = the name of the last folder in the path (as today) or null at the top level.
- `?folder=`: after the tree loads, if the path is empty and `?folder=` is set, set the path to `pathForFolder(tree, folder)` (skip if Phase 1 already does this). Every folder change writes `?folder=` through the same `router.replace` used for search, keeping `q`, `range` and `view`; a search started in a folder still sends `parentUuid`.
- The old "No results found" block under the library (the client-side name filter for 1-character queries) stays as it is.

- [ ] **Step 1: Write the failing tests**

```tsx
// AppShell.test.tsx (extend)
it('shows a searching cue while a search runs', () => {
  render(<AppShell search={{ value: 'oak', onChange: vi.fn(), busy: true }}><p /></AppShell>);
  expect(screen.getByRole('status')).toHaveTextContent('Searching');
  expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveAttribute('aria-busy', 'true');
});
it('shows no cue when idle', () => {
  render(<AppShell search={{ value: 'oak', onChange: vi.fn() }}><p /></AppShell>);
  expect(screen.queryByRole('status')).toBeNull();
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- AppShell`
Expected: FAIL (no status element).

- [ ] **Step 3: Implement** the `busy` cue, then the page wiring; delete `components/SearchResults.tsx`.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build` (build command as in Global Constraints); `grep -rn "SearchResults" app components` finds nothing.
Expected: green apart from the 7 known failures.

- [ ] **Step 5: Look at it**

Backend on local SQLite (`poetry run uvicorn app.main:app --reload --port 8000`), dashboard on the `dashboard` launch config (port 3000). Seed: two notebooks with titled and untitled pages containing "oak", one notebook named "Oak floor" with no match in its text, one in a folder. Check at 1440 px and 375 px next to the mockup's search (type "oak" in the mockup): page matches, name-only list, each date tab, Clear search, the no-results state in a folder with a range and both buttons, reload with `?q=oak&range=month&folder=<uuid>` restoring all three, Review Focus 3 with `limit` lowered to 2 in the browser. Say in the commit body what was seeded.

- [ ] **Step 6: Commit**

```bash
git add dashboard/app/dashboard/page.tsx dashboard/components/shell/AppShell.tsx dashboard/components/shell/SidebarNav.tsx dashboard/__tests__/components/shell/AppShell.test.tsx
git rm dashboard/components/SearchResults.tsx
git commit -m "feat(dashboard): search results replace the tabs; date tabs move into the view"
```
