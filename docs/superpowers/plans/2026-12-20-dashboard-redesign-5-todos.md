# Dashboard Redesign, Phase 5: Todos View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Todos screen at `/todos` lists every todo grouped under the page it came from, with Open / Done / All tabs and counts, ticking that saves at once, the folder filter, and a "Todos" item with the open count in the sidebar.

**Architecture:** One new endpoint, `GET /todos/by-page`, builds page groups with a bounded number of statements: one grouped query over the whole scope (for order, counts and the window), one for the window's todos, one for their sync records. The dashboard keeps wording, grouping, optimistic ticks and "keep the ticked todo visible" in a pure module (`lib/todos.ts`), loads and refreshes through a hook (`lib/useTodos.ts`), and ticks with the existing `PATCH /todos/{id}`, which already queues the sync.

**Tech Stack:** FastAPI, SQLAlchemy 2, pytest (SQLite); Next.js 15, React 18, Tailwind 3.4, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-20-dashboard-redesign-design.md` (row "Todos"). Visual reference: `docs/design-directions/merged.html` (`todosView`, `sidebar` for the Todos item, CSS block "Todos and search": `.tabs button span`, `.ticks`, `.tk`). Roadmap: `2026-12-20-dashboard-redesign-roadmap.md`. Consumes Phase 1 (`AppShell`, `SidebarNav`, `lib/folders.ts` with `folderFilter` and `pathForFolder`), Phase 2 (`pages.title`, `pages.written_on`, `display_names` in `app/services/destinations.py`, `formatWrittenOn` in `lib/pageMeta.ts`) and Phase 3 (`folder_notebook_filter`, `encode_cursor`, `decode_cursor`, `InvalidCursor` in `app/services/recent_pages.py`) by the names their plans define. Runs after `docs/superpowers/plans/2026-12-20-todo-two-way-sync.md`, which changes the `PATCH /todos/{todo_id}` handler and the `Todo` model; this plan adds a route and changes neither.

## Decisions taken in this plan

- **Group order** is by `sort_at` = the page's `written_on` at 00:00, or else the newest `created_at` among the page's live todos; newest first, then `page_id` descending. The cursor is Phase 3's `encode_cursor(sort_at, page_id)`.
- **Ordering and counting happen in Python** over one grouped row per page in scope. A user has at most a few thousand pages with todos; this keeps the statement count fixed and avoids comparing a `date` with a `datetime` in SQL on both SQLite and Postgres.
- **A todo whose `page_id` is NULL is left out** (its page row is gone). Todos inside a group are in `Todo.id` order, the order they were extracted.
- **`counts` has a third field, `pages`**: the number of pages in scope with any live todo, for "From N pages." It costs nothing (same grouped query).
- **Each group carries `last_todo_at`** (UTC, `Z` suffix) so the date column has something to show for an undated page.
- **`sent_to` covers every live todo of the page**, not only those the tab shows.
- **Refresh replaces the loaded groups** with one request of `limit = min(100, max(30, loaded groups))`. A refresh that was sent before the latest tick settled is dropped.
- **The open count in the sidebar** comes from `GET /todos/by-page?status=open&limit=1` (`counts.open`), cached for 60 seconds per folder; the Todos screen publishes its own count to the same cache, so ticking updates the sidebar at once.
- **Load more** is a text button "Show earlier pages" after the last group (todo lists are short; the Stream uses a sentinel because it is long).
- **Failed tick copy:** "Couldn’t save that. The box is back as it was." in a `role="alert"` line under the lead, cleared by the next tick.

## Global Constraints

- Commit directly on branch `redesign` in `/Users/gottino/Code/rmirror-redesign`. Stage files by path; never stage untracked files you did not create. No push, no PR. Commit with the personal (gmail) git identity; check `git config user.email` before the first commit. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Backend commands run in `backend/` through `poetry run`. Before every backend commit: `poetry run ruff check .` and `SECRET_KEY=test-only-key poetry run pytest -x -q --ignore=test_notion_properties.py`, both green.
- Dashboard commands run in `dashboard/`. Before every dashboard commit: `npm test` (7 known failures under local Node 25 in the apiClient / useApiToken tests are pre-existing; nothing else may fail), `npm run lint` (includes the design lint), and the build as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_test_$(printf 'example.clerk.accounts.dev$' | base64)" NEXT_PUBLIC_API_URL=https://rmirror.io npm run build`.
- Colour only through token classes; no new `EXEMPT` entries in `design/check-styles.mjs`. Green (`status-sent` on `status-sent-bg`) only for "Sent to" names; the failed-tick line is `status-wait`. Checkboxes are ink.
- Copy: "transcribed", never "OCR" or "read". Sentence case. No all-caps labels. No arrows on buttons.
- Blocking calls stay off the event loop (`run_off_loop`, `app/utils/concurrency.py`); the new route makes only database calls in the request session.
- No secrets in code, logs, commits or chat.
- Update root `CLAUDE.md` when an endpoint or route changes (Tasks 1 and 4).
- `GET /todos/` and `PATCH /todos/{todo_id}` keep their behaviour. `/by-page` is declared before `/{todo_id}`, or FastAPI parses "by-page" as an id.

