# Dashboard Redesign, Phase 3: Stream Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The home page opens on a Stream of recently arrived pages, newest first, grouped by day and by notebook, each ending on where it was sent, with quiet-day, first-sync and empty-account states.

**Architecture:** One new endpoint, `GET /pages/recent`, returns pages across the user's notebooks with keyset (cursor) pagination, an optional folder scope, a count for "today" and, for accounts whose first day brought more than 30 pages, a per-notebook summary of that day. The dashboard keeps all grouping and wording in a pure module (`lib/stream.ts`), loads windows with a cursor hook, and renders through components in `components/stream/` that reuse the notebook page's transcript body.

**Tech Stack:** FastAPI, SQLAlchemy 2, pytest (SQLite); Next.js 15, React 18, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-20-dashboard-redesign-design.md` (row "Stream"). Visual reference: `docs/design-directions/merged.html`, tab Stream and the demo states busy / plain / quiet / first (`stream()`, `entryHtml`, `runs`, `STATUS`, `flood`). Roadmap: `2026-12-20-dashboard-redesign-roadmap.md`. Consumes Phase 1 (`AppShell`, `LibraryTabs`, `lib/library.ts`, `lib/pageState.ts`, `NotebookPageEntry`) and Phase 2 (`title`, `written_on`, `sent_to`, `page_destinations`, `notebook_destinations`, `pageHeading`, `formatWrittenOn`, `SentTo`) by the names their plans define.

## Decisions taken in this plan

- **Arrival time** is `coalesce(pages.ocr_completed_at, pages.updated_at)`; the stream orders by it, then `pages.id`, both descending. It is sent as UTC with a `Z` suffix (the database stores naive UTC; without the suffix a browser reads it as local time).
- **How far back:** the stream has no lower bound; it ends at the account's first page.
- **Loading more uses the sentinel** (`useLoadMoreSentinel` from `lib/useNotebookPages.ts`), like the notebook page: a stream is read by scrolling, and a button after every 30 pages is a chore. A "Show earlier pages" button appears only when a load failed, as the retry.
- **First sync in data:** the account's first page arrival starts a 24-hour window. If more than `FIRST_SYNC_MIN_PAGES = 30` live pages arrived inside it, those pages leave the per-page stream and are shown once, at its end, as one row per notebook. The rule is account-wide; the folder filter only narrows which rows show. Exactly 30 pages is not a first sync.
- **"Today" is the browser's day.** The client sends the start of its local day as `today_start` and gets back `today_count`, so the headline is right even when today has more pages than one window.
- **Lead copy:** "N pages today." / "1 page today."; in a folder, " in <folder>" goes before the full stop. Quiet day: "Nothing new since <weekday>." when the latest page is less than 7 days old, else "Nothing new since <d Month>." with the line "The last page came from <notebook>." Empty account: "No pages yet." with "Install the Mac app and open it. Pages show up here as they sync." Empty folder: "No pages in <folder> yet." and no line.
- **Day headings:** "Today", "Yesterday", then "Friday, 14 November"; the year is added when it is not the current one.
- **A failed page offers no "Try again"** (the mockup shows one; no endpoint exists). The page states are Phase 1's `pageState` lines, unchanged.

## Global Constraints

- Commit directly on branch `redesign` in `/Users/gottino/Code/rmirror-redesign`. No push, no PR. Commit with the personal (gmail) git identity; check `git config user.email` before the first commit.
- Backend commands run in `backend/` through `poetry run` (pytest, ruff, uvicorn). Before every backend commit: `poetry run ruff check .` and `poetry run pytest -x -q --ignore=test_notion_properties.py`, both green.
- Dashboard commands run in `dashboard/`. Before every dashboard commit: `npm test`, `npm run lint` (includes `npm run lint:design`), `npm run build`, all green.
- Colour only through token classes; no new `EXEMPT` entries in `design/check-styles.mjs`. Terracotta (`status-wait`) only for "Being transcribed" and "Couldn't be transcribed"; green (`status-sent`) only for destinations.
- Copy: "transcribed", never "OCR" or "read". Sentence case. No all-caps labels. No arrows on buttons.
- Blocking calls stay off the event loop (`run_off_loop`, `app/utils/concurrency.py`); the new route makes only database calls in the request session, like the notebook routes.
- No secrets in code, logs, commits or chat.
- Update root `CLAUDE.md` in the task that adds the endpoint (Task 1).
- Keep working: `?q=`, `?range=`, `?folder=`, `?setup=1`, the onboarding checklist, the setup wizard, quota notices and the terms dialog on `/dashboard`.

## Review Focus

1. A page that arrived at 23:30 UTC, seen in Zurich: it belongs to the next day, because `arrived_at` carries `Z` and grouping uses the browser's day (Tasks 1 and 3).
2. Two pages with the same arrival time on either side of a window boundary: neither is repeated nor skipped (Task 1).
3. A `folder` that is unknown or belongs to another user: an empty stream, never someone else's pages and never a 500 (Task 1).
4. Kitchen, then Journal, then Kitchen again on one day: three entries, not one Kitchen group (Task 3).
5. A malformed `cursor`: HTTP 400 with a short message, not a 500 (Task 1).

## File Structure

| File | Responsibility |
|---|---|
| `backend/app/api/pages.py` (modify) | `GET /pages/recent` |
| `backend/app/services/recent_pages.py` (create) | stream query, cursor, folder scope, first-sync summary |
| `backend/app/schemas/recent_pages.py` (create) | response models |
| `dashboard/lib/api.ts` (modify) | types, `getRecentPages` |
| `dashboard/lib/stream.ts` (create) | day groups, runs, headings, lead, first-sync lines |
| `dashboard/lib/useRecentPages.ts` (create) | cursor loading |
| `dashboard/components/notebook/PageBody.tsx` (create, extracted from `NotebookPageEntry`) | transcript or state line, destinations, Copy as Markdown, Original page |
| `dashboard/components/stream/StreamView.tsx`, `StreamEntry.tsx`, `FirstSyncRows.tsx` (create) | the Stream |
| `dashboard/components/library/LibraryTabs.tsx`, `lib/library.ts`, `app/dashboard/page.tsx` (modify) | Stream tab as default |

---

### Task 1: `GET /pages/recent`

**Files:**
- Create: `backend/app/services/recent_pages.py`, `backend/app/schemas/recent_pages.py`
- Modify: `backend/app/api/pages.py` (declare `/recent` before `/{page_id}/pdf`), `CLAUDE.md` (root)
- Test: `backend/tests/unit/test_recent_pages_api.py` (create), `backend/tests/unit/test_query_counts.py` (extend)

**Interfaces:**
- Consumes: `get_clerk_session_user` (same dependency as the notebook routes); `page_destinations(db, user_id, pages: Sequence[PageRef]) -> dict[int, list[str]]` and `PageRef` from `app/services/destinations.py` (Phase 2).
- Produces:

```python
# app/schemas/recent_pages.py
class RecentPage(BaseModel):
    id: int; page_number: int
    notebook_id: int; notebook_uuid: str; notebook_name: str; full_path: str | None
    ocr_status: str; ocr_text: str | None
    title: str | None; written_on: date | None; sent_to: list[str]
    arrived_at: datetime            # timezone-aware UTC, serialised with "Z"
