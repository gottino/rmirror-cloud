# rMirror for Mac: a native sync panel

Date: 2026-12-04 · Status: approved 2026-12-04
Mockups: [design canvas "rMirror for Mac: native sync panel"](https://claude.ai/artifact/3bjWSsGKgomWvSrAVSrc6K)
Audit this answers: [`docs/reviews/mac-app-hig-audit-2026-12.html`](../../reviews/mac-app-hig-audit-2026-12.html) (27 findings, Notion tasks `[1.1]`–`[5] Mac app: …` in "Building a Remarkable data pipeline")

## Why

The HIG audit's verdict: the Mac app is "a web page's idea of a Mac app". It has a custom header, link-styled commands, a hand-built outline, a near-empty menu bar, custom buttons and a palette that ignores the system. So it never feels at home next to Finder and Settings, and it has no moment anyone would remember.

The product owner wants it to feel as native as a Mac app can, in the spirit of Bear. Bear is native through and through, and keeps its personality in one or two places.

## What it is

rMirror for Mac stays what it is today: **a sync panel**. You pick which reMarkable notebooks rMirror keeps in sync, see that it's working, and get told when something needs you. Reading notebooks in the app is not part of this work (see "Later").

## Goals

- Every surface uses system chrome, system controls, system colours and system text styles. Light, dark, Increase Contrast, Reduce Motion, Reduce Transparency and Full Keyboard Access all work because the system does the work.
- The web app's design system, translated rather than copied:
  - **Terracotta `#C85A54`** becomes the app accent colour, the way Bear's red is. It colours selection, checkboxes, switches, the default button and folder icons. It needs its own Increase Contrast and dark variants.
  - **Sage and amber** survive only as status colours (synced; waiting for pages), always paired with words, with accessible light, dark and high-contrast variants.
  - **Cream paper, warm charcoal, Caveat-like warmth** appear in exactly one place: the first-run "first page" screen.
  - **Dropped:** the paper noise texture, white cards with shadows, custom radii and fixed type sizes.
- Every finding from the HIG audit's phases 1–4 is resolved by the rework itself, not by separate patches. Phase 5 ("verify") is how we check it.
- One memorable moment: the first synced page shown beside the text rMirror read from it.

## Non-goals

- Reading or browsing notebook text and pages in the app.
- A sidebar or a three-column layout.
- Liquid Glass, or any API that needs macOS 14 or later. **The minimum stays macOS 13** (decided).
- Changes to the Python core or the local API, apart from the page endpoints (see "Release and the page endpoint" 2).
- New features beyond what the current app already does, except notifications and ⌘Z undo of ticks. (Pause Syncing is out: the core has no way to pause, only `POST /sync/resume` for a queue it paused itself.)

## Anti-goals: it failed if…

- It still reads as a web page in a window: custom-drawn buttons, link-styled actions, ALL-CAPS section labels, cards.
- Terracotta or cream spreads beyond the accent and the one first-run moment.
- A colour carries meaning on its own.
- Anything that works today stops working. That covers the Folders and Recent views, Synced only, search, ticking a folder, the catch-up notice, "Removed on the web", the allowance-exhausted state, reMarkable-not-running, uploads paused, the core-problem screen, updates (Sparkle), login item and sign out.

## The screens

The canvas holds a mockup of each. Where the mockup and this text disagree, this text wins.

### Main window

- **Title bar and toolbar:** a standard window with a unified toolbar.
  - **Title:** "rMirror". **Subtitle:** the live status ("Synced 2 minutes ago", "Syncing 3 of 12 pages…", "Waiting for the reMarkable app", "Uploads are paused").
  - **Toolbar items, all with labels and tooltips:**
    - A segmented **Folders | Recent** view switch. This replaces today's view picker. Synced only stays a filter (View menu).
    - **Sync Now**.
    - **Open on the Web**.
    - A search field.
  - The toolbar can be customised in the standard way. Every toolbar item is also in the menu bar.
- **List:** a native outline (`List` with `OutlineGroup`/`DisclosureGroup`, or `NSOutlineView` if SwiftUI on macOS 13 can't do what the audit asks).
  - Each folder and notebook row has a system checkbox (`.toggleStyle(.checkbox)`). A folder's checkbox is mixed when some of its notebooks are ticked.
  - Folder icons are tinted with the accent. Notebook icons are secondary-coloured.
  - Rows use the system's alternating backgrounds and its selection highlight.
  - Each row shows its status at the trailing edge in words ("Synced · 84 pages", "Syncing 3 of 12…", "6 pages wait for next month"). An optional coloured dot goes before the words.
  - Folder rows summarise ("3 of 5 syncing").
  - VoiceOver announces checkboxes as checkboxes, with their state, and folders as expanded or collapsed.
  - Keyboard:
    - Arrow keys move through the list, and Space ticks the selected row.
    - ⌘F focuses search, and Esc clears it.
    - Right and Left arrows expand and collapse folders.
    - Return does nothing special.
- **Ticking takes effect at once, with a queued sync** (decided). There is no Save bar, no Cancel and no "Save and sync". Today's Save bar exists so you see "31 pages to upload" and the over-allowance warning before anything uploads; the new design keeps that information but not the extra step:
  - A tick or untick changes the selection in the app at once. About 0.5 s after the last change (so ticking several rows in a row counts as one change), the app starts a sync of the new selection with `POST /api/v2/sync/start` and `notebook_uuids`, which saves the selection and uploads the ticked notebooks' pages in one request, exactly as "Save and sync" does today. `PUT /api/v2/selection` alone is not enough: it records pages already in a newly ticked notebook as uploaded, so they would never sync.
  - A change that only unticks is saved with `PUT /api/v2/selection` and starts no sync, as today.
  - **While a sync is running** (`sync/start` answers `409 sync_already_running`), the change is kept and queued: the app starts one more sync of the latest selection as soon as the running one finishes, however many changes were made meanwhile. The subtitle says "Will sync your changes when the current sync finishes". Quitting the app with a change still unsent saves its unticks with `PUT /api/v2/selection`; its ticks are not saved that way (they would never upload, see above) but kept and sent through `sync/start` once the next launch is ready, so they are synced at the next launch. (Final review fix pass: the earlier text saved the whole selection with `PUT`.)
  - **A change that could not be sent** (sign-in expired, core not answering or not ready; starting a sync is local, so being offline is not one of them) stays on screen and is tried again every 30 s; until it goes through, the subtitle and the menu bar item say "Changes not saved" and the footer says why.
  - **⌘Z / Edit › Undo** reverses the last tick change (registered with the window's `UndoManager`, named "Undo Tick" / "Undo Untick"), and goes through the same path. Pages already uploaded stay in rMirror, as with any untick today.
  - The footer shows what the change means for a few seconds ("31 pages uploading · 12 will wait for January"), reusing today's `changeSummary` and `overAllowance` wording.
  - Unticking only stops syncing; pages already in rMirror stay. That's today's behaviour, so it needs no confirmation.
  - The one exception: ticking a folder whose notebooks would upload more pages than are left this month shows a sheet first, with "Tick Folder" and Cancel. This is the only place a large upload can happen with one click.
- **Notices.** At most one banner shows at a time, as a strip under the toolbar with an action button: catch-up "N notebooks already online", reMarkable not running, uploads paused, or allowance used up. The rest queue behind it ("1 of 2" with arrows). The reMarkable-not-running state also shows in the subtitle, and an **Open reMarkable** toolbar button appears while it lasts.
- **"Removed on the web"** stays a section at the end of the list. Its buttons become title-case system buttons: "Sync Again", "Keep Removed".
- **Footer status bar** (small, system-style): "8 notebooks syncing" on the left; on the right, "176 of 200 pages left this month · resets 1 January" with a small `ProgressView(value:)` labelled for VoiceOver. The account email moves to Settings › Account.
- **Size:** about 760×560 by default, minimum 560×420. At the minimum, at least five rows must be visible with one notice showing.

### Menu bar

- **The app's menu bar** has the standard menus with system titles:
  - **rMirror:** About, Check for Updates…, Settings… (⌘,), Hide, Quit.
  - **File:** Sync Now (⌘R), Open on the Web, Close (⌘W).
  - **Edit:** with Undo/Redo working for ticks, and Find (⌘F).
  - **View:** Folders (⌘1), Recent (⌘2), Show Synced Only, Expand All, Collapse All, Show/Hide Toolbar, Customize Toolbar….
  - **Window:** Minimize, Zoom, Bring All to Front.
  - **Help:** rMirror Help, which opens the support page.

  Every command the window offers is reachable here.
- **The menu bar extra:**
  - The icon is a vector template image (custom SF Symbol or PDF, about 16 pt). The attention state is a symbol variant, not drawn into a PNG.
  - The menu, top to bottom:
    - Status in plain words, and pages left this month.
    - Sync Now.
    - Open rMirror (⌘O).
    - Open on the Web.
    - Resume Syncing, only while uploads are paused (today's "Try again", `POST /api/v2/sync/resume`).
    - Settings… (⌘,).
    - Check for Updates….
    - Help.
    - Quit rMirror (⌘Q).

### Notifications (new)

`UserNotifications`, asked for after the first sync finishes, never at launch. There are only three kinds, and clicking one opens the right place:

1. "Sign in again to keep syncing": sign-in expired. Opens the sign-in step.
2. "No new pages for 3 days": rMirror records the last time it saw the reMarkable app running (`RemarkableAppWatcher`) and sends this when that is more than 3 days ago while notebooks are ticked. It does not fire just because nothing new was written. Opens reMarkable. *My call.*
3. "This month's pages are used up": with pages waiting. Opens the main window.

Each is sent once per occurrence, not repeated. A switch in Settings turns them off. The menu bar dot stays as a secondary hint.

### Settings

A standard settings window with toolbar panes, at the size of its content, built from `Form` with `.formStyle(.grouped)`:

- **General:** Open rMirror at Login; Notify Me About Problems. (No "Show in Menu Bar" switch: the app is `LSUIElement` and goes `.accessory` with no window open, so hiding the extra would leave no way back but relaunching. *My call.*)
- **Account:** the email, pages left this month and when they reset, Open Account on the Web, Sign Out…. No plan name: the local API carries only the quota numbers, and guessing a plan from the limit would mislabel beta users. *My call.*
- **Sync:**
  - The reMarkable desktop app folder: its path, with Choose Folder….
  - The page limit (`page_limit` in `GET/PUT /api/v2/settings`), as today.

  A "sync new notebooks automatically" switch is not offered: the core's only equivalent is `sync_all`, which today's app never sets.

The developer options (server switch, custom URL) appear only when ⌥ is held while opening Settings, or with `defaults write <bundle-id> showDeveloperOptions -bool YES`. The builder picks one.

### First run

- **The window:** one compact window, about 520 pt wide, sized to its content, with system controls throughout. Its steps are:
  1. Sign In… (opens the browser).
  2. Folder access, only when it's needed.
  3. Choose notebooks, using the same outline list and checkboxes as the main window.
  4. First sync, with determinate progress.

  A small "1 Sign In · 2 Folder Access · 3 Notebooks · 4 First Sync" marker shows where you are.
- **The other states:** "starting", "reMarkable missing" and "core problem" keep their current logic in the same compact window. The core-problem screen names the cause when it's known, and adds Show Log (reveals the log in Finder) and Contact Support….
- **The signature moment** (`FirstSyncResultView`):
  - When the first page has been read, the window shows that page's image beside the recognised text, on warm cream paper.
  - The recognised text is set as Markdown, with headings in a darker terracotta that passes contrast.
  - The heading reads "Your handwriting is now searchable", with the notebook and page underneath.
  - The buttons are Open rMirror (default) and See It on the Web.
  - This is the only place cream, charcoal and the paper feel are used.

### App icon

A new icon in the macOS style that replaces the flat "rM" letters: a rounded-rectangle tile with a page and handwriting, and light, dark and tinted variants. The mockup's tile is a stand-in. The icon itself is a separate design job.

## Words

- **Title case** for every button, menu item, toolbar label, tab and window title. Sentence case for body text and notices.
- **"Sync" is the one verb.** A checkbox means "Sync this notebook", a folder summary reads "3 of 5 syncing", and the catch-up action is "Sync Them". "Tick" and "select" disappear from the UI. Accessibility labels follow the same rule.
- **Ellipsis** on anything that opens another window, app or sheet: "Sign In…", "Choose Folder…", "Sign Out…", "Contact Support…".
- **System titles** for standard menu items, so "Minimize" and not "Minimise".
- **Where the words live:** all copy stays in `RMirrorKit/Copy` with its tests. The tests gain checks for title case on button and menu strings.

## Constraints

- macOS 13 and later. SwiftUI and AppKit as today. No new third-party dependencies.
- The Python core and the local API v2 stay as they are, apart from the page endpoints under "Release and the page endpoint" 2.
- The Swift package layout stays: `RMirrorApp` (UI) and `RMirrorKit` (model, API, copy). `Theme.swift` shrinks to the accent and status colours (asset catalog colours with Any, Dark and High Contrast appearances), plus the first-run paper styles.
- `--render-screens <dir>` keeps working and renders every new screen, in light and dark and with Increase Contrast. It is how the screens get reviewed.
- Work on a new branch cut from `origin/main` at or after 49392bf, which includes PR #116 (settings and upload records in `~/Library/Application Support/rMirror/`, logs in `~/Library/Logs/rMirror/`). The local `main` is behind. It does not touch the existing worktrees in `~/Code/`. The 2.0 dashboard PR #105 is already merged, so nothing else needs to line up.

## Left to the builder

- `List`/`OutlineGroup` versus `NSOutlineView`, and `NSToolbar` versus SwiftUI `.toolbar`. Choose whatever gives native behaviour on macOS 13, including VoiceOver checkbox roles, type-select and Full Keyboard Access.
- How the notices queue, and how to animate them (respecting Reduce Motion).
- How to split the work into PRs and in what order. A sensible order: menus and toolbar; then the list and checkboxes with instant apply and undo; then Settings; then notifications; then first run and the signature moment; then copy.
- The exact default and minimum window sizes, within the limits above.
- How developer options are revealed (⌥ or `defaults`).

## Release and the page endpoint (decided)

1. **This work goes into 2.0, before it ships.** The PRs are a gate on the 2.0 release. Plan accordingly:
   - Order the work so what 2.0 cannot ship without lands first (accessibility, menus and toolbar, the list with instant apply, Settings, copy), and the polish after.
   - Every PR still leaves `main` releasable (the app builds, `swift test` passes, every existing flow works), so a late slip in one PR never holds up the others.
   - The 2.0 hand-test (`agent/macos/docs/hand-test.md`) and the HIG audit's phase 5 checklist both pass before release.
2. **The core gets a page endpoint, designed as the first piece of a future reader** (see "Later"), not as a one-off for first run. The local API v2 has nothing that returns a synced page's image or its recognised text, and recognition runs later on the server (the sync worker, about 5 s a page with Gemini), so the text may not exist when the first sync ends.
   - Two general endpoints, named for notebooks and pages rather than for first run. For example:
     - `GET /api/v2/notebooks/<uuid>/pages`: the notebook's pages in order, each with its id, page number, `ocr_status` and `ocr_text` (null until ready).
     - `GET /api/v2/notebooks/<uuid>/pages/<page_id>/pdf`: that page's PDF, rendered natively in the app with PDFKit.
   - The core wraps the backend's existing `GET /notebooks/{id}/pages` and `GET /pages/{id}/pdf`. The builder confirms an agent token may call them, and that the token's denylist scope still forbids anything destructive.
   - `docs/local-api.md`, the Swift client, its models and `MockLocalAPI` follow, with tests on both sides (pytest for the core, `swift test` for the client).
   - First run uses them for the newest page with text of the first synced notebook (a blank last page, common on a reMarkable, is skipped). The screen waits with a short indeterminate state. If the text isn't ready within about 30 s, or the page is waiting for quota, it falls back to today's result screen without the moment.
   - This lands in its own PRs (core, then app), late in the order, but it is in scope for 2.0.
3. **The app icon** ships as a stand-in in this work. The final icon is a separate design job. *My call.*

## Later: a full reader app (not this work)

The page endpoints above are the first step towards this. One day rMirror for Mac may also become the place to browse and read your notebooks and their converted text: three columns in the Bear manner (folders, notebooks, then a page with its handwriting and recognised text), with search over the text. This design should not block that:

- Keep the main window's model separate from its layout, so a sidebar and a detail column can be added later.
- Keep the first-run "page beside its text" view a reusable component. It is the seed of the reader's page view.
- Keep the paper and Markdown reading styles in one place in `Theme`, ready to become the reader's content style.
