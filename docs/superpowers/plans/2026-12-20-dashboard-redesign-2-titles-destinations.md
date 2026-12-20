# Dashboard Redesign, Phase 2: Page Titles and Destinations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every transcribed page has a title and a written date when its transcript yields them, every page and notebook knows where it was sent, and Cards, List and the notebook page show both.

**Architecture:** Two nullable columns on `pages` (`title`, `written_on`) are derived from `ocr_text` by a pure module and set wherever `ocr_text` is written; a hand-run job fills existing rows. Destinations are read from `sync_records` in bulk by a small service (one query per request, never per row) and added to the page, notebook and tree responses as display names. The dashboard renders them through one `SentTo` component and one heading helper.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic, pytest (SQLite); Next.js 15, React 18, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-20-dashboard-redesign-design.md` (section "Page titles"). Visual reference: `docs/design-directions/merged.html` (`.card .ex b`, `.to`, `sentTo`, `entryHtml` with `asPage`). Roadmap: `2026-12-20-dashboard-redesign-roadmap.md`. Names from Phase 1 (`lib/library.ts`, `lib/pageState.ts`, `NotebookCards`, `NotebookList`, `NotebookHeader`, `NotebookPageEntry`) are used as `2026-12-20-dashboard-redesign-1-foundation-library.md` defines them.

## Decisions taken in this plan

- **An untitled page shows "Page N" only.** No first-line fallback: the first line is usually the date or a list item, and a heading made of it reads as noise.
- **The written date reuses `extract_page_date`** (`app/processors/todo_extractor.py`), the parser todo dates already use. It accepts `**Date: dd-mm-yyyy**`, `Date: dd/mm/yy`, `.` or `/` separators, 2-digit years (read as 20yy) and bare date lines from older transcripts; an impossible date gives None. Todos and pages therefore never disagree on a page's date.
- **A heading that is only a date is not a title** (older transcripts wrote `## 20-11-2026`); the next heading is used.
- **Destinations are display names** computed in the backend (`["Notion", "Obsidian"]`), so the Todos phase reuses the same mapping.
- **A page counts as sent to Notion** when a `sync_records` row with `target_name="notion"`, `item_type="page_text"`, `status="success"` exists for its `page_uuid`. **A page counts as sent to Obsidian** when the notebook's Obsidian row (`target_name="obsidian"`, `item_type="notebook"`, `status="success"`, written by `POST /integrations/obsidian/sync/confirm`) has `synced_at` at or after the page's `ocr_completed_at`. Obsidian has no per-page rows, so this is the closest true statement.
- **A notebook's destinations** are the page targets above for any of its pages, plus Obsidian when the notebook has a success row. Notion `item_type="notebook"` rows (a Notion page created for the notebook) do not count: they exist before any text was sent.

## Global Constraints

- Commit directly on branch `redesign` in `/Users/gottino/Code/rmirror-redesign`. No push, no PR. Commit with the personal (gmail) git identity; check `git config user.email` before the first commit.
- Backend commands run in `backend/` through `poetry run` (alembic, pytest, ruff, python). Before every backend commit: `poetry run ruff check .` and `poetry run pytest -x -q --ignore=test_notion_properties.py`, both green.
- Dashboard commands run in `dashboard/`. Before every dashboard commit: `npm test`, `npm run lint` (includes `npm run lint:design`), `npm run build`, all green.
- Colour only through token classes (`status-sent`, `status-sent-bg`, `status-wait`, `muted-foreground`, ...). No new `EXEMPT` entries in `design/check-styles.mjs`.
- Copy: "transcribed", never "OCR" or "read". Sentence case. No all-caps labels. No arrows on buttons.
- Blocking calls stay off the event loop (`run_off_loop`, `app/utils/concurrency.py`). This phase adds no SDK calls; database work runs in the request's session as today.
- SQLAlchemy sessions opened by the job are closed in `finally`.
- No secrets in code, logs, commits or chat.
- Update root `CLAUDE.md` in the task that changes the schema (Task 1) and in the task that adds the job (Task 3).
- The migration created here comes before the two-way todo sync migration (`docs/superpowers/plans/2026-12-20-todo-two-way-sync.md`), which must then revise this one.