class RecentPagesResponse(BaseModel):
    items: list[RecentPage]
    next_cursor: str | None
    today_count: int | None         # pages arrived at or after today_start, folder applied; None without today_start
    first_sync: "FirstSync | None" = None   # filled in Task 2

# app/services/recent_pages.py
DEFAULT_LIMIT = 30
MAX_LIMIT = 50
class InvalidCursor(ValueError): ...
def encode_cursor(arrived_at: datetime, page_id: int) -> str: ...      # url-safe base64 of "<iso>|<id>"
def decode_cursor(cursor: str) -> tuple[datetime, int]: ...            # raises InvalidCursor
def folder_notebook_filter(db: Session, user_id: int, folder_uuid: str) -> ColumnElement[bool]: ...
def recent_pages(db: Session, user_id: int, *, cursor: str | None, limit: int,
                 folder: str | None, today_start: datetime | None) -> RecentPagesResponse: ...
```

Route: `GET /pages/recent?cursor=&limit=&folder=&today_start=`; `limit` is `Query(ge=1, le=50)` with default 30; `today_start` is an ISO datetime (converted to naive UTC before comparing); `InvalidCursor` becomes HTTP 400 `"Invalid cursor"`.

Query: `Page` joined to `NotebookPage` (page number) and `Notebook`, where `Notebook.user_id == user_id`, `Notebook.deleted == False`, `Page.removed_at IS NULL`, plus the folder filter; keyset condition `(arrived, Page.id) < (cursor_arrived, cursor_id)` written as `or_(arrived < a, and_(arrived == a, Page.id < i))`; `ORDER BY arrived DESC, Page.id DESC LIMIT limit + 1` (the extra row decides `next_cursor`). `sent_to` comes from one `page_destinations` call over the window. `today_count` is one `count()` with the same scope and `arrived >= today_start`.

`folder_notebook_filter` reuses the SQLite branch of `SearchService.search` in `app/services/search_service.py`: look up the folder row for this user, then `or_(Notebook.notebook_uuid == folder, Notebook.parent_uuid == folder, Notebook.full_path.like(f"{folder_row.full_path}/%"))`, or without the `LIKE` when the folder has no `full_path`. Move that branch into this function and call it from `search_service.py` too, so both scopes stay the same. A folder uuid with no row for this user gives a false condition (empty stream).

- [ ] **Step 1: Write the failing tests**

```python
# tests/unit/test_recent_pages_api.py   (client fixture as client_user in test_query_counts.py)
def test_newest_first_with_notebook_and_destinations(client_user, db): ...
    # Kitchen p13 at 18:42 (title "Worktop samples", notion success row), Journal p120 at 09:10 -> [Kitchen 13, Journal 120];
    # item keys == RecentPage fields; items[0] sent_to ["Notion"], notebook_name "Kitchen", page_number 13
