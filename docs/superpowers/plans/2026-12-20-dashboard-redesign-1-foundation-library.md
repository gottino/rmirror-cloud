# Dashboard Redesign, Phase 1: Foundation and Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The new palette, type, wordmark and app shell are in place, and the notebook library (Cards, List) and the notebook page are rebuilt in the new design on today's data.

**Architecture:** Design values change in `dashboard/design/tokens.json` only; pages keep using token classes. A new `AppShell` owns the sidebar, the folder filter and the phone drawer for every signed-in page. The 1,266-line home page and the 1,122-line notebook page are split into focused components and pure helper modules; their data fetching (`getNotebooksTree`, `useNotebookPages`, search, export, delete) is kept as it is.

**Tech Stack:** Next.js 15 App Router, React 18, Tailwind 3.4, `next/font`, vitest + Testing Library, Playwright. No backend change.

**Spec:** `docs/superpowers/specs/2026-12-20-dashboard-redesign-design.md`. Visual reference: `docs/design-directions/merged.html` (tabs Cards and List, a notebook such as Kitchen, and the sidebar; ignore Stream, Todos, search results and Connections in this phase). Roadmap: `2026-12-20-dashboard-redesign-roadmap.md`.

## Global Constraints

- Branch from `redesign` (itself from `origin/main`); draft PR into `redesign`. Do not merge, do not touch `main`. Worktree under `~/Code/`. Commit with the personal (gmail) git identity.
- All commands run in `dashboard/` unless a step says otherwise.
- Colour only through token classes. `npm run lint:design` must pass; no new entries in its `EXEMPT` list.
- Fonts: Bricolage Grotesque for headings only (weights 500, 700); Hanken Grotesk for everything else (400, 500, 600, 700). No serif anywhere.
- Colour means status only: green = sent / connected, terracotta = being transcribed or a problem. Buttons, links, selection and focus are ink.
- Copy: "transcribed", never "OCR" or "read". Sentence case. No all-caps labels, no arrows on buttons, no card with a coloured left edge.
- The sidebar becomes a drawer below 1024 px (Tailwind `lg`), as today.
- The landing page (`app/page.tsx`, `components/MacWindowFrame.tsx`) is not touched.
- Keep working: `?q=`, `?range=`, `?folder=` and `?setup=1` on the home page (check how the folder path is kept in the URL today and keep that form); `?page=N` on the notebook page; the onboarding checklist, setup wizard, quota notices and terms dialog. They are restyled in Phase 7, not here.
- No backend change. Page titles and "sent to" are Phase 2; this phase shows "Page N" and no destinations.

## Review Focus

1. An account with about 400 notebooks: Cards and List stay usable. Each date group shows at most 12 and a "Show all N in …" control (Task 3).
2. A notebook whose excerpt is raw Markdown (`**Date: 16-11-2026** --- ## Worktop`): the card shows plain text (Task 3).
3. A notebook with no transcribed page, and an account with no notebooks: each shows a sentence saying what happens next, not an empty area (Tasks 3 and 4).
4. Phone width 375 px: nothing scrolls sideways; the drawer opens, traps nothing, and closes on Escape, on the scrim and after choosing a folder (Task 2).
5. A page that is being transcribed, waiting for the allowance, failed or empty: each shows its own line in words, and none shows an empty transcript (Task 4).

## File Structure

| File | Responsibility |
|---|---|
| `design/tokens.json`, `design/contrast-pairs.json` (modify) | the palette and fonts |
| `app/layout.tsx`, `tailwind.config.ts` (modify) | load the two fonts; `font-display` |
| `components/Wordmark.tsx` (create) | the rM mark running into "irror" |
| `lib/folders.ts` (create) | folder-filter helpers moved out of `app/dashboard/page.tsx` |
| `components/shell/AppShell.tsx`, `components/shell/SidebarNav.tsx` (create) | sidebar, folder filter, phone drawer |
| `lib/library.ts` (create) | date groups, caps, plain-text excerpt |
| `components/library/NotebookCards.tsx`, `NotebookList.tsx`, `LibraryTabs.tsx` (create) | the two notebook views |
| `app/dashboard/page.tsx` (modify) | composition only |
| `components/notebook/NotebookHeader.tsx`, `NotebookPageEntry.tsx` (create) | notebook page parts |
| `app/notebooks/[id]/page.tsx` (modify) | composition only |
| `components/Sidebar.tsx` (delete at the end of Task 2) | replaced by the shell |

