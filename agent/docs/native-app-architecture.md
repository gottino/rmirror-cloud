# rMirror for Mac 2.0: architecture record

Date: 2026-11-23. Companion to `local-api.md` (the contract between the two processes).

## Shape

```
rMirror.app  (Swift, universal)                      agent/macos/
├─ AppKit lifecycle: NSApplicationDelegate, NSStatusItem, NSWindow
├─ SwiftUI views hosted in those windows
├─ CoreSupervisor: starts, watches, restarts and stops the core
├─ LocalAPI client (loopback HTTP, per-launch token)
├─ Sparkle 2 (optional at build time)
└─ Contents/Resources/core/rmirror-core   (Python, PyInstaller onedir, per architecture)   agent/app/
      Flask on 127.0.0.1:5555 · sync loop · watcher · upload manifest · keychain token
```

## Decisions

| # | Decision | Why |
|---|---|---|
| 1 | Swift shell + Python core as a child process, not a rewrite | The pain is in the shell; the sync logic is sound and covered by tests. |
| 2 | Core lives in `Contents/Resources/core/`, started with `Process` as a plain child | Tested 2026-11-22: Full Disk Access granted to the app covers the child (direct launch, rebuild, login item, macOS 27.0.1 and 27.2.1). `Contents/Frameworks` fails signing because the payload has non-code files. |
| 3 | AppKit lifecycle hosting SwiftUI; no `MenuBarExtra`, no SwiftUI `Settings` scene | Those are the unreliable parts for menu-bar apps. |
| 4 | Dock icon while a window is open (`.regular`), menu-bar-only otherwise (`.accessory`) | UX review: "find the agent window" is high friction. |
| 5 | Swift package (`swift build`/`swift test`) plus a bundle script; no Xcode project in the repo | Reviewable diffs, runs in CI, no project file for agents to corrupt. Fallback: XcodeGen. |
| 6 | Swift 5 language mode, macOS 13 minimum | Avoids Swift 6 strict-concurrency churn; macOS 13 is needed for `SMAppService`. |
| 7 | A new `/api/v2` surface for the app; legacy routes untouched | Clean contract of codes and numbers; legacy menu-bar mode keeps working until it is removed. |
| 8 | Per-launch app token on `/api/v2` | Other local processes and web pages cannot drive the core. |
| 9 | Core exits when stdin closes | No orphan holding port 5555 if the app crashes or is force-killed. |
| 10 | Sign-in flow, keychain item, config format, manifest format and bundle id unchanged (file locations: see 15) | Hardened in the security audit; existing users keep their state. |
| 11 | All user-facing wording lives in Swift (`Copy`), core returns codes | Issue #47: no tokens, rate limits, callbacks or logs in front of users. |
| 12 | Sparkle is a build-time option; without a public key the app uses the `version.json` check | Key and feed are the owner's to create at release time. |
| 13 | Legacy menu-bar mode (`rumps`, Flask page) stays buildable and frozen in 2.0 | Removed in a follow-up after hand-testing. |
| 14 | First contact with a server asks it what it has (`GET /sync/stored-pages`) instead of recording every existing file as "already there"; upload records are bound to the account; `first_sync.completed` comes only from upload records | The blind baseline silently dropped everything changed while rMirror was not syncing (server switch, reinstall, long gap), was taken while signed out, ignored the account, and the saved-selection shortcut called another server "done". Pages the server has in the same version are recorded as uploaded; with an explicit selection the selection's other pages upload through the queue; without one (`sync_all`, a fresh install) nothing uploads before the first-sync screens. A 1.x host with a saved selection still counts as first-synced. Lives in the shared sync layer (`app/sync/catch_up.py`), so legacy mode gets it too. See `local-api.md`, "First contact with a server". |
| 15 | The core keeps its files in the macOS Library folders: settings and upload records in `~/Library/Application Support/rMirror/`, logs in `~/Library/Logs/rMirror/`; a one-time move from `~/.config/rmirror/` at start-up (`app/storage.py`) | Where macOS apps keep these (Finder, Time Machine exclusions, uninstallers and support requests look there), next to the app's own `core-failures.log`. The move never replaces a file, links the manifest's journal files before the database itself, and keeps using a file from the old place if it cannot be moved, so an interrupted or failed move loses nothing and the next start finishes it. Not with `--config` / `RMIRROR_CONFIG_PATH`, not off macOS. Legacy mode uses the same code and moves too. Downgrading to a build before this after the move is not supported (it would start with no settings and no upload records). |