def test_arrived_at_is_utc_with_z(client_user, db): ...         # items[0]["arrived_at"].endswith("Z")
def test_pending_pages_arrive_by_updated_at(client_user, db): ...
def test_excludes_removed_pages_deleted_notebooks_and_other_users(client_user, db): ...
def test_cursor_walks_every_page_once_with_ties(client_user, db): ...
    # 7 pages, 4 with the same arrival; limit=3; follow next_cursor until None
    # -> ids in (arrival desc, id desc) order, len(ids) == len(set(ids)) == 7
def test_limit_default_and_cap(client_user, db): ...            # 35 pages -> 30 items; limit=51 -> 422
def test_bad_cursor_is_400(client_user, db):
    assert client.get("/v1/pages/recent", params={"cursor": "not-a-cursor"}).status_code == 400
def test_folder_scope(client_user, db): ...
    # House{Renovation{Kitchen}, Garden}, Journal: folder=House -> Kitchen and Garden; folder=Renovation -> Kitchen
def test_unknown_or_foreign_folder_is_empty(client_user, db): ...   # 200, items [], next_cursor None
def test_today_count(client_user, db): ...
    # 3 pages after "2026-11-16T00:00:00+01:00", 2 before -> today_count 3; no today_start -> None
```

```python
# tests/unit/test_query_counts.py (extend)
def test_recent_pages_query_count_is_constant(client_user, db, db_engine):
    # seed 5 pages, count statements for GET /pages/recent?folder=<f>&today_start=...;
    # seed 45 more across 20 notebooks with notion and obsidian rows, count again
    assert len(many) == len(few) and len(many) <= 6
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_recent_pages_api.py -q`
Expected: FAIL (404 for `/v1/pages/recent`).

- [ ] **Step 3: Implement** the schemas, `app/services/recent_pages.py`, the route, and the shared folder filter in `search_service.py`.

- [ ] **Step 4: Run the checks**

Run: `poetry run pytest tests/unit/test_recent_pages_api.py tests/unit/test_query_counts.py tests/unit/test_search_service.py -q`, then the full suite and ruff.
Expected: green.

- [ ] **Step 5: Update root `CLAUDE.md`**: one bullet under "Key Architectural Patterns": `GET /pages/recent` feeds the Stream (cursor, `folder`, `today_start`, first-sync summary).

- [ ] **Step 6: Commit**

```bash
git add backend/app/api/pages.py backend/app/services/recent_pages.py backend/app/services/search_service.py backend/app/schemas/recent_pages.py backend/tests/unit CLAUDE.md
git commit -m "feat(api): recent pages across notebooks for the Stream"
```

---

### Task 2: First-sync summary

**Files:**
- Modify: `backend/app/services/recent_pages.py`, `backend/app/schemas/recent_pages.py`
- Test: `backend/tests/unit/test_recent_pages_api.py` (extend)

**Interfaces:**
- Consumes: `notebook_destinations(db, user_id, notebook_uuids) -> dict[str, list[str]]` (Phase 2).
- Produces:

```python
FIRST_SYNC_MIN_PAGES = 30           # more than this many pages in the window is a first sync
FIRST_SYNC_WINDOW = timedelta(hours=24)
class FirstSyncNotebook(BaseModel):
    notebook_id: int; notebook_uuid: str; name: str
    pages: int; transcribed: int; waiting: int      # waiting = pending_quota
    sent_to: list[str]; arrived_at: datetime        # latest arrival in the window, UTC with "Z"