---

### Task 1: Palette, fonts and wordmark

**Files:**
- Modify: `design/tokens.json`, `design/contrast-pairs.json`, `tailwind.config.ts`, `app/layout.tsx`
- Generated (commit them): `app/tokens.css`, `../backend/app/templates/email/tokens.json`
- Create: `components/Wordmark.tsx`, `public/rm-mark.svg` (copy of `docs/design-directions/rm-mark.svg`)
- Test: `__tests__/design/tokens.test.ts` (existing, must stay green), `__tests__/components/Wordmark.test.tsx` (create)

**Interfaces:**
- Produces: Tailwind class `font-display`; CSS variables `--font-display`, `--font-sans`; colour tokens `status-sent`, `status-sent-bg`, `status-wait`; `<Wordmark className? />`.

Semantic colour values (set these token values; they stop being aliases of the brand-named tokens):

| Token | Value | | Token | Value |
|---|---|---|---|---|
| `background` | `#fdfcf9` | | `border` | `#e4e0d7` |
| `foreground` | `#1d1c1a` | | `input` | `#e4e0d7` |
| `card` | `#fdfcf9` | | `ring` | `#1d1c1a` |
| `card-foreground` | `#1d1c1a` | | `primary` | `#1d1c1a` |
| `muted` | `#f2f0eb` | | `primary-hover` | `#3a3835` |
| `muted-foreground` | `#756f64` | | `primary-foreground` | `#fdfcf9` |
| `secondary` | `#e6e3db` | | `success` | `#2f6a4f` |
| `secondary-foreground` | `#1d1c1a` | | `accent` | `#1d1c1a` |
| `status-sent` (new) | `#2f6a4f` | | `status-sent-bg` (new) | `#e8f0e9` |
| `status-wait` (new) | `#a8442f` | | `destructive-text` | `#a8442f` |

Brand-named tokens (`terracotta*`, `amber*`, `sage*`, `soft-cream`, `warm-*`) keep their values; Phase 7 removes the ones no longer used.

- [ ] **Step 1: Write the failing tests**

Add to `design/contrast-pairs.json`: `status-sent` on `status-sent-bg` (4.5), `status-wait` on `background` (4.5), `muted-foreground` on `muted` (4.5), `foreground` on `muted` (4.5), `foreground` on `secondary` (4.5).

```tsx
// __tests__/components/Wordmark.test.tsx
it('is one image named rMirror', () => {
  render(<Wordmark />);
  expect(screen.getByRole('img', { name: 'rMirror' })).toBeInTheDocument();
});
it('typesets only "irror"', () => {
  const { container } = render(<Wordmark />);
  expect(container.textContent).toBe('irror');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- tokens Wordmark`
Expected: FAIL (unknown tokens `status-sent`…; `Wordmark` not found).

- [ ] **Step 3: Tokens and fonts**

Set the values above and add the three new tokens. In `type.families`, `sans` becomes `var(--font-hanken), -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif` and a new `display` is `var(--font-bricolage), ` followed by the same fallbacks. Heading type styles (`display`, `h1`, `h2`, `h3`) get letter spacing `-0.02em`; `display` is 44 px / 1.0 / 700. In `tailwind.config.ts` add `display: "var(--font-display)"` to `fontFamily`. In `app/layout.tsx` load `Bricolage_Grotesque` and `Hanken_Grotesk` from `next/font/google` (`display: 'swap'`, variables `--font-bricolage` and `--font-hanken`) and put both variable classes on `<html>`. In `app/globals.css` the heading rules use `var(--font-display)`. Run `npm run tokens`.

If the `muted-foreground` on `muted` pair fails the contrast test, darken `muted-foreground` step by step toward `#6b655b` until it passes; do not lower the threshold.

- [ ] **Step 4: Wordmark**