## Swift package layout (`agent/macos/`)

```
Package.swift
Sources/RMirrorKit/        library, no UI, unit-tested
  API/                     LocalAPIClient, request/response models, errors
  Core/                    CoreSupervisor, CoreLocator, launch token
  Model/                   AppStore (ObservableObject), Stage (which screen), NotebookList (selection maths),
                           NotebookTree (folder tree, visible rows, keys), RecentList (date order, synced-only filter),
                           SelectionCommitter (instant ticking), NoticeQueue and StatusLine (what the window says),
                           MenuBarState, NotificationPlanner, FirstPageLoader, PageMarkdown,
                           RemarkableApp (is the reMarkable desktop app running: warning rule, open-at-start rule)
  Copy/                    every user-facing string, as functions of codes and counts
Sources/RMirrorApp/        executable
  App/                     main, AppDelegate, MainMenu, MainCommands, StatusItemController, Notifier,
                           WindowCoordinator, LoginItem, Updater, ScreenRenderer (--render-screens)
  Onboarding/              compact first-run window: sign-in, missing reMarkable app, permission, first sync,
                           progress, result with the first page (PageBesideText)
  Main/                    main window: NSToolbar, NSOutlineView notebook list, notice strip, status footer,
                           folder sheet
  Settings/                toolbar-pane settings window (General, Account, Sync, Developer)
  Theme/                   colours, type, shared controls
Tests/RMirrorKitTests/
Resources/                 Info.plist template (no entitlements needed; icon generated at build time)
scripts/                   build_app.sh (build, assemble, sign, notarize), smoke_core.sh (see macos/README.md)
```

## Onboarding stage logic (single source of truth, in `RMirrorKit/Model`)

Derived from the supervisor status and `GET /api/v2/state` in `Stage.derive`, first match wins:

1. core failed → `coreProblem(failure)` (port in use, cannot launch, never ready, crash loop)
2. core not running, or no state yet → `starting`
3. `auth.sign_in_required` → `signIn(.expired)`
4. `auth.state == checking` → `starting` ("Checking your sign-in…"); `offline` carries on as signed in
5. not signed in → `signIn(.signedOut)`
6. `folder.state == missing` → `remarkableMissing`; `unreadable` → `permission`
6a. `catch_up.state == pending` → `starting` (the core is asking the server what it already has; applies while
    signed in or offline with a stored sign-in, folder `ok`)
7. guided first sync started in this session: running → `firstSyncProgress`, done → `firstSyncResult` (until dismissed)
8. `first_sync.completed == false` → `firstSync` (or `firstSyncProgress` if a sync is already running)
9. otherwise → `ready` (main window)

## Instant ticking (`SelectionCommitter`, `RMirrorKit/Model`)

There is no Save bar: a tick or untick shows at once and is sent to the core without further action.

- `MainBrowserModel.apply` shows the new selection, registers an undo and calls `committer.change(to:saved:)`.
  Undo and Redo (Edit menu, Cmd-Z in the list) call `apply` again, so they are sent like any tick. The undo names are
  "Sync Notebook" and "Stop Syncing". Undo or Redo of a folder tick that would now upload more pages than are left
  asks with the same sheet first. Undo restores the whole earlier selection (a snapshot), so it also reverts a
  selection change that reached the core from elsewhere in between; rare, and accepted.
- The committer belongs to `MainCommands` and lives as long as the app; `MainBrowserModel` is rebuilt each time the
  stage comes back to `.ready` (sign-in expired, sign-out and sign-in, a core restart). While the committer is not
  `.idle` a new model shows `committer.latest`, not the core's selection, so a queued or failed change survives the
  round trip and the next tick sends the whole selection.
- What is sent: a change that adds a notebook not in the saved selection goes through `POST /api/v2/sync/start` with
  `notebook_uuids` (save and sync in one call); a change that only removes notebooks goes through
  `PUT /api/v2/selection` (nothing uploads, pages already online stay). A folder tick that would upload more pages
  than `quota.remaining` first asks with a sheet ("Sync Folder" / "Cancel").
- Debounce: 0.5 s after the last change. Further changes while waiting restart the wait; one request is in flight at
  a time, and a change made during a request is sent after it with a fresh debounce.