class FirstSync(BaseModel):
    started_at: datetime; ended_at: datetime; pages: int
    notebooks: list[FirstSyncNotebook]              # latest arrival first
def first_sync_window(db: Session, user_id: int) -> tuple[datetime, datetime] | None: ...
```

`first_sync_window`: the minimum arrival over the user's live pages in live notebooks (no folder), and whether more than `FIRST_SYNC_MIN_PAGES` arrived within `FIRST_SYNC_WINDOW` of it; one statement for the minimum, one for the count. When a window exists, `recent_pages` adds `arrived > ended_at` to the item query, and returns `first_sync` only on the response whose `next_cursor` is None (the end of the stream). The summary is one grouped query (per notebook: count, `completed` count, `pending_quota` count, max arrival) with the folder filter applied, plus one `notebook_destinations` call. `pages` is the sum over the rows shown. `today_count` includes window pages that arrived after `today_start`.

- [ ] **Step 1: Write the failing tests**

```python
def test_31_pages_on_the_first_day_become_a_summary(client_user, db): ...
    # 31 pages in Kitchen and Journal within 3 hours, 2 Garden pages 3 days later -> items == the 2 Garden pages,
    # next_cursor None, first_sync.pages 31, rows by latest arrival, Kitchen transcribed/waiting from its statuses
def test_exactly_30_pages_is_not_a_first_sync(client_user, db): ...   # first_sync None, 30 items
def test_summary_only_at_the_end_of_the_stream(client_user, db): ...  # 31 window + 40 later, limit=30:
    # response 1 first_sync None and next_cursor set; response 2: 10 items and first_sync present
def test_summary_respects_the_folder(client_user, db): ...           # folder=House -> only the Kitchen row
def test_pages_after_the_window_are_streamed(client_user, db): ...    # a page at window start + 25 h is an item
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_recent_pages_api.py -q -k "first_sync or summary or window or exactly_30"`
Expected: FAIL.

- [ ] **Step 3: Implement** `first_sync_window`, the item filter and the summary.

- [ ] **Step 4: Run the checks**

Run: the test file and `tests/unit/test_query_counts.py` (seed a first-sync account in the constant-count test; the bound becomes 8: folder, first-page minimum, window count, items, destinations, today count, summary, summary destinations), then the full suite and ruff.
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add backend/app/services/recent_pages.py backend/app/schemas/recent_pages.py backend/tests/unit
git commit -m "feat(api): summarise an account's first sync day per notebook"
```

---

### Task 3: Stream logic

**Files:**
- Create: `dashboard/lib/stream.ts`
- Modify: `dashboard/lib/api.ts`
- Test: `dashboard/__tests__/lib/stream.test.ts` (create), `dashboard/__tests__/lib/api.test.ts` (extend)