`Wordmark` renders a `span` with `role="img"` and `aria-label="rMirror"` holding the inline SVG path from `rm-mark.svg` (`fill="currentColor"`, `aria-hidden`) followed by the text `irror` in `font-display` weight 700, baseline-aligned so the mark's M runs into the i (see `.brand` in the mockup for the proportions).

- [ ] **Step 5: Run the checks**

Run: `npm test && npm run lint && npm run tokens -- --check`
Then: `cd ../backend && poetry run pytest tests/unit/test_email_golden.py -q`
Expected: dashboard green. If the email golden test fails because colours changed, regenerate the golden files the way that test file documents, and look at the rendered emails (launch config `email-fixtures`, port 3002) before committing them.

- [ ] **Step 6: Commit**

```bash
git add design app/tokens.css app/layout.tsx app/globals.css tailwind.config.ts components/Wordmark.tsx public/rm-mark.svg __tests__ ../backend/app/templates/email ../backend/tests
git commit -m "feat(design): ink-on-paper palette, Bricolage and Hanken type, rM wordmark"
```

---

### Task 2: App shell with the folder filter

**Files:**
- Create: `lib/folders.ts`, `components/shell/AppShell.tsx`, `components/shell/SidebarNav.tsx`
- Modify: `app/dashboard/page.tsx`, `app/notebooks/[id]/page.tsx`, `app/integrations/page.tsx`, `app/settings/page.tsx`, `app/billing/page.tsx`, `app/admin/waitlist/page.tsx`, both `setup` pages (swap their own `Sidebar` + menu button + overlay for `AppShell`), `components/UserMenu.tsx`
- Delete: `components/Sidebar.tsx`
- Test: `__tests__/lib/folders.test.ts`, `__tests__/components/shell/AppShell.test.tsx` (create)

**Interfaces:**
- Produces:

```ts
// lib/folders.ts  (moved from app/dashboard/page.tsx, behaviour unchanged)
export function folderHasNotebooks(node: NotebookTreeNode): boolean;
export function getNotebooksFromNode(node: NotebookTreeNode): NotebookTreeNode[];
export function getAllNotebooks(nodes: NotebookTreeNode[]): NotebookTreeNode[];
export function getFoldersWithNotebooks(nodes: NotebookTreeNode[]): NotebookTreeNode[];
export function findNodeByUuid(nodes: NotebookTreeNode[], uuid: string): NotebookTreeNode | null;
export function getCurrentFolderNodes(tree: NotebookTreeNode[], folderPath: string[]): NotebookTreeNode[];
/** Sidebar model for a folder path: crumbs, child folders with notebook counts, total in scope. */
export function folderFilter(tree: NotebookTreeNode[], folderPath: string[]): {
  crumbs: { uuid: string; name: string }[];
  folders: { uuid: string; name: string; count: number }[];
  total: number;
};
```

```tsx
// components/shell/AppShell.tsx
export function AppShell(props: {
  children: React.ReactNode;
  /** Present on the home page only; other pages show "All notebooks" as a link to /dashboard. */
  filter?: { tree: NotebookTreeNode[]; path: string[]; onChange: (path: string[]) => void };
  search?: { value: string; onChange: (q: string) => void };
}): JSX.Element;
```

Sidebar content, top to bottom (mockup `aside.nav`): `Wordmark`; search field (placeholder "Search your notes", or "Search in <folder>" when filtered; shown only when `search` is passed); "All notebooks" with the total; crumbs; child folders with counts; "Connections" (to `/integrations`); at the bottom the quota line ("18 of 30 pages transcribed this month" with a thin bar, from `useQuota`), the Mac app line (from `useAgentStatus`: "Mac app connected" / "Mac app not connected"), and the account button (`UserMenu`). "Todos" is not shown until Phase 5. "Beta feedback", "Support" and, for admins, "Admin" and "Analytics" move from the sidebar into `UserMenu` as menu links with the same targets as today.