## Review Focus

1. Ticking a todo while a 20-second refresh is in flight: the box stays as ticked, the refresh that left before the tick does not flip it back (Task 3).
2. A todo ticked in the Open tab, then a refresh arrives without it: it stays visible, struck through, in its group until the tab changes (Tasks 2 and 3).
3. A page with a written date and a page without one whose todos are newer: both sort by one rule and paging walks every group once, also with equal sort keys (Task 1).
4. A todo removed by the user, a removed page, a deleted notebook, another user's todo: none appears in groups or counts (Task 1).
5. A `cursor` that is not one, or `status=maybe`: HTTP 400 "Invalid cursor" and 422, never a 500 (Task 1).

## File Structure

| File | Responsibility |
|---|---|
| `backend/app/services/todo_groups.py` (create) | grouped query, order, cursor, counts, window |
| `backend/app/api/todos.py` (modify) | `GET /todos/by-page` and its response models |
| `dashboard/lib/api.ts` (modify) | types, `getTodosByPage`, `updateTodo` |
| `dashboard/lib/todos.ts` (create) | lead copy, headings, dates, tick helpers |
| `dashboard/lib/useTodos.ts`, `dashboard/lib/useTodoCounts.ts` (create) | loading, refresh, optimistic ticks; sidebar count |
| `dashboard/components/todos/TodosView.tsx`, `TodoGroupEntry.tsx` (create) | the screen |
| `dashboard/app/todos/page.tsx` (create) | route, shell, folder filter |
| `dashboard/components/shell/SidebarNav.tsx` (modify) | "Todos" item with the open count |

---

### Task 1: `GET /todos/by-page`

**Files:**
- Create: `backend/app/services/todo_groups.py`
- Modify: `backend/app/api/todos.py`, `CLAUDE.md` (root)
- Test: `backend/tests/unit/test_todos_by_page.py` (create), `backend/tests/unit/test_query_counts.py` (extend)

**Interfaces:**
- Consumes: `folder_notebook_filter(db, user_id, folder_uuid) -> ColumnElement[bool]`, `encode_cursor(arrived_at: datetime, page_id: int) -> str`, `decode_cursor(cursor: str) -> tuple[datetime, int]`, `InvalidCursor` (Phase 3, `app/services/recent_pages.py`); `display_names(targets: Iterable[str]) -> list[str]` (Phase 2, `app/services/destinations.py`); the `client_user` fixture and `count_statements` from `tests/unit/test_query_counts.py`.
- Produces:

```python
# app/api/todos.py (response models)
class PageTodo(BaseModel):
    id: int; text: str; completed: bool
class TodoPageGroup(BaseModel):
    notebook_id: int; notebook_uuid: str; notebook_name: str; full_path: str | None
    page_id: int; page_number: int | None
    title: str | None; written_on: date | None
    last_todo_at: datetime          # UTC, serialised with "Z"
    todos: list[PageTodo]
    sent_to: list[str]              # "Todoist", "Notion"
class TodoCounts(BaseModel):
    open: int; done: int; pages: int
class TodosByPageResponse(BaseModel):
    groups: list[TodoPageGroup]; counts: TodoCounts; next_cursor: str | None

# app/services/todo_groups.py
DEFAULT_PAGES = 30
MAX_PAGES = 100
TodoStatus = Literal["open", "done", "all"]
def todos_by_page(db: Session, user_id: int, *, status: TodoStatus, folder: str | None,
                  limit: int, cursor: str | None) -> TodosByPageResponse: ...
```

Route: `GET /todos/by-page?status=&folder=&limit=&cursor=` on the existing router (agent tokens already rejected), `current_user` from `get_clerk_active_user` like its neighbours; `status: Literal["open","done","all"] = "open"`; `limit: int = Query(DEFAULT_PAGES, ge=1, le=MAX_PAGES)`; `InvalidCursor` becomes HTTP 400 `"Invalid cursor"`.

Statements, in order:
1. (folder only) the folder lookup inside `folder_notebook_filter`.
2. One grouped select over `Todo` joined to `Page` (on `Todo.page_id`) and `Notebook`, where `Todo.user_id == user_id`, `Notebook.user_id == user_id`, `Todo.removed_at IS NULL`, `Page.removed_at IS NULL`, `Notebook.deleted == False`, plus the folder filter; grouped by page and notebook columns; selecting `Page.id`, `Page.title`, `Page.written_on`, `max(Todo.page_number)`, the four notebook columns, `max(Todo.created_at)`, `sum(case(not completed))`, `sum(case(completed))`.
3. For the window's page ids: the live todos (`removed_at IS NULL`), ordered by `Todo.id`.
4. For those todo ids: `SyncRecord.item_id, SyncRecord.target_name` where `user_id`, `item_type == "todo"`, `status == "success"`, `item_id` in the ids as strings.

In Python: `counts` sums over all rows of statement 2 (`pages` = rows with any todo); rows are kept when the status has a todo in them (`open` needs an open todo, `done` a done one, `all` any); sorted by `(sort_at, page_id)` descending; the cursor keeps rows strictly after `(cursor_sort_at, cursor_page_id)` in that order; the window is the first `limit`; `next_cursor` is set when more rows follow. Each group's `todos` keeps only the status's todos (`all`: every one); `sent_to` is `display_names` of the targets of any todo in the page. Statements 3 and 4 are skipped for an empty window.

- [ ] **Step 1: Write the failing tests**

