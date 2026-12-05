# rMirror for Mac: native sync panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the rMirror for Mac 2.0 UI from system parts (AppKit window chrome, toolbar, outline, menus, settings, notifications), with terracotta as the only brand accent, instant ticking with a queued sync, and one "first page" moment backed by new page endpoints in the backend and the core.

**Architecture:** Logic that can be tested moves into `RMirrorKit` as small pure types (selection committer, notice queue, status line, notification planner, palette with contrast checks, page loader) with XCTest coverage. `RMirrorApp` swaps custom SwiftUI chrome for AppKit where SwiftUI on macOS 13 can't be native inside an `NSHostingController` window: `NSToolbar`, `NSOutlineView`, `NSTabViewController` settings, `NSMenu`. The backend gains two agent-readable routes under `/sync`; the core wraps them as `/api/v2/notebooks/<uuid>/pages` and `/api/v2/pages/<id>/pdf`.

**Tech Stack:** Swift 5.9 package (macOS 13), AppKit + SwiftUI, XCTest, PDFKit, UserNotifications; Python core (Flask, httpx, pytest); FastAPI backend (SQLAlchemy, pytest).

**Spec:** `docs/superpowers/specs/2026-12-04-mac-native-sync-panel-design.md` (mockups: design canvas "rMirror for Mac: native sync panel", https://claude.ai/artifact/3bjWSsGKgomWvSrAVSrc6K). Audit it answers: `docs/reviews/mac-app-hig-audit-2026-12.html`.

## Global Constraints

- macOS 13 minimum (`platforms: [.macOS(.v13)]`); no API that needs macOS 14+, no Liquid Glass, no new third-party dependencies.
- Package layout stays `RMirrorApp` (UI) / `RMirrorKit` (model, API, copy). All user-facing words live in `RMirrorKit/Copy` and appear in each copy file's `allStrings`.
- Brand: accent `#C85A54` (contrast-corrected light `#B24A44`, dark `#E58F88`) is the only brand colour outside first run; sage and amber only as status colours, always with words; cream `#FAF8F5`, charcoal `#2D2A2E` and paper styles only on the first-page screen.
- Title case for buttons, menu items, toolbar labels, tabs and window titles; sentence case for body and notices. "Sync" is the one verb; "tick" and "select" never appear in UI or accessibility strings. Ellipsis on anything that opens a window, app or sheet. System menu titles ("Minimize", "Zoom").
- Ticking: change at once; 0.5 s debounce; ticks that add notebooks go through `POST /api/v2/sync/start` with `notebook_uuids`; untick-only changes through `PUT /api/v2/selection`; a 409 queues one follow-up sync of the latest selection; quitting with a queued change saves it with `PUT /api/v2/selection`.
- A folder tick that would upload more pages than `quota.remaining` asks first with a sheet. Its buttons are "Sync Folder" and "Cancel" (the spec's "Tick Folder", renamed by the one-verb rule).
- Notifications: only three kinds (sign-in expired; no reMarkable for 3 days with notebooks ticked; pages used up with pages waiting), each once per occurrence, permission asked after the first sync, never at launch, off-switch in Settings.
- `--render-screens <dir>` renders every screen in light, dark and Increase Contrast.
- `main` stays releasable after every PR: `swift build`, `swift test`, `cd agent && poetry run pytest`, `cd backend && poetry run pytest -x -q --ignore=test_notion_properties.py`, `cd backend && poetry run ruff check .` all pass.
- This is a 2.0 release gate: the 2.0 hand-test (`agent/macos/docs/hand-test.md`) and the audit's phase 5 checklist pass before release.
- Work on branch `claude/mac-native-panel` in a new worktree cut from `origin/main` at or after 49392bf (PR #116: settings, upload records and logs in the macOS Library folders; local `main` is behind). Do not touch the worktrees in `~/Code/`.
- Backend deploy: merging to `main` deploys staging only. Production deploy is the owner's manual workflow; the shared Hetzner VPS also hosts friselle.net, so never deploy or touch the server from a task.

## Review Focus

1. **Ticking during a running sync, many fast ticks, then quitting.** Expected: no change is lost; exactly one follow-up sync with the latest selection; a change still queued at quit is saved. Tests: Task 3 `testBusyQueuesOneFollowUp`, `testRapidTicksDebounceToOneCommit`, `testFlushForQuitSavesQueuedChange`.
2. **Sign-in expires or the core restarts mid-commit.** Expected: the change stays shown as not saved, the problem banner appears, and the next commit after recovery sends the latest selection; nothing silently reverts. Test: Task 3 `testFailedCommitKeepsDraftAndRetriesOnNextChange`.
3. **Large libraries** (1,000+ notebooks, folders 6 deep, search narrowing to a few rows inside collapsed folders). Expected: mixed folder state correct for the filtered rows only, search expands ancestors, no visible lag. Tests: Task 6 `testMixedStateCountsOnlyVisibleRows` in `NotebookTreeTests`, plus the hand check in Task 17.
4. **Increase Contrast and dark mode.** Expected: every palette colour used for text reaches 4.5:1 and every control border 3:1 against its surface, in all four appearances. Test: Task 1 `testEveryTextPairPassesInAllAppearances`, `testControlBordersReachThreeToOne`.
5. **Flapping states and notifications** (reMarkable watcher toggling, quota hovering at 0, sign-in expiring twice). Expected: each notification at most once per occurrence; never posted outside a `.app` bundle. Tests: Task 10 `testFlappingQuotaPostsOnce`, `testSignInExpiredAgainAfterRecoveryPostsAgain`, `testNoBundleNoNotifications`.

---

## Phase A: foundations (2.0 must-have)

### Task 0: Workspace

- [ ] **Step 1:** `git fetch origin && git worktree add ../rmirror-native-panel -b claude/mac-native-panel origin/main` (from the main checkout). Work only there.
- [ ] **Step 2:** Copy the spec and this plan into the worktree (`docs/superpowers/specs/2026-12-04-mac-native-sync-panel-design.md`, `docs/superpowers/plans/2026-12-04-mac-native-sync-panel.md`).
- [ ] **Step 3:** Baseline: `cd agent/macos && swift build && swift test` → all pass; `.build/debug/RMirrorApp --render-screens /tmp/rm-before` writes PNGs (keep them for before/after comparison).
- [ ] **Step 4:** Commit: `git add docs/superpowers && git commit -m "docs: native sync panel design and plan"`.

### Task 1: Palette with contrast checks, appearance-aware colours, system text styles

**Files:**
- Create: `agent/macos/Sources/RMirrorKit/Model/Palette.swift`
- Create: `agent/macos/Tests/RMirrorKitTests/Model/PaletteTests.swift`
- Modify: `agent/macos/Sources/RMirrorApp/Theme/Theme.swift` (whole file)

**Interfaces:**
- Produces: `public struct PaletteColor { public let light, dark, lightHighContrast, darkHighContrast: UInt32 }`; `public enum Palette { static let accent, accentText, success, warning, paper, paperText, paperSecondary, paperHeading: PaletteColor; static let textPairs: [(name: String, fg: PaletteColor, bg: PaletteColor)]; static let controlPairs: [...] }`; `public enum Contrast { static func ratio(_ a: UInt32, _ b: UInt32) -> Double }`.
- Produces (RMirrorApp): `Theme.accent`, `Theme.success`, `Theme.warning`, `Theme.Paper.{background,text,secondary,heading}` as `Color`; `Color(_ p: PaletteColor)` resolving with `appearance.bestMatch(from: [.aqua, .darkAqua, .accessibilityHighContrastAqua, .accessibilityHighContrastDarkAqua])`; `Theme.Font` removed in favour of `.font(.body)`, `.headline`, `.title2`, `.callout`, `.caption`; `Theme.Font.reading` = `.system(size: 15)` for the paper text only.

- [ ] **Step 1: Write the failing tests** in `PaletteTests`:
  - `testContrastRatioKnownValues`: `Contrast.ratio(0x000000, 0xFFFFFF)` ≈ 21.0 (±0.01); `Contrast.ratio(0xB24A44, 0xFFFFFF)` ≥ 4.5.
  - `testEveryTextPairPassesInAllAppearances`: for each `Palette.textPairs` entry and each of the four appearances, ratio ≥ 4.5.
  - `testControlBordersReachThreeToOne`: each `Palette.controlPairs` entry ≥ 3.0 in all four appearances (accent on window white `0xFFFFFF` / dark window `0x1E1E1E`; sage and amber status dots on the same).
- [ ] **Step 2:** `swift test --filter PaletteTests` → FAIL (types missing).
- [ ] **Step 3:** Implement `Palette.swift`. Start from: accent light `0xB24A44` dark `0xE58F88`, high-contrast light `0x8E3631` dark `0xF2B0AA`; success `0x3F6F52`/`0x9BC7A8`; warning `0x7A5A0C`/`0xE8C46B`; paper `0xFAF8F5`, paper text `0x2D2A2E`, paper secondary `0x6B6661`, paper heading `0xA4463F`. Adjust any value the tests reject; tests are the authority.
- [ ] **Step 4:** `swift test --filter PaletteTests` → PASS.
- [ ] **Step 5:** Rewrite `Theme.swift` to the produced interface. Keep `PrimaryButtonStyle`/`SecondaryButtonStyle`/`LinkButtonStyle` compiling for now (Task 16 deletes them). In `RMirrorMain`/`AppDelegate`, apply `.tint(Theme.accent)` at every hosting root so system checkboxes, switches, prominent buttons and selection use the accent.
- [ ] **Step 6:** `swift build` → OK. `--render-screens /tmp/rm-t1` → PNGs written.
- [ ] **Step 7:** Commit `feat(mac): palette with Increase Contrast and contrast tests`.

### Task 2: Copy pass: title case, one verb, ellipses, system menu titles

**Files:**
- Modify: `agent/macos/Sources/RMirrorKit/Copy/{AppCopy,MainCopy,OnboardingCopy,SettingsCopy,SharedCopy}.swift`
- Modify: `agent/macos/Tests/RMirrorKitTests/Copy/*Tests.swift`
- Create: `agent/macos/Tests/RMirrorKitTests/Copy/TitleCaseTests.swift`

**Interfaces:**
- Produces: each copy enum gains `public static var controlStrings: [String]` (buttons, menu items, toolbar labels, tabs, window titles) used by the title-case test; new strings named below exist with these exact values.
- New/changed strings (exact): `MainCopy.openOnWeb = "Open on the Web"`, `syncNow = "Sync Now"`, `viewFolders = "Folders"`, `viewRecent = "Recent"`, `showSyncedOnly = "Show Synced Only"`, `expandAll = "Expand All"`, `collapseAll = "Collapse All"`, `syncAllShown = "Sync All Shown"`, `syncNoneShown = "Sync None Shown"`, `syncThem(count:)` → `"Sync It"`/`"Sync Them"`, `notNow = "Not Now"`, `tryAgain = "Try Again"`, `syncAgain = "Sync Again"`, `keepRemoved = "Keep Removed"`, `openRemarkable = "Open reMarkable"`, `folderSummary(syncing:total:)` → `"3 of 5 syncing"` / `"All 4 syncing"` / `"None syncing"`, `rowAccessibilityLabel` uses "syncing"/"not syncing", `listIntro` removed, `queuedChange = "Will sync your changes when the current sync finishes"`, `folderSheetTitle(name:pages:remaining:)`, `syncFolder = "Sync Folder"`, `cancel = "Cancel"`, `undoTick = "Undo Sync Notebook"`, `undoUntick = "Undo Stop Syncing"`. `AppCopy.minimize = "Minimize"`, `zoom = "Zoom"`, `checkForUpdates = "Check for Updates…"`, `settingsMenu = "Settings…"`, `help = "rMirror Help"`. `OnboardingCopy.signIn = "Sign In…"`, `showLog = "Show Log"`, `contactSupport = "Contact Support…"`, step markers `["Sign In", "Folder Access", "Notebooks", "First Sync"]`. `SettingsCopy.chooseFolder = "Choose Folder…"`, `signOut = "Sign Out…"`, tabs `"General"`, `"Account"`, `"Sync"`. Remove every `MainCopy` save-bar string (`saveAndSync`, `save`, `saving`, `removalNote`, `waitForSync`) except `changeSummary` and `overAllowance`.

- [ ] **Step 1: Write the failing tests:** `TitleCaseTests.testControlStringsAreTitleCase` (each word of each `controlStrings` entry is capitalised except the minor words `a an and as at but by for in nor of on or the to via` when not first, and except brand words `reMarkable`, `rMirror`); `testNoTickOrSelectInUI` (no `allStrings` entry contains `\btick`, `\bselect` case-insensitively); `testOpenersEndWithEllipsis` (`signIn`, `chooseFolder`, `signOut`, `contactSupport`, `settingsMenu`, `checkForUpdates` end with "…"); update existing copy tests to the new values.
- [ ] **Step 2:** `swift test --filter Copy` → FAIL.
- [ ] **Step 3:** Change the copy; fix compile errors in `RMirrorApp` by pointing views at renamed strings (no layout changes yet).
- [ ] **Step 4:** `swift test` → PASS; `swift build` → OK.
- [ ] **Step 5:** Commit `feat(mac): title-case copy, one verb for syncing`.

### Task 3: Selection committer (instant ticking with queued sync and undo)

**Files:**
- Create: `agent/macos/Sources/RMirrorKit/Model/SelectionCommitter.swift`
- Create: `agent/macos/Tests/RMirrorKitTests/Model/SelectionCommitterTests.swift`
- Modify: `agent/macos/Sources/RMirrorKit/Model/AppStore.swift` (add `commit(_:)`, `syncFinishedTransitions` publisher)

**Interfaces:**
- Produces:
  - `public enum CommitKind: Equatable { case sync([String]), save([String]) }`
  - `public enum CommitOutcome: Equatable { case done, busy, failed(ActionProblem) }`
  - `@MainActor public final class SelectionCommitter: ObservableObject` with `init(debounce: Duration = .milliseconds(500), sleep: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) }, commit: @escaping (CommitKind) async -> CommitOutcome)`; `@Published public private(set) var phase: Phase` where `enum Phase: Equatable { case idle, waiting, committing, queued, failed(ActionProblem) }`; `public func change(to selection: [String], saved: Set<String>)`; `public func syncFinished()`; `public func flushForQuit() async`.
  - Rule: kind is `.sync(selection)` when `selection` contains any uuid not in `saved`, else `.save(selection)`.
  - `AppStore.commit(_ kind: CommitKind) async -> CommitOutcome` (wraps `startSync(notebookUUIDs:pageLimit:nil)` / `setSelection(syncAll:false, …)`; maps `.syncAlreadyRunning` to `.busy`; reloads notebooks on `.done`).
  - `AppStore.syncFinished: AnyPublisher<Void, Never>` firing when `state.sync.state` goes from `running` to `done` or `idle`.
- Consumes: `ActionProblem` (existing).

- [ ] **Step 1: Write the failing tests** (inject `sleep` that awaits a test-controlled continuation; `commit` records kinds and returns scripted outcomes):
  - `testRapidTicksDebounceToOneCommit`: three `change` calls before the sleep returns → one commit with the last selection.
  - `testAddingNotebookCommitsAsSync` / `testUntickOnlyCommitsAsSave`.
  - `testBusyQueuesOneFollowUp`: outcome `.busy` → `phase == .queued`; two more `change` calls while queued → no commit; `syncFinished()` → exactly one commit with the latest selection.
  - `testFailedCommitKeepsDraftAndRetriesOnNextChange`: outcome `.failed(.notSignedIn)` → `phase == .failed(.notSignedIn)`; next `change` → commits again.
  - `testFlushForQuitSavesQueuedChange`: queued → `flushForQuit()` commits `.save(latest)`; idle → `flushForQuit()` commits nothing.
- [ ] **Step 2:** `swift test --filter SelectionCommitterTests` → FAIL.
- [ ] **Step 3:** Implement `SelectionCommitter` and the two `AppStore` additions. The committer never runs two commits at once; a `change` during `committing` re-arms the debounce after the commit returns.
- [ ] **Step 4:** `swift test` → PASS.
- [ ] **Step 5:** Commit `feat(mac): commit notebook ticks at once with a queued sync`.

### Task 4: Notice queue and status line

**Files:**
- Create: `agent/macos/Sources/RMirrorKit/Model/NoticeQueue.swift`, `agent/macos/Sources/RMirrorKit/Model/StatusLine.swift`
- Create: `agent/macos/Tests/RMirrorKitTests/Model/NoticeQueueTests.swift`, `StatusLineTests.swift`

**Interfaces:**
- Produces: `public enum MainNoticeKind: Equatable, CaseIterable { case signInProblem, allowanceUsed, uploadsPaused, remarkableNotRunning, alreadyOnline(count: Int) }` (order = priority); `public struct NoticeQueue { public init(state: AppState?, remarkableRunning: Bool, selectionNoticeCount: Int, dismissed: Set<String>); public var items: [MainNoticeKind] }`; `public enum StatusLine { public static func subtitle(state: AppState?, remarkableRunning: Bool, committerPhase: SelectionCommitter.Phase, now: Date) -> String }` returning, in this precedence: `queuedChange` copy when phase is `.queued`; "Syncing 3 of 12 pages…" while `sync.state == running`; "Uploads are paused" when `queue.paused_reason` is `sign_in` or `quota`; "Waiting for the reMarkable app" when not running; "Synced 2 minutes ago" from `last_upload_at` (`RelativeDateTimeFormatter`, `.full`); "Not synced yet" when null.
- [ ] **Step 1: Write the failing tests:** one test per `subtitle` precedence branch with fixtures from `Fixtures`; `testQueueOrdersByPriority`; `testDismissedNoticeLeavesQueue`; `testAlreadyOnlineHiddenAtZero`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement (copy in `MainCopy`). **Step 4:** run → PASS.
- [ ] **Step 5:** Commit `feat(mac): one notice at a time and a status subtitle`.

## Phase B: the main window (2.0 must-have)

### Task 5: Full menu bar and window sizing per stage

**Files:**
- Modify: `agent/macos/Sources/RMirrorApp/App/MainMenu.swift` (rewrite), `WindowCoordinator.swift`, `AppDelegate.swift`
- Create: `agent/macos/Sources/RMirrorApp/App/MainCommands.swift`

**Interfaces:**
- Produces: `@MainActor final class MainCommands: NSObject, NSMenuItemValidation` with `@objc` actions `syncNow(_:)`, `openOnWeb(_:)`, `showFolders(_:)`, `showRecent(_:)`, `toggleSyncedOnly(_:)`, `expandAll(_:)`, `collapseAll(_:)`, `focusSearch(_:)`, `openHelp(_:)`, and `weak var browser: MainBrowserModel?`; it validates items (e.g. Sync Now disabled while `sync.state == running`, checkmarks on Folders/Recent/Show Synced Only).
- Menus exactly as spec "Menu bar" (rMirror, File, Edit, View, Window, Help), with key equivalents ⌘R, ⌘1, ⌘2, ⌘F, ⌘, , ⌘W, ⌘M; Undo/Redo use the responder chain's `undo:`/`redo:`. `NSApp.windowsMenu` and `NSApp.helpMenu` set so the system adds its items.
- `WindowCoordinator.fit(to stage: Stage)`: `.ready` → content min 560×420, default 760×560 (autosaved frame wins); every other stage → fixed width 520, height from `fittingSize`, not resizable.
- [ ] **Step 1:** Implement. **Step 2:** `swift build` → OK.
- [ ] **Step 3: Verify by hand:** run the debug app against the core from source (README); every menu item enabled/disabled sensibly; Help opens the support page; ⌘1/⌘2 switch views; window snaps to 520 wide on sign-in and grows on ready.
- [ ] **Step 4:** Commit `feat(mac): standard menu bar and per-stage window size`.

### Task 6: Native outline for notebooks

**Files:**
- Create: `agent/macos/Sources/RMirrorApp/Main/NotebookOutlineView.swift` (`NSViewRepresentable` around `NSOutlineView`)
- Modify: `agent/macos/Sources/RMirrorKit/Model/NotebookTree.swift` (mixed state for visible rows), `agent/macos/Tests/RMirrorKitTests/Model/NotebookTreeTests.swift`
- Delete: `Main/MainTreeList.swift`, `MainNotebookRow.swift`, `MainFolderRow.swift`, `MainListKeyCatcher.swift` (after the new view is wired)

**Interfaces:**
- Consumes: `MainBrowserModel` rows/tree (existing), `SelectionCommitter.change(to:saved:)` (Task 3).
- Produces: `struct NotebookOutlineView: NSViewRepresentable { let tree: [TreeItem]; let checkState: (TreeItem) -> NSControl.StateValue; let status: (TreeItem) -> (text: String, kind: StatusKind?); let onToggle: (TreeItem) -> Void; @Binding var expanded: Set<String> }`; `enum StatusKind { case synced, waiting }`. Rows: `NSTableCellView` with `NSButton(checkboxWithTitle:)` (`allowsMixedState = true` for folders), an `NSImageView` (SF Symbol `folder` tinted accent / `book.closed` secondary), the name, and a trailing secondary label (`NSFont.preferredFont(forTextStyle: .callout)`), with the dot drawn only before the words. Style `.inset`, `usesAlternatingRowBackgroundColors = true`, `floatsGroupRows = false`. Space toggles the selected row's checkbox (`keyDown` override in an `NSOutlineView` subclass); Return does nothing; arrows and type-select are the system's.
- `NotebookTree.checkState(for folder:, selected:, visible:) -> TriState` counting only visible descendants.
- The Recent view feeds the same outline a flat list (no folders), as today's Recent rows do.
- [ ] **Step 1: Write the failing tests** `testMixedStateCountsOnlyVisibleRows` (folder with 3 notebooks, 1 ticked, search shows 2 of them of which 1 ticked → `.mixed`; shows only the ticked one → `.on`) and `testSearchMatchInDeepFolderExpandsAncestors` (a match 6 folders deep → all 6 ancestors in the expanded set).
- [ ] **Step 2:** run → FAIL. **Step 3:** implement the tree change → PASS.
- [ ] **Step 4:** Implement `NotebookOutlineView`; set accessibility on the checkbox: `setAccessibilityLabel(MainCopy.rowAccessibilityLabel…)`; folder rows expose expanded state through the outline (system).
- [ ] **Step 5:** `swift build` → OK; render screens; Accessibility Inspector on a running build shows `AXCheckBox` with value 0/1/2 on rows.
- [ ] **Step 6:** Commit `feat(mac): native outline with system checkboxes`.

### Task 7: Main window: toolbar, notices strip, footer, no Save bar

**Files:**
- Create: `agent/macos/Sources/RMirrorApp/Main/MainToolbar.swift` (`NSToolbarDelegate`), `Main/NoticeStrip.swift`, `Main/StatusFooter.swift`, `Main/FolderSyncSheet.swift`
- Modify: `Main/MainView.swift`, `Main/MainBrowserModel.swift`, `Main/MainDeletedSection.swift`, `App/WindowCoordinator.swift`
- Delete: `Main/MainHeader.swift`, `Main/MainFooter.swift`, `Main/MainNotice.swift`, `Main/MainStatus.swift` (whatever their logic became in Tasks 3–4)

**Interfaces:**
- Consumes: `MainCommands` (Task 5), `NotebookOutlineView` (Task 6), `SelectionCommitter` (Task 3), `NoticeQueue`, `StatusLine` (Task 4).
- Produces: toolbar identifiers `viewSwitch` (`NSToolbarItemGroup` segmented, Folders | Recent), `syncNow`, `openOnWeb`, `openRemarkable` (only while reMarkable isn't running), `search` (`NSSearchToolbarItem`, ⌘F target), flexible space; `toolbar.allowsUserCustomization = true`, `displayMode = .iconOnly` default with labels in "Icon and Text"; `window.titleVisibility = .visible`, `window.subtitle = StatusLine.subtitle(…)` updated on store change; `toolbarStyle = .unified`.
- `MainBrowserModel`: `draft`/`saved`/`cancel`/`markSaved` replaced by `selection: Set<String>` plus `toggle(_ item: TreeItem)` that updates `selection`, registers undo on the window's `UndoManager` (`setActionName(MainCopy.undoTick / undoUntick)`), and calls `committer.change(to:saved:)`; a folder tick whose newly added pages exceed `quota.remaining` presents `FolderSyncSheet` first.
- `NoticeStrip(kind:index:count:onAction:onDismiss:onPrevious:onNext:)` with system `.bordered` buttons; `StatusFooter(notebooksSyncing:pagesLeft:limit:resetDay:changeMessage:)` using `ProgressView(value:total:)` (labelled) and the transient `changeSummary`/`overAllowance` line for 4 s.
- [ ] **Step 1:** Implement and wire. Footer change line appears after each committed `.sync`.
- [ ] **Step 2:** `swift build` → OK; `swift test` → PASS.
- [ ] **Step 3:** Update `ScreenRenderer` fixtures so it renders: ready, ready+queued, two notices (shows "1 of 2"), allowance used, removed-on-web, folder sheet, empty search; light/dark/high contrast.
- [ ] **Step 4: Verify by hand** against a core from source: tick a notebook → upload starts within ~1 s; tick during a running sync → subtitle shows the queued line, one more sync follows; ⌘Z reverts the last tick; quit with a queued change and relaunch → selection kept.
- [ ] **Step 5:** Commit `feat(mac): toolbar, notices and status footer; ticking applies at once`.

## Phase C: around the window (2.0 must-have)

### Task 8: Settings as toolbar panes with grouped forms

**Files:**
- Modify: `agent/macos/Sources/RMirrorApp/Settings/SettingsView.swift` (split), `App/WindowCoordinator.swift`
- Create: `Settings/SettingsWindowController.swift`, `Settings/GeneralPane.swift`, `Settings/AccountPane.swift`, `Settings/SyncPane.swift`, `Settings/DeveloperPane.swift`

**Interfaces:**
- Produces: `NSTabViewController` with `tabStyle = .toolbar`, three items (SF Symbols `gearshape`, `person.crop.circle`, `arrow.triangle.2.circlepath`), each an `NSHostingController` of a `Form { … }.formStyle(.grouped)` sized to fit; window title follows the selected pane.
  - General: Open rMirror at Login (`LoginItem`), Notify Me About Problems (`UserDefaults` key `notifyProblems`, default true).
  - Account: email, "176 of 200 pages left · resets 1 January", Open Account on the Web, Sign Out… (confirmation alert, as today).
  - Sync: reMarkable folder path (`NSPathControl`-style label) + Choose Folder…, page limit (as today).
  - Developer pane: added only when the Settings window is opened with ⌥ held (`NSEvent.modifierFlags.contains(.option)`), holding today's environment controls.
- [ ] **Step 1:** Implement; move today's settings logic unchanged into the panes. **Step 2:** `swift build`/`swift test` → OK. **Step 3:** Render Settings panes; by hand, ⌥-open shows Developer. **Step 4:** Commit `feat(mac): settings as toolbar panes with grouped forms`.

### Task 9: Menu bar extra: vector template icon and standard menu

**Files:**
- Modify: `agent/macos/Sources/RMirrorApp/App/StatusItemController.swift`

**Interfaces:**
- `static func icon(attention: Bool) -> NSImage` draws the rM mark as a template image in code (`NSImage(size: NSSize(width: 18, height: 16), flipped: false) { … }`, `isTemplate = true`); attention adds a 5 pt dot in the same template. The PNG fallback lookup goes.
- Menu, top to bottom: status line (disabled, `StatusLine.subtitle`), pages left (disabled), separator, Sync Now, Open rMirror (⌘O), Open on the Web, Resume Syncing (only while `queue.paused_reason` is `sign_in` or `quota`, calls `store.resumeSync()`), Open reMarkable (only while not running), separator, Settings… (⌘,), Check for Updates…, Help, separator, Quit rMirror (⌘Q).
- [ ] **Step 1:** Implement. **Step 2:** `swift build` → OK. **Step 3:** By hand: icon crisp at 1× and 2×, inverts in dark menu bar, dot appears on attention. **Step 4:** Commit `feat(mac): vector menu bar icon and standard menu`.

### Task 10: Problem notifications

**Files:**
- Create: `agent/macos/Sources/RMirrorKit/Model/NotificationPlanner.swift`, `agent/macos/Tests/RMirrorKitTests/Model/NotificationPlannerTests.swift`
- Create: `agent/macos/Sources/RMirrorApp/App/Notifier.swift`
- Modify: `AppStore.swift` (record `lastSeenRemarkableRunning` in `preferences`), `AppDelegate.swift`

**Interfaces:**
- Produces: `public enum ProblemNotification: String, Equatable { case signInExpired, noRemarkableForDays, pagesUsedUp }`; `public struct NotificationPlanner { public init(); public mutating func evaluate(state: AppState?, lastSeenRemarkableRunning: Date?, now: Date, hasTickedNotebooks: Bool) -> [ProblemNotification] }` returning each kind only on the transition into its condition (kept in `active: Set<ProblemNotification>`), and again only after the condition cleared. Conditions: `auth.sign_in_required`; `now - lastSeenRemarkableRunning > 3 days && hasTickedNotebooks`; `quota.remaining == 0 && queue.pending > 0`.
- `Notifier` (RMirrorApp): asks `UNUserNotificationCenter` for permission the first time `stage` becomes `.ready` after `firstSyncResult`; never when `Bundle.main.bundleURL.pathExtension != "app"`; posts with `MainCopy`/`AppCopy` notification strings; on click opens sign-in, the reMarkable app, or the main window; respects `notifyProblems`.
- [ ] **Step 1: Write the failing tests:** `testSignInExpiredPostsOnce`, `testSignInExpiredAgainAfterRecoveryPostsAgain`, `testFlappingQuotaPostsOnce` (remaining 0→0→0 with pending → one post; 0→5→0 → two posts), `testNoRemarkableNeedsTickedNotebooks`, `testNoRemarkableAfterThreeDays`; and in a small `NotifierPolicy` pure helper `testNoBundleNoNotifications`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** By hand in a built `.app` (`scripts/build_app.sh --unsigned`): permission asked after first sync; sign out on the web → one "Sign in again" notification.
- [ ] **Step 6:** Commit `feat(mac): notify about the three problems that need you`.

### Task 11: First-run window with system controls

**Files:**
- Modify: `agent/macos/Sources/RMirrorApp/Onboarding/*.swift` (all), `RootView.swift`
- Delete: `Onboarding/OnboardingScaffold.swift` custom chrome (replace with a small `OnboardingLayout` using system controls)

**Interfaces:**
- `OnboardingLayout(step: Int?, title: String, message: String, content: some View, actions: some View)`: app icon 64 pt, `.title2` title, `.body` message, step marker (`OnboardingCopy.steps`, current step in accent and semibold, others secondary), actions in a bottom bar with `.keyboardShortcut(.defaultAction)` on the primary `Button` (system `.borderedProminent`) and `.cancelAction` on Quit/Back.
- `OnboardingNotebookList` uses `NotebookOutlineView` (Task 6).
- `CoreProblemView`: names the cause from `CoreFailure` (`OnboardingCopy.coreProblemCause(_:)`), adds Show Log (`NSWorkspace.shared.activateFileViewerSelecting([logURL])` on `~/Library/Logs/rMirror/agent.log`, beside the app's `core-failures.log`; the folder PR #116 introduced) and Contact Support… (`mailto:support@rmirror.io?subject=rMirror%20for%20Mac%20<version>`).
- `RootView` animation honours `@Environment(\.accessibilityReduceMotion)`.
- [ ] **Step 1:** Implement. **Step 2:** `swift build`/`swift test` → OK. **Step 3:** Render every onboarding stage; window 520 wide. **Step 4:** Commit `feat(mac): compact first-run window from system controls`.

## Phase D: the page endpoints and the first-page moment (2.0, lands last)

### Task 12: Backend: agent-readable page routes

**Files:**
- Modify: `backend/app/api/sync.py` (two routes), `backend/app/api/notebooks.py` and `backend/app/api/pages.py` (extract shared helpers)
- Modify: `backend/tests/unit/test_agent_token_scope.py`; Create: `backend/tests/unit/test_sync_page_reads.py`

**Interfaces:**
- Produces:
  - `GET /sync/notebooks/{notebook_uuid}/pages?offset=0&limit=50&order=asc|desc` → `NotebookPagesResponse` (same schema as `GET /notebooks/{id}/pages`), auth `get_clerk_active_user` (agent tokens allowed), 404 when the user has no notebook with that uuid.
  - `GET /sync/pages/{page_id}/pdf` → the page PDF, same rules as `GET /pages/{id}/pdf` (404 removed/missing, 403 other user's), auth `get_clerk_active_user`.
  - Helpers `list_notebook_pages(db, notebook, offset, limit, order) -> NotebookPagesResponse` and `page_pdf_response(db, storage, page_id, user) -> Response` used by both the dashboard routes and the new ones.
- The dashboard routes keep `get_clerk_session_user`.
- [ ] **Step 1: Write the failing tests:** agent token can `GET /sync/notebooks/{uuid}/pages` (200, items carry `ocr_text`) and `GET /sync/pages/{id}/pdf` (200, `application/pdf`); agent token still gets 403 on `GET /notebooks/{id}/pages` and `GET /pages/{id}/pdf`; another user's uuid → 404; another user's page → 403; removed page → 404.
- [ ] **Step 2:** `cd backend && poetry run pytest tests/unit/test_sync_page_reads.py tests/unit/test_agent_token_scope.py -v` → FAIL.
- [ ] **Step 3:** Implement. **Step 4:** same command → PASS; full suite and `ruff check .` → PASS.
- [ ] **Step 5:** Commit `feat(backend): agent-readable page list and page PDF under /sync`. (Note in the PR: a leaked agent token can now read page text and PDFs, which matches the documented agent scope of upload/sync/read.)

### Task 13: Core: `/api/v2/notebooks/<uuid>/pages` and `/api/v2/pages/<id>/pdf`

**Files:**
- Modify: `agent/app/sync/cloud_sync.py`, `agent/app/web/routes_v2.py`, `agent/docs/local-api.md`
- Modify: `agent/tests/unit/test_api_v2.py`, `agent/tests/unit/test_cloud_sync.py`

**Interfaces:**
- Produces:
  - `CloudSync.get_notebook_pages(notebook_uuid: str, offset: int = 0, limit: int = 50, order: str = "asc") -> dict | None` (None on 404), `CloudSync.get_page_pdf(page_id: int) -> bytes | None` (None on 404); other HTTP errors raise for `_on_loop` to map to `cloud_error`/`cloud_timeout`.
  - `GET /api/v2/notebooks/<uuid>/pages?offset&limit&order` → `{"pages": [{"id": 12, "page_number": 1, "ocr_status": "completed", "ocr_text": "…"}], "total": 84, "has_more": true}`; `limit` 1–100 else `400 invalid_request`; `401 not_signed_in`; `404 not_found` when the server has no such notebook.
  - `GET /api/v2/pages/<int:page_id>/pdf` → `application/pdf` body; `404 not_found`; `401 not_signed_in`.
  - New error code `not_found` (404) documented in `local-api.md` with both endpoints.
- [ ] **Step 1: Write the failing tests** (mock `CloudSync` with `AsyncMock` as the existing v2 tests do): shape and pass-through of the page list; `limit=0` → 400; signed out → 401; cloud 404 → `not_found`; cloud timeout → `cloud_timeout`; PDF bytes and content type; app token required on both.
- [ ] **Step 2:** `cd agent && poetry run pytest tests/unit/test_api_v2.py -k pages -v` → FAIL.
- [ ] **Step 3:** Implement (both routes use `QUICK_TIMEOUT_SECONDS`). **Step 4:** → PASS; full `poetry run pytest` → PASS.
- [ ] **Step 5:** Commit `feat(core): local API v2 page list and page PDF`.

### Task 14: Swift client, models and first-page loader

**Files:**
- Modify: `agent/macos/Sources/RMirrorKit/API/{LocalAPIClient,LocalAPIModels,LocalAPIEnums,MockLocalAPI}.swift`, `Tests/RMirrorKitTests/API/LocalAPITests.swift`
- Create: `agent/macos/Sources/RMirrorKit/Model/FirstPageLoader.swift`, `Tests/RMirrorKitTests/Model/FirstPageLoaderTests.swift`

**Interfaces:**
- Produces: `public struct PageSummary: Codable, Equatable, Sendable { id: Int; pageNumber: Int; ocrStatus: String; ocrText: String? }`; `public struct NotebookPages: Codable, Equatable, Sendable { pages: [PageSummary]; total: Int; hasMore: Bool }`; `LocalAPI.notebookPages(uuid: String, offset: Int, limit: Int, order: PageOrder) async throws -> NotebookPages`; `LocalAPI.pagePDF(id: Int) async throws -> Data`; `enum PageOrder: String { case asc, desc }`; `LocalAPIErrorCode.notFound`; `MockLocalAPI.Call.notebookPages(…)`, `.pagePDF(id:)` with settable results.
- `public enum FirstPage: Equatable { case ready(notebookName: String, page: PageSummary, pageCount: Int, pdf: Data), fallback }`; `public struct FirstPageLoader { public init(api: LocalAPI, timeout: Duration = .seconds(30), poll: Duration = .seconds(3), sleep: …); public func load(notebook: NotebookEntry) async -> FirstPage }`: takes the newest page (`order: .desc, limit: 1`), polls until `ocrStatus == "completed"` with text, then fetches the PDF; returns `.fallback` on timeout, `pending_quota`, `failed`, `skipped`, any error, or `notFound`.
- [ ] **Step 1: Write the failing tests:** client decodes the page list and returns PDF data (`StubURLProtocol`); 404 maps to `.notFound`; loader returns `.ready` when text arrives on the second poll; `.fallback` after timeout; `.fallback` on `pending_quota`; `.fallback` on `notFound`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** Commit `feat(mac): page list and PDF client, first-page loader`.

### Task 15: The first-page screen

**Files:**
- Modify: `agent/macos/Sources/RMirrorApp/Onboarding/FirstSyncResultView.swift`, `App/ScreenRenderer.swift`
- Create: `agent/macos/Sources/RMirrorApp/Onboarding/PageBesideText.swift`

**Interfaces:**
- Consumes: `FirstPageLoader` (Task 14), `Theme.Paper` (Task 1).
- Produces: `struct PageBesideText: View { let pdf: Data; let text: String }`: left a `PDFView` (PDFKit, `autoScales`, no chrome, white page with a soft shadow), right the Markdown text (`AttributedString(markdown:options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))` per line; lines starting `#` rendered as headings in `Theme.Paper.heading`), on `Theme.Paper.background`. Reusable (it is the reader's future page view).
- `FirstSyncResultView`: while loading, today's result content plus a small `ProgressView`; on `.ready`, heading `OnboardingCopy.firstPageTitle = "Your handwriting is now searchable"`, subtitle "<notebook> · page <n> of <count>", `PageBesideText`, footer "N more notebooks are syncing in the background." with See It on the Web and Open rMirror (default); on `.fallback`, today's result screen. Window widens to 880 for this screen only.
- [ ] **Step 1:** Implement. **Step 2:** `swift build`/`swift test` → OK. **Step 3:** `ScreenRenderer` renders `.ready` with a bundled sample PDF fixture and text, and `.fallback`. **Step 4:** By hand end to end against staging (`staging.rmirror.io`, after Task 12 is on staging): fresh sign-in → first sync → the page appears with its text within ~30 s, or the fallback. **Step 5:** Commit `feat(mac): show the first page beside its text`.

## Phase E: finish

### Task 16: App icon stand-in and dead code

**Files:**
- Create: `agent/macos/scripts/make_icon.swift` (draws the stand-in tile: rounded rect, cream gradient, white page, terracotta handwriting strokes; writes 1024 px PNG)
- Modify: `agent/resources/icon.png` (regenerated), `Theme.swift` (delete `PrimaryButtonStyle`, `SecondaryButtonStyle`, `LinkButtonStyle`, `Theme.Space` if unused, `.rmScreen()`), any view still using them
- [ ] **Step 1:** `swift scripts/make_icon.swift ../resources/icon.png` → 1024×1024 PNG. **Step 2:** remove dead styles; `grep -rn "PrimaryButtonStyle\|SecondaryButtonStyle\|LinkButtonStyle\|Theme.Font\." Sources` → only `Theme.Font.reading`. **Step 3:** `swift build`/`swift test` → OK; `scripts/build_app.sh --unsigned` builds the app with the new icon. **Step 4:** Commit `chore(mac): stand-in app icon, remove custom button styles`.

### Task 17: Docs and the release gate

**Files:**
- Modify: `agent/macos/README.md`, `agent/docs/native-app-architecture.md` (instant ticking, notifications, page endpoints), root `CLAUDE.md` (Mac app section if it describes the old UI; mention `/sync/notebooks/{uuid}/pages` and `/sync/pages/{id}/pdf` under the agent's allowed endpoints), `agent/macos/docs/hand-test.md` (replace Save-bar steps with tick/undo/queue steps; add notification and first-page steps)
- [ ] **Step 1:** Update the docs. **Step 2:** Run the HIG audit's phase 5 checklist (`docs/reviews/mac-app-hig-audit-2026-12.html`, section 5) on a built `.app`: Accessibility Inspector audit with zero contrast and hit-area warnings; VoiceOver walk-through; Full Keyboard Access; Increase Contrast, Reduce Motion, Reduce Transparency in light and dark; every command in the menu bar; notched MacBook with a full menu bar; minimum window size shows five rows with a notice; icon in Dock, Finder and Login Items. **Step 3:** Run the updated 2.0 hand-test. **Step 4:** Large-library check: a reMarkable folder with 1,000+ notebooks (generate with a script into a throwaway `RMIRROR_CONFIG_PATH`/source folder) scrolls and filters without lag. **Step 5:** Tick the audit report's checkboxes and set the Notion tasks `[1.1]`–`[5]` to Done for what passed; list anything that didn't. **Step 6:** Commit `docs(mac): native sync panel docs and hand-test`.

## PRs

One PR per phase (A, B, C, D-backend = Task 12, D-core = Task 13, D-app = Tasks 14–15, E), each green on CI and leaving `main` releasable. Task 12 can start in parallel with Phase A (different files, backend only).