**Interfaces:**
- Consumes: `formatWrittenOn(isoDate: string, now?: Date): string` from `lib/pageMeta.ts` (Phase 2).
- Produces:

```ts
// lib/api.ts
export interface RecentPage { id: number; page_number: number; notebook_id: number; notebook_uuid: string;
  notebook_name: string; full_path: string | null; ocr_status: OcrStatus; ocr_text: string | null;
  title: string | null; written_on: string | null; sent_to: string[]; arrived_at: string }
export interface FirstSyncNotebook { notebook_id: number; notebook_uuid: string; name: string; pages: number;
  transcribed: number; waiting: number; sent_to: string[]; arrived_at: string }
export interface FirstSync { started_at: string; ended_at: string; pages: number; notebooks: FirstSyncNotebook[] }
export interface RecentPagesResponse { items: RecentPage[]; next_cursor: string | null; today_count: number | null; first_sync: FirstSync | null }
export async function getRecentPages(token: string,
  options: { cursor?: string | null; limit?: number; folder?: string | null; todayStart?: Date },
  signal?: AbortSignal): Promise<RecentPagesResponse>;   // today_start sent as toISOString()

// lib/stream.ts
export type StreamRun = { notebookId: number; notebookName: string; pages: RecentPage[] };
export type StreamDay = { key: string /* local YYYY-MM-DD */; label: string; runs: StreamRun[] };
export function startOfLocalDay(d: Date): Date;
export function dayLabel(day: Date, now?: Date): string;
export function groupStream(items: RecentPage[], now?: Date): StreamDay[];
export function entryHeading(run: StreamRun, now?: Date): { notebook: string; title: string | null; meta: string | null };
export function timeOfDay(iso: string): string;                       // '18:42', local
export function lead(input: { todayCount: number; latest: { arrived_at: string; notebook_name: string } | null;
  folderName: string | null; now?: Date }): { headline: string; line: string | null };
export function firstSyncLine(n: FirstSyncNotebook, now?: Date): string | null;  // null: show SentTo instead
```