```python
# tests/unit/test_todos_by_page.py   (client from the client_user fixture)
def test_groups_by_page_newest_first(client_user, db): ...
    # Kitchen p12 (title "Call with Marta", written_on 2026-11-14): todos "Measure alcove", "Send floor plan" (done)
    # Journal p118 (no title, no date): todo "Book the dentist", created 2026-11-15 10:00
    # Garden p17 (written_on 2026-11-03): "Turn the compost" (done)
    body = client.get("/v1/todos/by-page").json()
    assert [(g["notebook_name"], g["page_number"]) for g in body["groups"]] == [("Journal", 118), ("Kitchen", 12)]
    assert [t["text"] for t in body["groups"][1]["todos"]] == ["Measure alcove"]
    assert body["counts"] == {"open": 2, "done": 2, "pages": 3}
    assert body["groups"][0]["last_todo_at"].endswith("Z")
def test_done_and_all_tabs(client_user, db): ...
    # status=done -> Kitchen (only "Send floor plan"), Garden; status=all -> 3 groups, Kitchen with both todos
def test_sent_to_names_from_success_records(client_user, db): ...
    # todoist success for "Send floor plan", notion-todos failed for "Measure alcove"
    # -> Kitchen sent_to ["Todoist"] in the open tab although that todo is done; Journal []
def test_excludes_removed_deleted_orphaned_and_foreign(client_user, db): ...
    # removed todo, todo on a page with removed_at, todo in a deleted notebook, todo with page_id None,
    # another user's todo -> none in groups, counts unchanged
def test_folder_scope(client_user, db): ...
    # House{Kitchen}, Garden, Journal: folder=<House uuid> -> Kitchen only, counts for Kitchen only;
    # unknown folder -> groups [], counts all 0
def test_cursor_walks_every_group_once(client_user, db): ...
    # 7 pages, 3 sharing one written_on; limit=2; follow next_cursor -> 7 distinct page_ids in order
def test_bad_input(client_user, db):
    client, _ = client_user
    assert client.get("/v1/todos/by-page", params={"cursor": "nope"}).status_code == 400
    assert client.get("/v1/todos/by-page", params={"status": "maybe"}).status_code == 422
    assert client.get("/v1/todos/by-page", params={"limit": 101}).status_code == 422
def test_list_todos_unchanged(client_user, db): ...   # GET /v1/todos/ still returns the flat list
```

```python
# tests/unit/test_query_counts.py (extend)
def test_todos_by_page_query_count_is_constant(client_user, db, db_engine):
    # few: 2 pages with 1 todo each; many: 60 pages across 15 notebooks, 4 todos each, todoist and
    # notion-todos success records; count GET /v1/todos/by-page?folder=<f>&limit=50 for both
    assert len(many) == len(few) and len(many) <= 4
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_todos_by_page.py -q`
Expected: FAIL (422 for `by-page` parsed as `todo_id`, or 404).

- [ ] **Step 3: Implement** `app/services/todo_groups.py`, the models and the route (above `get_todo`).

- [ ] **Step 4: Run the checks**

Run: `poetry run pytest tests/unit/test_todos_by_page.py tests/unit/test_query_counts.py tests/unit/test_todo_pipeline.py -q`, then ruff and the full suite.
Expected: green.

- [ ] **Step 5: Update root `CLAUDE.md`**: under "Key Architectural Patterns", one line: `GET /todos/by-page` feeds the Todos screen (groups per page, `status`, `folder`, cursor, counts; sent-to from todo sync records).

- [ ] **Step 6: Commit**

```bash
git add backend/app/services/todo_groups.py backend/app/api/todos.py backend/tests/unit/test_todos_by_page.py backend/tests/unit/test_query_counts.py CLAUDE.md
git commit -m "feat(api): todos grouped by the page they came from"
```

---

### Task 2: Todos logic and client

**Files:**
- Create: `dashboard/lib/todos.ts`
- Modify: `dashboard/lib/api.ts`
- Test: `dashboard/__tests__/lib/todos.test.ts` (create), `dashboard/__tests__/lib/api.test.ts` (extend)

**Interfaces:**
- Consumes: `formatWrittenOn(isoDate: string, now?: Date): string` (Phase 2).
- Produces:

```ts
// lib/api.ts
export type TodoStatus = 'open' | 'done' | 'all';
export interface PageTodo { id: number; text: string; completed: boolean }
export interface TodoPageGroup { notebook_id: number; notebook_uuid: string; notebook_name: string; full_path: string | null;
  page_id: number; page_number: number | null; title: string | null; written_on: string | null;
  last_todo_at: string; todos: PageTodo[]; sent_to: string[] }
export interface TodoCounts { open: number; done: number; pages: number }
export interface TodosByPageResponse { groups: TodoPageGroup[]; counts: TodoCounts; next_cursor: string | null }
export async function getTodosByPage(token: string,
  options: { status: TodoStatus; folder?: string | null; limit?: number; cursor?: string | null },
  signal?: AbortSignal): Promise<TodosByPageResponse>;
export async function updateTodo(token: string, id: number, patch: { completed: boolean }): Promise<{ id: number; completed: boolean }>;

// lib/todos.ts
export const TABS: { key: TodoStatus; label: string }[];          // Open, Done, All
export function todosLead(input: { tab: TodoStatus; counts: TodoCounts; folderName: string | null }): { headline: string; line: string };
export function groupHeading(g: TodoPageGroup): { notebook: string; title: string | null; meta: string | null };
export function groupDate(g: TodoPageGroup, now?: Date): string;
export function pageHref(g: TodoPageGroup): string;               // '/notebooks/7?page=12'; '/notebooks/7' when page_number is null
export function applyTick(groups: TodoPageGroup[], id: number, completed: boolean): TodoPageGroup[];
export function shiftCounts(counts: TodoCounts, completed: boolean): TodoCounts;
export function visibleTodos(g: TodoPageGroup, tab: TodoStatus, sticky: ReadonlySet<number>): PageTodo[];
export function keepTicked(fresh: TodoPageGroup[], previous: TodoPageGroup[], sticky: ReadonlySet<number>): TodoPageGroup[];
```

Copy (`where` = ` in <folderName>` or empty; counts pluralised):
- headline: tab `done` → `N todos done{where}.` / `1 todo done{where}.`; otherwise `N open todos{where}.` / `1 open todo{where}.`, or `No open todos{where}.` at 0.
- line: when `open + done > 0`: `From N pages. Tick a box here or on paper.` / `From 1 page. …`; else `Draw a box in front of a line on your reMarkable and it shows up here.`

`groupHeading`: title → `{ notebook, title, meta: null }` (rendered "Notebook · Title"); no title → `{ notebook, title: null, meta: 'page N' }` (rendered "Notebook page N"), `meta: null` when `page_number` is null. `groupDate`: `formatWrittenOn(written_on)` when set, else `last_todo_at` as a local date in the same format ('15 Nov', '3 Dec 2025'). `visibleTodos`: `open` → not completed or in `sticky`; `done` → completed; `all` → every todo. `keepTicked`: for each sticky id missing from `fresh`, take its todo (with its current `completed`) and group from `previous`, put it back into the same page's group in `fresh` (by `Todo.id` order), or re-insert the whole previous group at its previous position relative to its neighbours when the page is gone from `fresh`.

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/todos.test.ts   (now = new Date(2026, 10, 16, 12, 0))
it('writes the lead', () => {
  expect(todosLead({ tab: 'open', counts: { open: 12, done: 4, pages: 6 }, folderName: null }))
    .toEqual({ headline: '12 open todos.', line: 'From 6 pages. Tick a box here or on paper.' });
  expect(todosLead({ tab: 'open', counts: { open: 0, done: 3, pages: 1 }, folderName: 'House' }))
    .toEqual({ headline: 'No open todos in House.', line: 'From 1 page. Tick a box here or on paper.' });
  expect(todosLead({ tab: 'done', counts: { open: 2, done: 1, pages: 2 }, folderName: null }).headline).toBe('1 todo done.');
  expect(todosLead({ tab: 'all', counts: { open: 0, done: 0, pages: 0 }, folderName: null }))
    .toEqual({ headline: 'No open todos.', line: 'Draw a box in front of a line on your reMarkable and it shows up here.' });
});
it('heads a group by title or page number', ...);   // {notebook:'Kitchen',title:'Call with Marta',meta:null}; {notebook:'Journal',title:null,meta:'page 118'}
it('dates a group by its written date, else its newest todo', () => {
  expect(groupDate(g({ written_on: '2026-11-14' }), now)).toBe('14 Nov');
  expect(groupDate(g({ written_on: null, last_todo_at: new Date(2025, 11, 3, 9).toISOString() }), now)).toBe('3 Dec 2025');
});
it('links to the page', () => { expect(pageHref(g({ notebook_id: 7, page_number: 12 }))).toBe('/notebooks/7?page=12'); });
it('ticks without mutating and shifts the counts', ...);   // applyTick returns new arrays; shiftCounts({open:2,done:1,pages:1}, true) -> {open:1,done:2,pages:1}
it('keeps a ticked todo visible in the open tab', () => {
  const sticky = new Set([5]);
  expect(visibleTodos(g({ todos: [t(5, true), t(6, false), t(7, true)] }), 'open', sticky).map((x) => x.id)).toEqual([5, 6]);
});
it('puts a ticked todo back when a refresh drops it', () => {
  const prev = [g({ page_id: 1, todos: [t(5, true), t(6, false)] }), g({ page_id: 2, todos: [t(8, true)] })];
  const fresh = [g({ page_id: 1, todos: [t(6, false)] })];
  expect(keepTicked(fresh, prev, new Set([5, 8])).map((x) => [x.page_id, x.todos.map((y) => y.id)]))
    .toEqual([[1, [5, 6]], [2, [8]]]);
});
```

```ts
// __tests__/lib/api.test.ts (extend)
it('getTodosByPage sends status, folder, limit and cursor', ...);   // /todos/by-page?status=open&folder=f1&limit=30&cursor=c1
it('updateTodo PATCHes completed', ...);                             // PATCH /todos/5 body {"completed":true}
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- todos api`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** the client functions (through `apiFetch`, like `getNotebookPages`) and `lib/todos.ts`.

- [ ] **Step 4: Run the checks**

Run: `npm test -- todos api && npm run lint`
Expected: green apart from the known failures.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/api.ts dashboard/lib/todos.ts dashboard/__tests__/lib/todos.test.ts dashboard/__tests__/lib/api.test.ts
git commit -m "feat(dashboard): todos client, lead copy and tick helpers"
```