## Review Focus

1. A transcript whose first heading is a date (`## 20-11-2026`) or empty (`## `): the title is the next real heading, never a date (Task 1).
2. A page re-uploaded with new content that has no heading, that waits for the allowance, or whose transcription fails: its old title and date are cleared, not left stale (Task 2).
3. A card whose excerpt starts with the same words as its bold title: the title is not shown twice (Task 5).
4. A notebook fetched by the Obsidian plugin before its newest page was transcribed: that page does not claim "Sent to Obsidian" (Task 4).
5. A written date of `2026-01-01` shown in a browser west of UTC: it reads "1 Jan", not "31 Dec", because the date string is never parsed as a UTC instant (Task 5).

## File Structure

| File | Responsibility |
|---|---|
| `backend/alembic/versions/a9d4e2f7c1b3_page_title_written_on.py` (create) | the two columns |
| `backend/app/models/page.py` (modify) | `title`, `written_on` |
| `backend/app/services/page_title.py` (create) | pure derivation, `apply_page_title` |
| `backend/app/api/processing.py`, `backend/app/jobs/process_pending_pages.py`, `backend/app/services/page_events.py` (modify) | call `apply_page_title` where `ocr_text` changes |
| `backend/app/jobs/backfill_page_titles.py` (create) | hand-run backfill and measurement |
| `backend/app/services/destinations.py` (create) | display names; bulk notebook and page destinations |
| `backend/app/schemas/page.py`, `backend/app/schemas/notebook.py`, `backend/app/api/notebooks.py` (modify) | new response fields |
| `dashboard/lib/api.ts` (modify) | types |
| `dashboard/lib/pageMeta.ts` (create) | written-date format, page heading, card lead |
| `dashboard/components/SentTo.tsx` (create) | "Sent to ..." / "Stays here" |
| `dashboard/components/library/NotebookCards.tsx`, `NotebookList.tsx`, `components/notebook/NotebookHeader.tsx`, `NotebookPageEntry.tsx` (modify) | show titles and destinations |

---

### Task 1: Columns and derivation

**Files:**
- Create: `backend/alembic/versions/a9d4e2f7c1b3_page_title_written_on.py`, `backend/app/services/page_title.py`
- Modify: `backend/app/models/page.py`, `CLAUDE.md` (root; `pages` line under "Core Tables")
- Test: `backend/tests/unit/test_page_title.py` (create)

**Interfaces:**
- Consumes: `extract_page_date(text: Optional[str]) -> Optional[datetime]` and `parse_date_line(line: str) -> Optional[datetime]` from `app/processors/todo_extractor.py`.
- Produces:

```python
# app/models/page.py
title: Mapped[str | None] = mapped_column(String(300), nullable=True)
written_on: Mapped[date | None] = mapped_column(Date, nullable=True)

# app/services/page_title.py
TITLE_MAX_LENGTH = 300
def derive_title(ocr_text: str | None) -> str | None: ...
def derive_written_on(ocr_text: str | None) -> date | None: ...
def apply_page_title(page: Page) -> bool:
    """Set page.title and page.written_on from page.ocr_text; True if either changed. Caller commits."""
```

Migration: `revision = "a9d4e2f7c1b3"`, `down_revision = "e4b9c7a1d2f3"` (the head on `origin/main` and on `redesign`; confirm with `poetry run alembic heads`). `upgrade` adds both columns nullable, no default, no index; `downgrade` drops them. Existing rows stay NULL until Task 3.

`derive_title`: walk the lines; a heading is a line matching `^#{1,3}\s+(.+)$` (`####` and `#tag` are not headings). Strip a trailing run of `#`, emphasis and code marks (`**`, `__`, `*`, `_`, `~~`, backticks), and collapse whitespace. Skip a heading that is empty after stripping or for which `parse_date_line` returns a date. Return the first remaining heading cut to `TITLE_MAX_LENGTH` characters and right-stripped; else None. `derive_written_on` returns `extract_page_date(ocr_text).date()` or None. Neither function raises for any `str` or None.

- [ ] **Step 1: Write the failing tests**