`groupStream` keeps the server order, buckets by local day, and inside a day makes a new run whenever `notebook_id` differs from the previous item (mockup `runs`). `entryHeading`: one titled page → `{ notebook, title, meta: formatWrittenOn(written_on) or null }`; one untitled page → `{ notebook, title: null, meta: 'page N' }` (rendered "Notebook page N"); a run of k > 1 → `{ notebook, title: null, meta: 'k pages' }` (rendered "Notebook, k pages"). `firstSyncLine`: all waiting → "All 31 wait for December’s allowance"; some → "30 transcribed, 90 wait for December’s allowance"; none waiting → null. The month is the one after `now`, named in English as in Phase 1's `pageState`.

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/stream.test.ts   (now = new Date(2026, 10, 16, 20, 0), local time)
it('labels days', () => {
  expect(dayLabel(new Date(2026, 10, 16), now)).toBe('Today');
  expect(dayLabel(new Date(2026, 10, 15), now)).toBe('Yesterday');
  expect(dayLabel(new Date(2026, 10, 14), now)).toBe('Friday, 14 November');
  expect(dayLabel(new Date(2025, 11, 3), now)).toBe('Wednesday, 3 December 2025');
});
it('groups by local day, not by the UTC date', () => {   // ISO string with Z, built from a local time
  expect(groupStream([page({ arrived_at: new Date(2026, 10, 15, 23, 30).toISOString() })], now)[0].label).toBe('Yesterday');
});
it('makes a new run when the notebook changes, even back to an earlier one', () => {
  const days = groupStream([p('Kitchen', 14), p('Kitchen', 13), p('Journal', 120), p('Kitchen', 12)], now);
  expect(days[0].runs.map((r) => [r.notebookName, r.pages.length])).toEqual([['Kitchen', 2], ['Journal', 1], ['Kitchen', 1]]);
});
it('heads entries', () => {
  expect(entryHeading(run([titled('Kitchen', 'Worktop samples', '2026-11-16')]), now))
    .toEqual({ notebook: 'Kitchen', title: 'Worktop samples', meta: '16 Nov' });
  expect(entryHeading(run([untitled('Ideas', 52)]), now)).toEqual({ notebook: 'Ideas', title: null, meta: 'page 52' });
  expect(entryHeading(run([untitled('Kitchen', 14), untitled('Kitchen', 13)]), now).meta).toBe('2 pages');
});
it('writes the lead', () => {
  expect(lead({ todayCount: 12, latest: l, folderName: null, now }).headline).toBe('12 pages today.');
  expect(lead({ todayCount: 1, latest: l, folderName: 'Renovation', now }).headline).toBe('1 page today in Renovation.');
  expect(lead({ todayCount: 0, latest: { arrived_at: fri, notebook_name: 'Kitchen' }, folderName: null, now }))
    .toEqual({ headline: 'Nothing new since Friday.', line: 'The last page came from Kitchen.' });
  expect(lead({ todayCount: 0, latest: { arrived_at: threeWeeksAgo, notebook_name: 'Garden' }, folderName: null, now }).headline)
    .toBe('Nothing new since 26 October.');
  expect(lead({ todayCount: 0, latest: null, folderName: null, now }))
    .toEqual({ headline: 'No pages yet.', line: 'Install the Mac app and open it. Pages show up here as they sync.' });
  expect(lead({ todayCount: 0, latest: null, folderName: 'Garden', now })).toEqual({ headline: 'No pages in Garden yet.', line: null });
});
it('describes a first-sync notebook', () => {
  expect(firstSyncLine(fs({ pages: 31, transcribed: 0, waiting: 31 }), now)).toBe('All 31 wait for December’s allowance');
  expect(firstSyncLine(fs({ pages: 120, transcribed: 30, waiting: 90 }), now)).toBe('30 transcribed, 90 wait for December’s allowance');
  expect(firstSyncLine(fs({ pages: 9, transcribed: 9, waiting: 0 }), now)).toBeNull();
});
```

```ts
// __tests__/lib/api.test.ts (extend)
it('getRecentPages sends cursor, limit, folder and today_start', ...);   // URL contains /pages/recent?cursor=c1&limit=30&folder=f1&today_start=<iso>
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- stream api`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** the types, `getRecentPages` (through `apiFetch`, like `getNotebookPages`) and `lib/stream.ts`. Dates use `Intl.DateTimeFormat('en-GB', ...)`.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib dashboard/__tests__
git commit -m "feat(dashboard): stream grouping, headings and lead copy"
```

---

### Task 4: Cursor loading

**Files:**
- Create: `dashboard/lib/useRecentPages.ts`
- Test: `dashboard/__tests__/lib/useRecentPages.test.ts` (create; model it on `__tests__/lib/useNotebookPages.test.ts`)

**Interfaces:**
- Consumes: `RecentPagesResponse` (Task 3).
- Produces:

```ts
export type FetchRecentWindow = (cursor: string | null) => Promise<RecentPagesResponse>;
export interface RecentPagesState {
  items: RecentPage[]; firstSync: FirstSync | null; todayCount: number | null;
  hasMore: boolean; loading: boolean; error: string | null; loaded: boolean;  // loaded: first window arrived
}
export function useRecentPages(key: string | null, fetchWindow: FetchRecentWindow): RecentPagesState & { loadMore: () => Promise<boolean> };
```

`key` is the folder uuid or `'all'`; `null` disables loading. A key change drops what is loaded and fetches the first window; a response for an older key is ignored. Items are deduplicated by `id`. `todayCount` comes from the first window only; `firstSync` from the window that returns it. Only one request is in flight at a time, as in `useNotebookPages`.

- [ ] **Step 1: Write the failing tests**