---

### Task 3: Loading, refresh and optimistic ticks

**Files:**
- Create: `dashboard/lib/useTodos.ts`, `dashboard/lib/useTodoCounts.ts`
- Test: `dashboard/__tests__/lib/useTodos.test.ts`, `dashboard/__tests__/lib/useTodoCounts.test.ts` (create; model the hook tests on `__tests__/lib/useNotebookPages.test.ts`)

**Interfaces:**
- Consumes: Task 2.
- Produces:

```ts
// lib/useTodos.ts
export const REFRESH_MS = 20_000;
export type FetchTodos = (opts: { cursor: string | null; limit: number }, signal: AbortSignal) => Promise<TodosByPageResponse>;
export type SaveTick = (id: number, completed: boolean) => Promise<unknown>;
export interface TodosState { groups: TodoPageGroup[]; counts: TodoCounts | null; hasMore: boolean;
  loading: boolean; error: string | null; tickError: string | null; sticky: ReadonlySet<number> }
export function useTodos(key: string | null, fetchTodos: FetchTodos, saveTick: SaveTick):
  TodosState & { loadMore: () => Promise<void>; tick: (id: number, completed: boolean) => void };

// lib/useTodoCounts.ts
export function useOpenTodoCount(folder: string | null, enabled: boolean): number | null;
export function publishOpenTodoCount(folder: string | null, open: number): void;
```

`useTodos`: `key` is `<tab>:<folder or 'all'>`; a key change drops everything (including `sticky`) and loads the first window (`limit` 30). `tick` applies `applyTick` and `shiftCounts` at once, adds the id to `sticky`, calls `saveTick`; on failure it restores the box and counts and sets `tickError` to "Couldn’t save that. The box is back as it was."; the next `tick` clears it. Refresh: on `window` `focus` and every `REFRESH_MS` while `document.visibilityState === 'visible'`, fetch `limit = min(100, max(30, groups.length))` from the start and replace `groups`, `counts` and the cursor through `keepTicked` (open tab only; other tabs replace as is). A refresh response is dropped when a tick started after its request or is still in flight. `loadMore` follows `next_cursor` and appends, dropping page ids already shown. The timer and listeners are removed on unmount.