```python
# tests/unit/test_page_title.py
@pytest.mark.parametrize("text, expected", [
    ("**Date: 16-11-2026**\n---\n## Worktop samples\nOak, oiled", "Worktop samples"),
    ("# **Call with _Marta_**", "Call with Marta"),
    ("### `Plan` ~~old~~ new ##", "Plan old new"),
    ("## 20-11-2026\n## Real heading", "Real heading"),
    ("## \n### Next", "Next"),
    ("#### Too deep\n#hashtag", None),
    ("Just text\n- [ ] a todo", None),
    ("", None),
    (None, None),
])
def test_derive_title(text, expected):
    assert derive_title(text) == expected

def test_title_is_capped():
    assert derive_title("## " + "a" * 400) == "a" * 300

@pytest.mark.parametrize("text, expected", [
    ("**Date: 16-11-2026**\n---\n## X", date(2026, 11, 16)),
    ("Date: 16/11/26", date(2026, 11, 16)),
    ("**Date: 16.11.2026**", date(2026, 11, 16)),
    ("**Date: 31-02-2026**", None),
    ("Met on 16-11-2026 at the shop", None),
    ("## A\n**Date: 01-12-2026**\n**Date: 02-12-2026**", date(2026, 12, 1)),
    (None, None),
])
def test_derive_written_on(text, expected):
    assert derive_written_on(text) == expected

@pytest.mark.parametrize("text", ["\x00", "#" * 10_000, "## **", "**Date: 99-99-9999**", "\n" * 5000])
def test_never_raises(text):
    derive_title(text); derive_written_on(text)

def test_apply_page_title_reports_change():
    page = Page(ocr_text="## Beds for spring\n**Date: 03-11-2026**")
    assert apply_page_title(page) is True
    assert (page.title, page.written_on) == ("Beds for spring", date(2026, 11, 3))
    assert apply_page_title(page) is False
    page.ocr_text = None
    assert apply_page_title(page) is True and page.title is None and page.written_on is None
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_page_title.py -q`
Expected: FAIL, `ModuleNotFoundError: app.services.page_title`.

- [ ] **Step 3: Implement** the migration, the two model columns and `app/services/page_title.py`.

- [ ] **Step 4: Run the checks**

Run: `poetry run alembic upgrade head && poetry run alembic downgrade -1 && poetry run alembic upgrade head` (local SQLite), then `poetry run pytest tests/unit/test_page_title.py -q`, then the full suite and ruff.
Expected: migrations apply both ways; all green.

- [ ] **Step 5: Update root `CLAUDE.md`**: the `pages` line under "Core Tables" lists `title` (first heading of the transcript) and `written_on` (first date line), both nullable.

- [ ] **Step 6: Commit**

```bash
git add backend/alembic/versions/a9d4e2f7c1b3_page_title_written_on.py backend/app/models/page.py backend/app/services/page_title.py backend/tests/unit/test_page_title.py CLAUDE.md
git commit -m "feat(pages): title and written date derived from the transcript"
```

---

### Task 2: Keep titles current wherever the transcript changes

**Files:**
- Modify: `backend/app/api/processing.py` (upload path before the `db.commit()` that follows the create/update block; unreadable-page path that writes `failed`), `backend/app/jobs/process_pending_pages.py` (`record_ocr_failure`; the success branch after `page.ocr_text = ocr_text`), `backend/app/services/page_events.py` (`on_ocr_completed`)
- Test: `backend/tests/unit/test_page_title_writes.py` (create)

**Interfaces:**
- Consumes: `apply_page_title(page: Page) -> bool` (Task 1); the `api` fixture of `tests/unit/test_todo_pipeline.py` (import it into the new module the way `test_query_counts.py` imports `test_app`), which returns `(upload(text), client, user)`.
- Produces: no new names. After this task, `page.title` and `page.written_on` always match `page.ocr_text` once the writer commits.