```ts
it('loads the first window and follows next_cursor', ...);        // fetch(null) then fetch('c1'); hasMore false after next_cursor null
it('drops items it already has', ...);                             // id 5 in both windows -> once
it('resets when the folder changes and ignores the old response', ...);
it('keeps items and reports the error when a window fails', ...);  // error set, hasMore still true
it('keeps the first window’s todayCount', ...);
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- useRecentPages`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `lib/useRecentPages.ts`.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/useRecentPages.ts dashboard/__tests__/lib/useRecentPages.test.ts
git commit -m "feat(dashboard): cursor loading for the stream"
```

---

### Task 5: Stream components

**Files:**
- Create: `dashboard/components/notebook/PageBody.tsx`, `dashboard/components/stream/StreamView.tsx`, `dashboard/components/stream/StreamEntry.tsx`, `dashboard/components/stream/FirstSyncRows.tsx`
- Modify: `dashboard/components/notebook/NotebookPageEntry.tsx` (render `PageBody` under its heading), `dashboard/lib/pageState.ts` (parameter type only)
- Test: `dashboard/__tests__/components/stream/StreamView.test.tsx`, `dashboard/__tests__/components/stream/StreamEntry.test.tsx` (create); `__tests__/components/notebook/NotebookPageEntry.test.tsx` and `__tests__/lib/pageState.test.ts` must stay green unchanged

**Interfaces:**
- Consumes: `pageState`, `SentTo`, `useLoadMoreSentinel`, `getPagePdf`, `useObjectUrl`, Tasks 3 and 4.
- Produces:

```ts
// lib/pageState.ts: parameter widened, behaviour unchanged
export function pageState(page: Pick<Page, 'ocr_status' | 'ocr_text'>, now?: Date): PageState;
```

```tsx
// components/notebook/PageBody.tsx: the part of NotebookPageEntry under its heading
export function PageBody(props: { page: Pick<Page, 'id' | 'ocr_status' | 'ocr_text' | 'sent_to'> }): JSX.Element;
// components/stream/StreamEntry.tsx
export function StreamEntry(props: { run: StreamRun; now?: Date }): JSX.Element;
// components/stream/FirstSyncRows.tsx
export function FirstSyncRows(props: { firstSync: FirstSync; now?: Date }): JSX.Element;
// components/stream/StreamView.tsx
export function StreamView(props: { folder: string | null; folderName: string | null }): JSX.Element;
```

`StreamEntry` (mockup `article.entry`): `<time>` with `timeOfDay` of the first page; `h2` with the notebook name as a link to `/notebooks/<id>?page=<N>` (first page of the run) followed by `entryHeading` (" · " and the bold title plus soft date, or soft "page N" / "k pages"). One page: its `PageBody`. A run: one `section` per page with an `h3` of `pageHeading(page).title` and the written date, or "Page N", then its `PageBody` (mockup `asPage === 'sub'`). Pages in a non-text state use the `.quiet` treatment.

`FirstSyncRows`: a day heading for `ended_at`, then one row per notebook (mockup `flood`): name, "N pages", then `firstSyncLine` in soft text or `<SentTo variant="line">` when it is null, and "Show pages" linking to the notebook. At most `FIRST_SYNC_VISIBLE = 8` rows, then a "Show the other N notebooks" button that reveals the rest.

`StreamView`: the lead (`.lead`, `h1` headline, `p` line), then day groups (`h3.group` with `dayLabel`), entries, then `FirstSyncRows` once `hasMore` is false and `firstSync` is set, then the sentinel `div` while `hasMore`. On a load error: the error in words and a "Show earlier pages" button that retries. While the first window loads: the existing `Skeleton`. It fetches with `getRecentPages(token, { cursor, folder, todayStart: startOfLocalDay(new Date()) })` through `useApiToken`.

- [ ] **Step 1: Write the failing tests**

```tsx
// StreamEntry.test.tsx
it('heads a single titled page with notebook, title and written date', ...);   // 'Kitchen', 'Worktop samples', '16 Nov'
it('heads an untitled page "Notebook page N"', ...);
it('groups a run under "Kitchen, 3 pages" with one section per page', ...);   // 3 h3 headings
it('ends a transcribed page on where it was sent', ...);                      // 'Sent to', 'Notion'; [] -> 'Stays here, not sent to any app'
it('shows a waiting page’s line and no transcript', ...);                     // 'Waits for December’s allowance…'
it('links the notebook name to the page', ...);                               // href '/notebooks/7?page=14'
```

```tsx
// StreamView.test.tsx (mock getRecentPages and useApiToken)
it('shows today’s count and day groups', ...);         // '2 pages today.', 'Today', 'Yesterday'
it('shows the quiet line when nothing came today', ...);
it('says what to do on an empty account', ...);        // 'No pages yet.' + 'Install the Mac app and open it…'
it('shows first-sync rows at the end, capped at 8', ...);   // 10 notebooks -> 8 rows + 'Show the other 2 notebooks'
it('passes the folder to the request', ...);           // getRecentPages called with folder 'house'
it('offers "Show earlier pages" after a failed load', ...);
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- StreamEntry StreamView`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** `PageBody` by moving the body out of `NotebookPageEntry` (its tests stay green without edits), widen `pageState`'s parameter, then the three stream components.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/components dashboard/lib/pageState.ts dashboard/__tests__
git commit -m "feat(dashboard): stream entries, first-sync rows and the stream view"
```