- Queue on busy: if a sync is already running, `sync/start` answers 409 and the committer goes to `.queued`; the
  subtitle says the change will sync when the current sync finishes. When the sync ends, `AppStore.syncFinished`
  fires and `MainCommands` calls `committer.syncFinished()`, which sends one follow-up for the latest selection
  (however many ticks were made meanwhile). If `syncFinished` arrives while the request that met the busy answer is
  still in flight, a `syncFinishedWhileCommitting` flag makes the follow-up start as soon as that request answers.
  A sync the app never saw running (too short to poll) would never fire `syncFinished`, so while `.queued` the
  committer retries the commit every 10 s.
- A failed request leaves the selection as the user set it (`.failed`) and is tried again every 30 s
  (`failedRetryInterval`), or at once with the next change. While failed, the subtitle and the status item say
  "Changes not saved"; the footer shows the reason (`committer.unsavedProblem`) until a request succeeds, whatever
  else the user does meanwhile (Sync Now does not clear it). The retry only sends while the app is on the main
  stage (`canRetry`), so it never writes a problem onto the sign-in page. A change reverted to what the core has
  clears the failed state and the retry.
- A sync running at quit leaves the pages it has not reached recorded as present, so `flushForQuit` also stores
  `sync.owedAtQuit`; at the next `.ready`, after the unsynced-adds replay, one Sync Now runs (none if the replay
  started a sync or one is already running).
- Quit: `applicationShouldTerminate` returns `.terminateLater` while the committer is not idle and calls
  `MainCommands.flushForQuit()`. Unticks are saved with `PUT /api/v2/selection`. Ticks that add notebooks are never
  saved that way: the core's rescan has already recorded the pages of unticked notebooks as baseline, so a saved
  tick alone would never upload them, and a sync cannot outlive the app (an interrupted `sync/start` leaves the pages
  it did not reach baselined too). The adds are kept in UserDefaults (`selection.unsyncedAdds`); on the next launch,
  once the stage is `.ready` with the notebooks loaded, `AppStore.replayUnsyncedAdds` hands them to the committer,
  which sends them with the saved selection through `sync/start`. Until then those notebooks show unticked. The
  flush is bounded to 3 s, then the app quits anyway; once quitting, no retry or follow-up starts a request.

## Notices and status (`NoticeQueue`, `StatusLine`, `MenuBarState`)

One source for what the app says about itself, shared by the main window, its subtitle and the status item.

- `NoticeQueue` lists which notices apply, in priority order: sign-in problem, allowance used, uploads paused (only
  when trying again can help), reMarkable app not running, notebooks already online. The window shows only
  `current`, the first one, one at a time (a "1 of N" control steps through the rest). Dismissals are kept by
  `dismissalKey`, in memory for the app's life (`MainCommands.noticeDismissals`, so they survive the list being
  rebuilt and a core restart), and cleared on switching account or server (the core also remembers a dismissed
  "already online" notice across restarts).
- `StatusLine.subtitle` is the title-bar subtitle and the status item's first line; first match wins: a change the
  core does not have (queued: "Will sync your changes…", or failed: "Changes not saved"; the user's own change
  outranks a running sync, which does not carry it), running sync with its progress, uploads paused, reMarkable app not running, "Synced <time>", "Not synced yet".
  Outside the `ready` stage the status item shows the stage's own line.
- Attention rule (`MenuBarState.needsAttention`): the dot on the menu bar icon shows when the notice queue holds a
  sign-in problem, allowance used or paused uploads, or when the stage is `coreProblem`, `signIn` or `permission`
  (no window opens by itself for those, so the dot is the only signal). Never for the reMarkable app not running,
  notebooks already online or the first sync. "Resume Syncing" is offered in the status item while uploads are paused
  for sign-in or the allowance.

## Notifications (`NotificationPlanner`, `Notifier`)

Only three kinds, all problems that need the user: sign-in expired, no reMarkable app for more than 3 days while
notebooks are ticked, pages used up with pages waiting.

- `NotificationPlanner.evaluate` is pure and returns only the kinds whose condition just began. A condition that lasts
  is returned once and again only after it cleared (transition-only posting). The plan is not persisted, so an
  ongoing problem is announced once more after a restart.
- `canPost` is `NotifierPolicy.mayPost`: running inside an app bundle, the Settings switch (`notifyProblems`, default
  on) is on, and macOS has authorised notifications. While it is false the planner returns nothing and remembers
  nothing, so a problem that holds meanwhile is announced as soon as posting becomes possible.
- Permission is requested once (`notifications.permissionAsked`), the first time the stage is `ready`: after the first
  sync's result, or for someone who finished the first sync in an earlier version. Never at launch (the stage is
  `starting` then).