Call sites: in the upload path call `apply_page_title(page)` once after the `if not page_created:` block and the `record_ocr_failure` call, so it covers new pages (inserted by `get_or_create_page`, which bypasses ORM events), changed content, `PENDING_QUOTA` content (text `""`) and failures. In the unreadable-page path call it after the values are set. In `record_ocr_failure` call it after `page.ocr_text = None`. In the pending worker call it right after `page.ocr_text = ocr_text`. In `on_ocr_completed`, first thing: `if apply_page_title(page): db.commit()` (a safety net for any future writer; a no-op for the paths above).

- [ ] **Step 1: Write the failing tests**

```python
# tests/unit/test_page_title_writes.py
async def test_upload_sets_title_and_date(db, api):
    upload, _, _ = api
    upload("**Date: 16-11-2026**\n---\n## Worktop samples\nOak")
    page = db.query(Page).one()
    assert (page.title, page.written_on) == ("Worktop samples", date(2026, 11, 16))

async def test_reupload_without_heading_clears_title(db, api): ...
    # upload("## Worktop samples"); upload("Only a line of text"); db.expire_all() -> title None

def test_ocr_failure_clears_title(db, test_notebook):
    page = Page(notebook_id=test_notebook.id, page_uuid="p1", ocr_status="completed",
                ocr_text="## Old", title="Old", written_on=date(2026, 1, 1))
    record_ocr_failure(page)
    assert page.title is None and page.written_on is None

def test_on_ocr_completed_fills_a_missing_title(db, test_notebook):
    page = Page(notebook_id=test_notebook.id, page_uuid="p2", ocr_status="completed", ocr_text="## Beds")
    db.add(page); db.commit()
    on_ocr_completed(db, page, test_notebook)
    db.expire_all()
    assert db.get(Page, page.id).title == "Beds"
```

Mark the two upload tests the way the tests in `test_todo_pipeline.py` are marked (same `pytest.mark` usage and fixtures).

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_page_title_writes.py -q`
Expected: FAIL (titles are None).

- [ ] **Step 3: Implement** the five call sites above.

- [ ] **Step 4: Run the checks**

Run: `poetry run pytest tests/unit/test_page_title_writes.py tests/unit/test_todo_pipeline.py tests/unit/test_pending_quota_worker.py tests/unit/test_stored_pages.py -q`, then the full suite and ruff.
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add backend/app/api/processing.py backend/app/jobs/process_pending_pages.py backend/app/services/page_events.py backend/tests/unit/test_page_title_writes.py
git commit -m "feat(pages): set the title and written date whenever the transcript changes"
```

---

### Task 3: Backfill job and measurement

**Files:**
- Create: `backend/app/jobs/backfill_page_titles.py`
- Modify: `CLAUDE.md` (root; one line under "Common Workflows" naming the command)
- Test: `backend/tests/unit/test_backfill_page_titles.py` (create)

**Interfaces:**
- Consumes: `apply_page_title` (Task 1), `SessionLocal` from `app/database.py`.
- Produces:

```python
@dataclass
class BackfillReport:
    scanned: int      # completed pages with non-empty text
    titled: int       # of those, pages that get (or have) a title
    dated: int        # of those, pages that get (or have) a written date
    changed: int      # rows whose title or date differs from the stored value
def backfill_page_titles(db: Session, *, apply: bool, batch_size: int = 500) -> BackfillReport: ...
def main(argv: list[str] | None = None) -> int: ...   # argparse: --apply, --batch-size
```

Batches by keyset on `Page.id` (`id > last_id ORDER BY id LIMIT batch_size`) over pages with `ocr_status == "completed"` and non-empty `ocr_text`, removed pages included. With `apply=True` it commits after each batch; without it, it calls `db.rollback()` after each batch and writes nothing, so the dry run is the measurement. `main` opens `SessionLocal()`, closes it in `finally`, prints the report as one line (`scanned=… titled=… (NN.N%) dated=… (NN.N%) changed=…`) and returns 0. Not wired into deploy.

Run by hand (document both lines in the module docstring and in `CLAUDE.md`):

```bash
cd /var/www/rmirror-cloud/backend && poetry run python -m app.jobs.backfill_page_titles            # report only, writes nothing
cd /var/www/rmirror-cloud/backend && poetry run python -m app.jobs.backfill_page_titles --apply    # write titles and dates
```