---

### Task 6: Stream as the home tab

**Files:**
- Modify: `dashboard/lib/library.ts`, `dashboard/components/library/LibraryTabs.tsx`, `dashboard/app/dashboard/page.tsx`
- Test: `dashboard/__tests__/lib/library.test.ts` (extend), `dashboard/__tests__/components/library/LibraryTabs.test.tsx` (create)

**Interfaces:**
- Consumes: `StreamView` (Task 5); `AppShell` `filter.path` (Phase 1); `folderFilter` crumbs for the folder name.
- Produces:

```ts
// lib/library.ts
export type LibraryView = 'stream' | 'cards' | 'list';
/** Value of ?view=; anything else, or no value, is 'stream'. */
export function parseView(param: string | null): LibraryView;
```

`LibraryTabs`: "Stream", "Cards", "List" in that order (`role="tablist"`). Choosing a tab writes `?view=cards` or `?view=list` next to `?folder=`; choosing Stream removes `view` from the URL. If Phase 1 parses `?view=` inline in the page, move that into `parseView`. On `/dashboard`, the Stream tab renders `<StreamView folder={path.at(-1) ?? null} folderName={crumbs.at(-1)?.name ?? null} />`; Cards and List render as in Phase 1. Search results (`?q=`) still replace the tab content; the setup wizard still takes the main area when `shouldShowSetupWizard` says so; the onboarding checklist and quota notices stay above the tabs.

- [ ] **Step 1: Write the failing tests**

```ts
// library.test.ts (extend)
it.each([[null, 'stream'], ['cards', 'cards'], ['list', 'list'], ['grid', 'stream']])('parseView(%s)', (p, v) => {
  expect(parseView(p)).toBe(v);
});
```

```tsx
// LibraryTabs.test.tsx
it('puts Stream first and selects it by default', ...);    // tabs ['Stream','Cards','List'], Stream aria-selected
it('choosing Cards calls onChange("cards")', ...);
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- library LibraryTabs`
Expected: FAIL.

- [ ] **Step 3: Implement** `parseView`, the third tab and the page wiring.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build && npm run test:e2e`
Expected: green.

- [ ] **Step 5: Look at it**

Backend on local SQLite (`poetry run uvicorn app.main:app --reload --port 8000`), dashboard on the `dashboard` launch config (port 3000). Seed: pages today and on three earlier days, a Kitchen / Journal / Kitchen sequence on one day, one page in each non-text state, a Notion `sync_records` row; then a second account with 40 pages in its first hour. Screenshot at 1440 px and 375 px next to the mockup's Stream in the busy, quiet and first states; check the folder filter, `?view=` on reload, scrolling past 30 pages, and Review Focus 1 and 4 by hand. Say in the commit message body which states were seeded and which were stubbed.

- [ ] **Step 6: Commit**

```bash
git add dashboard/lib dashboard/components dashboard/app dashboard/__tests__
git commit -m "feat(dashboard): Stream is the home tab"
```