Below `lg`: a top bar with a menu button, the wordmark and a search button; the sidebar slides in as a drawer over a scrim.

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/folders.test.ts  — tree: House{Renovation{Kitchen,Bathroom}, Garden}, Journal, Empty{}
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
});
```

```tsx
// __tests__/components/shell/AppShell.test.tsx  (mock useQuota, useAgentStatus, UserMenu, usePathname)
it('choosing a folder calls onChange with the longer path', ...);        // click "House" -> onChange(['house'])
it('a crumb calls onChange with the shorter path', ...);                 // path ['house','renovation'], click "House" -> ['house']
it('"All notebooks" clears the path', ...);                              // -> []
it('the menu button opens the drawer and Escape closes it', ...);        // aria-expanded true -> false
it('choosing a folder closes the drawer', ...);
it('marks Connections as the current page on /integrations', ...);       // aria-current="page"
it('says "Search in House" when filtered', ...);
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- folders AppShell`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `lib/folders.ts`** (move the six helpers, add `folderFilter`), then `SidebarNav` and `AppShell`.

- [ ] **Step 4: Adopt the shell** on every page listed under Files; each page drops its own `sidebarOpen` state, overlay and menu button. Delete `components/Sidebar.tsx`. On the home page the folder path keeps its current source of truth (`currentFolderPath` and the `?folder=` URL parameter).

- [ ] **Step 5: Run the checks**

Run: `npm test && npm run lint && npm run build`
Expected: green; `grep -r "components/Sidebar" app components` finds nothing.

- [ ] **Step 6: Look at it**

Run the dev server (launch config `dashboard`, port 3000), open `/dashboard`, `/integrations` and `/settings` at 1440 px and 375 px, compare the sidebar with the mockup, and check Review Focus 4 by hand.

- [ ] **Step 7: Commit**

```bash
git add -A lib components app __tests__
git commit -m "feat(dashboard): app shell with folder-filter sidebar and phone drawer"
```

---

### Task 3: Cards and List

**Files:**
- Create: `lib/library.ts`, `components/library/LibraryTabs.tsx`, `components/library/NotebookCards.tsx`, `components/library/NotebookList.tsx`
- Modify: `app/dashboard/page.tsx` (remove `groupNotebooksByDate`, the grid and list markup and the view toggle; compose the new parts)
- Test: `__tests__/lib/library.test.ts`, `__tests__/components/library/NotebookCards.test.tsx` (create)

**Interfaces:**
- Consumes: `NotebookTreeNode` (`visible_name`, `preview`, `sync_progress`, `last_synced_at`, `full_path`); `AppShell` (Task 2).
- Produces:

```ts
// lib/library.ts
export const GROUP_CAP = 12;
export type DateGroup = { label: 'Today' | 'Last week' | 'Last month' | 'Last year' | 'Older'; notebooks: NotebookTreeNode[] };
/** Same buckets and order as today's groupNotebooksByDate; empty groups are dropped. */
export function groupByDate(notebooks: NotebookTreeNode[], now?: Date): DateGroup[];
/** Markdown excerpt as one line of plain text. */
export function plainExcerpt(markdown: string | null): string;
/** What a notebook's status line says, or null when everything is transcribed. */
export function notebookState(p: SyncProgress | null): { text: string; tone: 'wait' | 'soft' } | null;
```

`notebookState` copy, from the two counts the tree has: `not_synced_pages` (registered, content not uploaded yet) → "N pages not synced yet" (tone `wait`); `pending_quota_pages` → "N pages wait for <next month>'s allowance" (tone `soft`); both → the first, then the second after a comma. The tree has no count of pages being transcribed right now, so the card cannot say that in this phase.

`LibraryTabs`: tabs "Cards" and "List" (`role="tablist"`). Today's `viewMode` is plain component state and is lost on reload; the tab now lives in the URL as `?view=cards|list` (default `cards`) next to `?folder=`. Phase 3 adds "Stream" in front and makes it the default. `NotebookCards` / `NotebookList` take `{ groups: DateGroup[]; onOpen: (id: number) => void }` and keep their own "show all" state per group.

Card (mockup `.card`): notebook name (`font-display`, one line, ellipsis), excerpt (three lines, soft), state line when `notebookState` is not null, last-synced date bottom left. Hairline border, radius 10 px, no shadow, no coloured edge. Grid `repeat(auto-fill, minmax(212px, 1fr))`, full main width. List row (mockup `.row`): name, excerpt on one line, state, pages, date; hairline between rows; on phones name and date only.

The main area above the tabs keeps a headline in the mockup's `.lead.small` style: "N notebooks." or "N notebooks in <folder>."

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/library.test.ts
it('strips Markdown from an excerpt', () => {
  expect(plainExcerpt('**Date: 16-11-2026**\n---\n## Worktop samples\n- [ ] Call *Marta*'))
    .toBe('Worktop samples Call Marta');
});
it('returns an empty string for no excerpt', () => { expect(plainExcerpt(null)).toBe(''); });
it('groups by last sync and drops empty groups', () => {
  // now = 2026-11-16; notebooks synced 2026-11-16, 2026-11-12, 2025-12-01
  expect(groupByDate(nbs, now).map((g) => [g.label, g.notebooks.length]))
    .toEqual([['Today', 1], ['Last week', 1], ['Last year', 1]]);
});
it('says what is still to do', () => {
  expect(notebookState({ total_pages: 9, synced_pages: 6, not_synced_pages: 3, pending_quota_pages: 0 }))
    .toEqual({ text: '3 pages not synced yet', tone: 'wait' });
  expect(notebookState({ total_pages: 9, synced_pages: 9, not_synced_pages: 0, pending_quota_pages: 0 })).toBeNull();
});
```