Read-only SQL for production, to run after `--apply` (put it in the docstring too; do not run it in this task):

```sql
SELECT count(*)                                              AS transcribed,
       count(*) FILTER (WHERE title IS NOT NULL)             AS titled,
       round(100.0 * count(*) FILTER (WHERE title IS NOT NULL) / nullif(count(*), 0), 1) AS titled_pct,
       count(*) FILTER (WHERE written_on IS NOT NULL)        AS dated
FROM pages
WHERE ocr_status = 'completed' AND coalesce(ocr_text, '') <> '' AND removed_at IS NULL;
-- Per user: add  JOIN notebooks n ON n.id = pages.notebook_id  and  GROUP BY n.user_id
```

- [ ] **Step 1: Write the failing tests**

```python
# tests/unit/test_backfill_page_titles.py   (seed: 3 completed pages, one with a heading and a date,
#  one with text only, one empty; one pending_quota page with a heading in ocr_text)
def test_dry_run_reports_and_writes_nothing(db, seeded):
    report = backfill_page_titles(db, apply=False, batch_size=2)
    assert (report.scanned, report.titled, report.dated, report.changed) == (2, 1, 1, 1)
    db.expire_all()
    assert db.query(Page).filter(Page.title.isnot(None)).count() == 0

def test_apply_writes_and_is_idempotent(db, seeded):
    assert backfill_page_titles(db, apply=True, batch_size=2).changed == 1
    assert backfill_page_titles(db, apply=True, batch_size=2).changed == 0
    assert db.query(Page).filter(Page.title.isnot(None)).count() == 1

def test_main_closes_its_session():
    with patch("app.jobs.backfill_page_titles.SessionLocal") as factory, \
         patch("app.jobs.backfill_page_titles.backfill_page_titles", return_value=BackfillReport(0, 0, 0, 0)):
        assert main([]) == 0
    factory.return_value.close.assert_called_once()
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_backfill_page_titles.py -q`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `app/jobs/backfill_page_titles.py` (with `if __name__ == "__main__": raise SystemExit(main())`).

- [ ] **Step 4: Run the checks**

Run: `poetry run python -m app.jobs.backfill_page_titles` against the local SQLite database, then the full suite and ruff.
Expected: one report line; suite green.

- [ ] **Step 5: Commit**

```bash
git add backend/app/jobs/backfill_page_titles.py backend/tests/unit/test_backfill_page_titles.py CLAUDE.md
git commit -m "feat(pages): hand-run backfill of page titles with a dry-run report"
```

---

### Task 4: Destinations and the new API fields

**Files:**
- Create: `backend/app/services/destinations.py`
- Modify: `backend/app/schemas/page.py`, `backend/app/schemas/notebook.py`, `backend/app/api/notebooks.py` (`get_notebooks_tree`, `get_notebook`, `list_notebook_pages`)
- Test: `backend/tests/unit/test_destinations.py` (create), `backend/tests/unit/test_notebook_pages_api.py`, `backend/tests/unit/test_query_counts.py` (extend)

**Interfaces:**
- Consumes: `supports(target_name, PAGE_TEXT)` from `app/integrations/registry.py`; `SyncRecord`.
- Produces:

```python
# app/services/destinations.py
DISPLAY_NAMES: dict[str, str] = {"notion": "Notion", "obsidian": "Obsidian", "todoist": "Todoist", "notion-todos": "Notion"}
def display_names(targets: Iterable[str]) -> list[str]:
    """Mapped, deduplicated, in the order Notion, Obsidian, Todoist; unknown targets dropped."""
@dataclass(frozen=True)
class PageRef:
    page_id: int
    page_uuid: str | None
    notebook_uuid: str
    ocr_completed_at: datetime | None
def notebook_destinations(db: Session, user_id: int, notebook_uuids: Collection[str] | None = None) -> dict[str, list[str]]:
    """notebook_uuid -> display names. One query."""
def page_destinations(db: Session, user_id: int, pages: Sequence[PageRef]) -> dict[int, list[str]]:
    """page_id -> display names. One query; no query for an empty sequence."""
```