`useOpenTodoCount`: module-level cache keyed by folder, 60 s fresh; when stale and `enabled`, fetches `getTodosByPage(token, { status: 'open', folder, limit: 1 })` through `useApiToken` and stores `counts.open`. `publishOpenTodoCount` writes the cache and notifies subscribers (`useSyncExternalStore`).

- [ ] **Step 1: Write the failing tests**

```ts
// useTodos.test.ts (fake timers; fetch and save are vi.fn)
it('loads the first window and appends on loadMore without repeats', ...);
it('ticks at once and keeps the todo visible', ...);           // groups updated before save resolves; sticky has the id
it('rolls back and says so when saving fails', async () => {
  // save rejects -> todo.completed back to false, counts back, tickError === 'Couldn’t save that. The box is back as it was.'
});
it('refreshes every 20 seconds while visible, not while hidden', ...);
it('refreshes on window focus', ...);
it('drops a refresh that left before a tick', ...);             // refresh pending, tick, refresh resolves with old state -> tick kept
it('resets when the tab or folder changes', ...);               // sticky empty, fetch called with cursor null
```

```ts
// useTodoCounts.test.ts
it('fetches the open count once per minute per folder', ...);
it('shows a published count at once', ...);                      // publishOpenTodoCount('house', 3) -> hook returns 3 without a fetch
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- useTodos useTodoCounts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** both hooks.

- [ ] **Step 4: Run the checks**

Run: `npm test -- useTodos useTodoCounts && npm run lint`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib/useTodos.ts dashboard/lib/useTodoCounts.ts dashboard/__tests__/lib/useTodos.test.ts dashboard/__tests__/lib/useTodoCounts.test.ts
git commit -m "feat(dashboard): todos loading, refresh and optimistic ticks"
```

---

### Task 4: Todos screen, route and sidebar item

**Files:**
- Create: `dashboard/components/todos/TodosView.tsx`, `dashboard/components/todos/TodoGroupEntry.tsx`, `dashboard/app/todos/page.tsx`
- Modify: `dashboard/components/shell/SidebarNav.tsx`, `CLAUDE.md` (root; the protected-routes line under Dashboard gotchas mentions `/todos`)
- Test: `dashboard/__tests__/components/todos/TodosView.test.tsx` (create), `dashboard/__tests__/components/shell/AppShell.test.tsx` (extend; mock `lib/useTodoCounts`)

**Interfaces:**
- Consumes: Tasks 2 and 3; `AppShell` `filter` (Phase 1); `pathForFolder`, `folderFilter` (Phase 1).
- Produces:

```tsx
export function TodosView(props: { folder: string | null; folderName: string | null; now?: Date }): JSX.Element;
export function TodoGroupEntry(props: { group: TodoPageGroup; tab: TodoStatus; sticky: ReadonlySet<number>;
  onTick: (id: number, completed: boolean) => void; now?: Date }): JSX.Element;
```

`TodosView` (mockup `todosView`): tabs `role="tablist"` `aria-label="Show"` with "Open", "Done", "All", each followed by its count in a soft tabular span (`counts.open`, `counts.done`, their sum); the lead `h1` / `p` from `todosLead`; the `tickError` line; groups; "Show earlier pages" while `hasMore`; the existing `Skeleton` while the first window loads; an error line with "Try again" when it fails. Tab state is local; switching tabs resets `sticky` (through the hook key). It publishes `counts.open` with `publishOpenTodoCount` whenever counts change.

`TodoGroupEntry` (mockup `article.entry`): `<time>` with `groupDate`; `h2` with the notebook name as a link to `pageHref(group)`, then " · " and the bold title, or a soft "page N"; the todos as `<button role="checkbox" aria-checked>` with the text as the accessible name (mockup `.tk`: ink box, struck through and soft when checked, 9 px vertical padding on phones); then the destinations line: soft "Sent to" plus a `status-sent` chip per name, or soft "Stays here, not sent to any app" (reuse Phase 2 `SentTo` with `variant="line"`), and a text link "Go to the page" to `pageHref(group)`. A group whose visible todos are empty is not rendered.