- Clicking a notification opens the sign-in step, the reMarkable app or the main window. There is no `willPresent`:
  while rMirror is frontmost no banner shows, because the window already shows the problem.

## Page endpoints and the first page

The first-run result screen shows the newest page with text of the first synced notebook as a PDF beside its text. The path,
end to end:

1. Backend (`backend/app/api/sync.py`): `GET /sync/notebooks/{notebook_uuid}/pages?offset&limit&order` (limit 1..100,
   `asc`/`desc`; 404 for an unknown or deleted notebook) and `GET /sync/pages/{page_id}/pdf`. They are read-only
   twins of the dashboard routes and accept agent tokens; the dashboard routes keep rejecting them. A leaked agent
   token can therefore read page text and PDFs.
2. Core (`agent/app/web/routes_v2.py`, `app/sync/cloud_sync.py`): `GET /api/v2/notebooks/<uuid>/pages` and
   `GET /api/v2/pages/<id>/pdf`, with the cloud's `items` renamed to `pages`, a 404 mapped to `not_found` and httpx
   timeouts to `cloud_timeout`. Nothing is cached and page text and bytes are never logged. Contract: `local-api.md`.
3. Swift client (`LocalAPIClient`): `notebookPages(uuid:offset:limit:order:)` and `pagePDF(id:)`.
4. `FirstPageLoader` picks the first selected notebook with synced pages, then looks at its newest 10 pages (`desc`)
   every 3 s and shows the newest one that is `completed` with non-blank text, then fetches its PDF. A trailing blank
   page (a `not_synced` stub, the page has no `.rm` file) or a page with no text is skipped. It keeps looking while
   none qualifies, inside one wall-clock budget of 30 s that includes the API calls themselves (each call is raced
   against what is left); a listing that fails is tried again at the next look. It never throws: a window whose only
   real pages are `pending_quota`, `failed` or `skipped`, the budget running out or cancellation give `.fallback`,
   the plain result screen. The
   screen waits for the sync to finish before it shows a result title or counts.
5. `PageBesideText` draws the PDF (PDFKit) and the text (`PageMarkdown`: headings, bullets, inline emphasis, one line
   at a time) side by side on paper. It knows nothing about first run and takes labels as parameters, so the future
   reader app can use it as its page view.

## Supervisor rules

- Launch with a fresh 32-byte token written as the first line on the core's stdin (never in the environment or
  arguments: other processes of the user can read those); keep the stdin pipe open.
- Release builds only ever start the bundled `Contents/Resources/core/rmirror-core`; the `RMIRROR_CORE_CMD` /
  `_ARGS` / `_CWD` override exists in debug builds only.
- The child's environment is an allowlist, not the app's environment: `HOME`, `PATH`, `TMPDIR`, `USER`, `LOGNAME`,
  `LANG`, `LC_ALL`, `LC_CTYPE`, `SHELL`, `__CF_USER_TEXT_ENCODING`, plus `PYTHONUNBUFFERED=1`
  (debug builds also pass `RMIRROR_CONFIG_PATH` and `PYTHON_KEYRING_BACKEND`).
- stderr is drained into a 4 KB in-memory tail. When the core exits unexpectedly or never becomes ready, the tail
  goes to `~/Library/Logs/rMirror/core-failures.log` (readable only by the user, bounded), never to the system
  log, because a traceback can contain personal details. It is withheld entirely if it contains the launch token.
- Ready only when the `RMIRROR_CORE_READY` line arrives on the child's stdout; time out at 90 s (the first launch
  of a freshly notarized core can be slow while macOS scans it). A reply on the port is never used as readiness, so the launch token cannot be sent to a different process listening there.
- Unexpected exit: restart with backoff 1, 2, 5, 15, 30 s; after 5 failures in 2 minutes stop and show `coreFailed`.
- Exit code 3 → `portInUse`, no restart loop.
- Quit: close stdin and `SIGTERM`, wait up to 3 s, then `SIGKILL`; never spin the run loop while waiting.
- Restart: stop the old child, launch the new one only once the old one has gone and only if no quit came in
  meanwhile (`SIGKILL` after 8 s).
- After the user grants Full Disk Access the child must be restarted; macOS normally also asks the user to quit
  and reopen the app. The permission screen offers "Reopen rMirror".

## Not decided here

- Sparkle feed layout for two architectures (one feed per architecture vs one feed with two enclosures).
- Removal of the legacy mode.