Rules are those under "Decisions taken in this plan": only `status == "success"`; page targets are those where `supports(name, PAGE_TEXT)` plus `obsidian`; todo targets never appear. `page_destinations` selects, in one statement, the success rows with `item_type == "page_text"` and `page_uuid` in the given uuids, or with `target_name == "obsidian"`, `item_type == "notebook"` and `notebook_uuid` in the given notebooks.

Response fields:
- `schemas/page.py` `Page`: `title: str | None = None`, `written_on: date | None = None`, `sent_to: list[str] = []`. Routes build items with `PageSchema.model_validate(page, from_attributes=True).model_copy(update={"sent_to": ...})`.
- `schemas/notebook.py` `NotebookWithPages`: `destinations: list[str] = []`.
- Tree node dict: `latest_title: str | None` and `destinations: list[str]` (`[]` for folders and non-notebooks). `latest_title` comes from the existing `ranked` subquery: add `Page.title`, a `has_title` case and an `rn_title` window partitioned by `(notebook_id, has_title)` ordered by `coalesce(Page.ocr_completed_at, Page.updated_at)` descending, and widen the outer filter with `and_(has_title == 1, rn_title == 1)`. Destinations come from one `notebook_destinations(db, user.id)` call. The tree therefore adds exactly one statement.

`list_notebook_pages` is shared with the agent-readable `/sync` route; the new fields are additive there.

- [ ] **Step 1: Write the failing tests**

```python
# tests/unit/test_destinations.py
def test_display_names_map_dedupe_and_order():
    assert display_names(["obsidian", "notion-todos", "notion", "todoist", "readwise"]) == ["Notion", "Obsidian", "Todoist"]
def test_page_sent_to_notion_only_on_success(db, user, page): ...   # notion page_text success + notion-todos todo -> {page.id: ["Notion"]}; status "failed" -> no "Notion"
def test_obsidian_counts_only_after_the_page_was_transcribed(db, user, notebook): ...
    # obsidian notebook row synced_at 10:00; page A ocr_completed_at 09:00 -> ["Obsidian"]; page B 11:00 -> no "Obsidian"
def test_notebook_destinations_ignore_notion_notebook_rows_and_todos(db, user, notebook): ...  # -> no entry for that notebook
def test_empty_page_list_runs_no_query(db, db_engine, user):
    with count_statements(db_engine) as s:          # import from tests.unit.test_query_counts
        assert page_destinations(db, user.id, []) == {}
    assert s == []
```

```python
# tests/unit/test_notebook_pages_api.py (extend)
def test_pages_carry_title_written_on_and_sent_to(db): ...
    # GET /notebooks/{id}/pages: titled page -> "title": "Worktop samples", "written_on": "2026-11-16", "sent_to": ["Notion"];
    # untitled page -> None, None, []
def test_notebook_carries_destinations(db): ...     # GET /notebooks/{id} -> "destinations": ["Notion"]

# tests/unit/test_query_counts.py (extend)
def test_tree_latest_title_and_destinations(client_user, db): ...
    # pages: #1 "Old" transcribed day 1, #2 untitled day 2, #3 "New" day 3 -> latest_title "New";
    # untitled notebook -> None; obsidian row -> destinations ["Obsidian"]; folder -> []
```

In `test_tree_query_count_is_constant`, seed an Obsidian row and a Notion `page_text` row for some notebooks and keep `len(many) == len(few)`; the upper bound becomes the current bound plus one (6).

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_destinations.py tests/unit/test_notebook_pages_api.py tests/unit/test_query_counts.py -q`
Expected: FAIL (module missing; fields absent).

- [ ] **Step 3: Implement** `app/services/destinations.py`, the schema fields, then the three routes.

- [ ] **Step 4: Run the checks**

Run: the three test files, then the full suite and ruff.
Expected: green; tree statement count constant and at most 6.

- [ ] **Step 5: Commit**

```bash
git add backend/app/services/destinations.py backend/app/schemas backend/app/api/notebooks.py backend/tests/unit
git commit -m "feat(api): page titles, written dates and destinations on pages, notebooks and the tree"
```

---

### Task 5: Dashboard types, SentTo and the library

**Files:**
- Create: `dashboard/lib/pageMeta.ts`, `dashboard/components/SentTo.tsx`
- Modify: `dashboard/lib/api.ts`, `dashboard/components/library/NotebookCards.tsx`, `dashboard/components/library/NotebookList.tsx`
- Test: `dashboard/__tests__/lib/pageMeta.test.ts`, `dashboard/__tests__/components/SentTo.test.tsx` (create), `dashboard/__tests__/components/library/NotebookCards.test.tsx` (extend)

**Interfaces:**
- Consumes: `plainExcerpt(markdown: string | null): string` from `lib/library.ts` (Phase 1); Task 4 response fields.
- Produces:

```ts
// lib/api.ts (additions)
Page: { title: string | null; written_on: string | null /* YYYY-MM-DD */; sent_to: string[] }
NotebookTreeNode: { latest_title: string | null; destinations: string[] }
NotebookWithPages: { destinations?: string[] }