`app/todos/page.tsx`: client page inside `Suspense`; fetches the tree like `/dashboard` (`useApiQuery('notebooks-tree', getNotebooksTree)`), reads `?folder=` into a path with `pathForFolder` once the tree is there, passes `filter={{ tree, path, onChange }}` to `AppShell` (no `search`), and `onChange` writes `/todos?folder=<last uuid>` (or `/todos`) with `router.replace`. The folder name comes from `folderFilter(tree, path).crumbs.at(-1)?.name`. The middleware already protects every route except the public ones; no change.

`SidebarNav`: between the folder nav and "Connections", in the same bordered block, a link "Todos" to `/todos` with the open count right-aligned (`useOpenTodoCount(filter?.path.at(-1) ?? null, signedIn)`; no number while null), `aria-current="page"` on `/todos`.

- [ ] **Step 1: Write the failing tests**

```tsx
// TodosView.test.tsx (mock getTodosByPage, updateTodo, useApiToken)
it('shows tabs with counts and the lead', ...);       // 'Open' '2', 'Done' '2', 'All' '4'; '2 open todos.'; 'From 3 pages. Tick a box here or on paper.'
it('heads groups "Notebook · Title" or "Notebook page N" with a date', ...);   // 'Kitchen', 'Call with Marta', '14 Nov'; 'Journal', 'page 118'
it('renders todos as checkboxes and ticks one', async () => {
  fireEvent.click(screen.getByRole('checkbox', { name: 'Measure alcove' }));
  expect(screen.getByRole('checkbox', { name: 'Measure alcove' })).toHaveAttribute('aria-checked', 'true');
  expect(updateTodo).toHaveBeenCalledWith('tok', 11, { completed: true });
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('1 open todo.');
});
it('keeps a ticked todo in the open tab until the tab changes', ...);
it('shows where a page’s todos went and links to the page', ...);   // 'Sent to' + 'Todoist'; 'Stays here, not sent to any app'; 'Go to the page' href '/notebooks/7?page=12'
it('explains how todos appear when there are none', ...);           // 'Draw a box in front of a line on your reMarkable and it shows up here.'
it('says so when a tick fails', ...);                                // role alert 'Couldn’t save that. The box is back as it was.'
it('asks for the folder', ...);                                      // getTodosByPage called with folder 'house'
```

```tsx
// AppShell.test.tsx (extend)
it('shows Todos with the open count and marks it on /todos', ...);   // link 'Todos 12'; aria-current on /todos
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- TodosView AppShell`
Expected: FAIL.

- [ ] **Step 3: Implement** the two components, the route and the sidebar item.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build` (build command as in Global Constraints)
Expected: green apart from the known failures.

- [ ] **Step 5: Look at it**

Backend on local SQLite, dashboard on the `dashboard` launch config (port 3000). Seed todos on titled, untitled and undated pages in two folders, one with a Todoist success record, some done. At 1440 px and 375 px next to the mockup's Todos: each tab, tick and untick, the struck-through todo staying in Open, a reload dropping it, the folder filter and `?folder=` on reload, the sidebar count changing on tick, the empty state on a fresh account. Stop the backend and tick to see the rollback line. Say in the commit body what was seeded.

- [ ] **Step 6: Update root `CLAUDE.md`**: the Dashboard "Protected routes" line lists `/todos` as an example of a signed-in route.

- [ ] **Step 7: Commit**

```bash
git add dashboard/components/todos dashboard/app/todos dashboard/components/shell/SidebarNav.tsx dashboard/__tests__/components/todos dashboard/__tests__/components/shell/AppShell.test.tsx CLAUDE.md
git commit -m "feat(dashboard): Todos screen with tabs, ticks and the folder filter"
```