`plainExcerpt` drops a leading `**Date: …**` line and `---` rules, and removes heading marks, emphasis marks, list bullets and checkbox marks.

```tsx
// __tests__/components/library/NotebookCards.test.tsx
it('shows 12 of a 40-notebook group and a control for the rest', () => {
  render(<NotebookCards groups={[{ label: 'Last year', notebooks: forty }]} onOpen={onOpen} />);
  expect(screen.getAllByRole('article')).toHaveLength(12);
  fireEvent.click(screen.getByRole('button', { name: 'Show all 40 in last year' }));
  expect(screen.getAllByRole('article')).toHaveLength(40);
});
it('shows the group name with its count', ...);     // heading "Last year" + "40"
it('opens a notebook on click and on Enter', ...);
it('says what to do when there are no notebooks', () => {
  render(<NotebookCards groups={[]} onOpen={onOpen} />);
  expect(screen.getByText(/Nothing here yet/)).toBeInTheDocument();
});
```

Empty copy: "Nothing here yet. Notebooks appear once the Mac app has synced them." In a filtered folder: "No notebooks in <folder>."

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- library NotebookCards`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `lib/library.ts`, then the three components, then recompose `app/dashboard/page.tsx`.** The existing search (`SearchResults`), onboarding checklist, setup wizard, quota notices and terms dialog stay where they are in the page.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build`
Expected: green.

- [ ] **Step 5: Look at it**

`/dashboard` in Cards and List at 1440 px and 375 px, next to the mockup's Cards and List. Check Review Focus 1 to 3 (seed the local database with enough notebooks, or stub `getNotebooksTree` in the browser for the screenshot and say so).

- [ ] **Step 6: Commit**

```bash
git add -A lib components app __tests__
git commit -m "feat(dashboard): notebook cards and list in the new design"
```

---

### Task 4: Notebook page

**Files:**
- Create: `components/notebook/NotebookHeader.tsx`, `components/notebook/NotebookPageEntry.tsx`, `lib/pageState.ts`
- Modify: `app/notebooks/[id]/page.tsx` (remove the flip card and its header markup; compose the new parts; keep `useNotebookPages`, `goToPage`, export, in-notebook search and the delete dialog wiring)
- Test: `__tests__/lib/pageState.test.ts`, `__tests__/components/notebook/NotebookPageEntry.test.tsx` (create)

**Interfaces:**
- Consumes: `Page`, `OcrStatus`, `NotebookWithPages`, `getPagePdf`, `useObjectUrl`, `DeleteNotebookModal`, `AppShell`.
- Produces:

```ts
// lib/pageState.ts
export type PageState =
  | { kind: 'text' }
  | { kind: 'unsynced' | 'busy' | 'waits' | 'failed' | 'empty'; line: string };
export function pageState(page: Page, now?: Date): PageState;
```

Lines: `not_synced` → unsynced, "Not synced from your reMarkable yet" (there is no original to show); `pending` / `processing` / `pending_retry` → busy, "Being transcribed"; `pending_quota` → waits, "Waits for <next month>'s allowance. It will be transcribed on 1 <next month>."; `failed` → failed, "Couldn't be transcribed"; `completed` with no text → empty, "No handwriting found on this page"; `skipped` → empty with the same line (check in the backend what sets `skipped` before relying on that wording, and say in the PR what you found); `completed` with text → `text`.

`NotebookHeader` (mockup `.back`, `.head`, `.facts`): breadcrumb from `full_path` ("All notebooks / House / Renovation / Kitchen"; folders link to `/dashboard?folder=<uuid>`), the name as `h1` in `font-display`, buttons "Search in this notebook" and "Export" (the existing menu: Markdown, PDF), facts "Pages", "Last synced", "Created". "Delete this notebook" is a terracotta text link at the foot of the page and opens the existing dialog.

`NotebookPageEntry` (mockup `.page`): heading "Page N"; the transcript rendered with the existing `react-markdown` setup at reading size, max width 720 px; underneath "Copy as Markdown" and "Original page". "Original page" loads the PDF on first use and shows it inline under the transcript; the button then reads "Hide original page". For a non-text state the entry is the heading and the state line only, with "Original page" still offered except for `unsynced`. Busy and failed lines use `status-wait`; the others are soft.

- [ ] **Step 1: Write the failing tests**

```ts
// __tests__/lib/pageState.test.ts   (now = 2026-11-16)
it.each([
  ['not_synced', null, 'unsynced', 'Not synced from your reMarkable yet'],
  ['processing', null, 'busy', 'Being transcribed'],
  ['pending_retry', null, 'busy', 'Being transcribed'],
  ['pending_quota', null, 'waits', 'Waits for December’s allowance. It will be transcribed on 1 December.'],
  ['failed', null, 'failed', 'Couldn’t be transcribed'],
  ['completed', '', 'empty', 'No handwriting found on this page'],
])('%s', (ocr_status, ocr_text, kind, line) => {
  expect(pageState(page({ ocr_status, ocr_text }), now)).toEqual({ kind, line });
});
it('a transcribed page is text', () => {
  expect(pageState(page({ ocr_status: 'completed', ocr_text: 'Oak' }))).toEqual({ kind: 'text' });
});
```

```tsx
// __tests__/components/notebook/NotebookPageEntry.test.tsx
it('shows the transcript and no original until asked', ...);   // text visible; no <iframe>/<object>
it('"Original page" loads the PDF once and toggles it', ...);  // loadPdf called once across show/hide/show
it('copies the Markdown source', ...);                          // navigator.clipboard.writeText(page.ocr_text); button reads "Copied"
it('a failed page shows its line and no transcript', ...);
it('carries id="page-N" for ?page=N', ...);
```

- [ ] **Step 2: Run to verify they fail**

Run: `npm test -- pageState NotebookPageEntry`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** `lib/pageState.ts`, the two components, then recompose the page. `goToPage` keeps loading the window that holds page N and scrolls to `#page-N`. The page list keeps loading more through `useLoadMoreSentinel`.

- [ ] **Step 4: Run the checks**

Run: `npm test && npm run lint && npm run build && npm run test:e2e`
Expected: green (the Playwright specs cover sign-in and error handling and must not regress).

- [ ] **Step 5: Look at it**

A notebook at 1440 px and 375 px next to the mockup's Kitchen notebook: header, a transcribed page, "Original page" opened, each non-text state (Review Focus 5), `?page=N` scrolling, export menu, delete dialog opened and cancelled.

- [ ] **Step 6: Commit and open the draft PR into `redesign`**

```bash
git add -A lib components app __tests__
git commit -m "feat(dashboard): notebook page with the transcript first"
```

The PR description lists the screenshots taken in Tasks 2 to 4, what was checked by hand, and what was not.