// lib/pageMeta.ts
/** '16 Nov'; '16 Nov 2025' when the year is not now's year. Splits the string; never new Date(iso). */
export function formatWrittenOn(isoDate: string, now?: Date): string;
/** Heading parts for a page: title or null, and the folio line. */
export function pageHeading(page: Pick<Page, 'page_number' | 'title' | 'written_on'>, now?: Date): { title: string | null; folio: string };
/** Bold title and plain excerpt for a card or row; drops a leading repeat of the title from the excerpt. */
export function cardLead(node: Pick<NotebookTreeNode, 'latest_title' | 'preview'>): { title: string | null; text: string };

// components/SentTo.tsx
export function SentTo(props: { names: string[]; variant: 'line' | 'short' }): JSX.Element;
```

`pageHeading`: title and date → `{ title, folio: 'Page 13, dated 16 Nov' }`; title without date → `{ title, folio: 'Page 13' }`; no title → `{ title: null, folio: 'Page 13' }`.

`SentTo` `line` (mockup `sentTo`): soft "Sent to" followed by one `status-sent` chip per name on `status-sent-bg`; with no names, soft "Stays here, not sent to any app". `short` (mockup `.to`): the names joined with ", " in `status-sent`, weight 600, one line with ellipsis; with no names, soft "Stays here" at weight 400.

Card (mockup `.card`): the excerpt paragraph starts with `cardLead().title` in bold ink (`.card .ex b`), then the text; the bottom line holds `<SentTo variant="short">` on the left and the date on the right (mockup `.meta`). List row: same lead in the excerpt cell and `<SentTo variant="short">` in its own cell, hidden on phones as Phase 1 hides the other cells.

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/pageMeta.test.ts   (now = 2026-11-16T12:00)
it('formats a written date without a year in the current year', () => {
  expect(formatWrittenOn('2026-11-16', now)).toBe('16 Nov');
  expect(formatWrittenOn('2026-01-01', now)).toBe('1 Jan');
  expect(formatWrittenOn('2025-12-03', now)).toBe('3 Dec 2025');
});
it('heads a titled, dated page', () => {
  expect(pageHeading({ page_number: 13, title: 'Worktop samples', written_on: '2026-11-16' }, now))
    .toEqual({ title: 'Worktop samples', folio: 'Page 13, dated 16 Nov' });
});
it('falls back to the page number', () => {
  expect(pageHeading({ page_number: 4, title: null, written_on: '2026-11-16' }, now)).toEqual({ title: null, folio: 'Page 4' });
  expect(pageHeading({ page_number: 4, title: 'Sunday', written_on: null }, now)).toEqual({ title: 'Sunday', folio: 'Page 4' });
});
it('does not repeat the title in the excerpt', () => {
  expect(cardLead({ latest_title: 'Worktop samples', preview: '**Date: 16-11-2026**\n---\n## Worktop samples\nThree oak' }))
    .toEqual({ title: 'Worktop samples', text: 'Three oak' });
  expect(cardLead({ latest_title: null, preview: 'Slept badly' })).toEqual({ title: null, text: 'Slept badly' });
});
```

```tsx
// __tests__/components/SentTo.test.tsx
it('lists where a page went', ...);        // line, ['Notion','Obsidian'] -> 'Sent to', 'Notion', 'Obsidian'
it('says a page stays here', ...);         // line, [] -> 'Stays here, not sent to any app'
it('short form joins names or says "Stays here"', ...);   // 'Notion, Obsidian' / 'Stays here'

// __tests__/components/library/NotebookCards.test.tsx (extend)
it('shows the latest title in bold before the excerpt', ...);   // <b>Worktop samples</b> inside the excerpt
it('shows where the notebook was sent, or "Stays here"', ...);
it('an untitled notebook shows the excerpt only', ...);         // no <b> in the excerpt
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- pageMeta SentTo NotebookCards`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** the types, `lib/pageMeta.ts`, `SentTo`, then the card and row changes. Update test fixtures that build `Page` or `NotebookTreeNode` objects with the new fields.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build`
Expected: green.

- [ ] **Step 5: Commit**

```bash
git add dashboard/lib dashboard/components dashboard/__tests__
git commit -m "feat(dashboard): latest title and destinations on notebook cards and rows"
```

---

### Task 6: Notebook page

**Files:**
- Modify: `dashboard/components/notebook/NotebookHeader.tsx`, `dashboard/components/notebook/NotebookPageEntry.tsx`, `dashboard/app/notebooks/[id]/page.tsx` (pass `destinations` to the header)
- Test: `dashboard/__tests__/components/notebook/NotebookPageEntry.test.tsx` (extend), `dashboard/__tests__/components/notebook/NotebookHeader.test.tsx` (create)

**Interfaces:**
- Consumes: `pageHeading`, `SentTo` (Task 5); `pageState` (Phase 1); `NotebookWithPages.destinations`.
- Produces: `NotebookHeader` takes a `destinations: string[]` prop.

Page entry (mockup `entryHtml` with `asPage`): with a title, `h2` is the title and a soft folio line under it reads `pageHeading().folio`; without one, the heading is "Page N" exactly as in Phase 1. When `pageState(page).kind === 'text'`, the actions row starts with `<SentTo variant="line" names={page.sent_to} />` followed by "Copy as Markdown" and "Original page". Non-text states keep their Phase 1 line and show no destinations. The `id="page-N"` anchor stays on the entry.

Header facts: after "Created", a fact "Sent to" whose value is `<SentTo variant="short">`.

- [ ] **Step 1: Write the failing tests**

```tsx
// NotebookPageEntry.test.tsx (extend)
it('heads a titled page with its title and folio', ...);
  // page_number 13, title 'Worktop samples', written_on '2026-11-16'
  // -> heading named 'Worktop samples'; text 'Page 13, dated 16 Nov'
it('an untitled page is headed "Page N" and nothing else', ...);
  // title null, written_on '2026-11-16' -> heading named 'Page 4'; queryByText(/dated/) is null
it('ends a transcribed page on where it was sent', ...);   // 'Sent to' + 'Notion'; [] -> 'Stays here, not sent to any app'
it('a page waiting for the allowance shows no destinations', ...);

// NotebookHeader.test.tsx
it('lists where the notebook was sent', ...);               // fact 'Sent to' with 'Notion, Obsidian'
it('says "Stays here" when sent nowhere', ...);
```

Pass the props each component takes after Phase 1 (read the component before writing the test; the `...` above stands for those).

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- NotebookPageEntry NotebookHeader`
Expected: FAIL.

- [ ] **Step 3: Implement** the header fact, the entry heading and the destinations line.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build`
Expected: green.

- [ ] **Step 5: Look at it**

Backend on local SQLite with `poetry run alembic upgrade head` and `poetry run python -m app.jobs.backfill_page_titles --apply`; dashboard on the `dashboard` launch config (port 3000). Seed one notebook whose pages have a heading, a date, no heading, and a Notion `sync_records` row. Screenshot Cards, List and the notebook at 1440 px and 375 px next to the mockup's Cards, List and Kitchen notebook; check Review Focus 3 and 5 by hand.

- [ ] **Step 6: Commit**

```bash
git add dashboard/components dashboard/app dashboard/__tests__
git commit -m "feat(dashboard): page titles, written dates and destinations on the notebook page"
```
