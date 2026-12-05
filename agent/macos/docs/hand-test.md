# Hand-test for rMirror for Mac 2.0

What could not be checked without a person at the Mac. Use staging (`https://staging.rmirror.io`) and a test
account. Budget about 90 minutes including the audit items in section 11, plus about an hour for the macOS 13 pass
(section 12). Note the macOS version and whether the Mac is Apple Silicon or Intel.

## Release gate (2.0)

These checks happen on a built `.app` (`agent/macos/scripts/build_app.sh`), not on `swift run`, before 2.0 is
released: notifications, the login item, the Dock and Finder icons and the menu bar item need a bundle. Tick a box
only for a check that passed. The audit report (`docs/reviews/mac-app-hig-audit-2026-12.html`, section 5) and the
Notion tasks `[1.1]` to `[5]` are ticked only for the checks that pass here; anything that fails or was not run is
listed, not ticked.

Before you start: quit any running rMirror 1.x from its menu bar icon (both use port 5555). Ticking a notebook with a
live core uploads real pages and spends the account's allowance: use the test account.

## 1. Install and first open

- [ ] Open `rMirror-2.0.0-arm64.dmg`, drag rMirror to Applications (replace the 1.x app if asked), open it.
- [ ] Gatekeeper shows the normal "downloaded from the internet" dialog once, not a warning that the app cannot be
  checked. A menu bar icon appears and the rMirror window opens by itself, with a Dock icon.
- [ ] Record every macOS prompt that appears (issue #48 asks for this list).

## 2. Existing sign-in and state (upgrade over 1.x)

- [ ] If 1.x was signed in on this Mac, 2.0 is signed in too, possibly after one keychain prompt ("rMirror wants to
  use your confidential information"). Note whether the prompt appears.
- [ ] No first-sync screen if you had chosen notebooks in 1.x, and nothing is uploaded again. Check
  `~/Library/Logs/rMirror/agent.log` for unexpected uploads.
- [ ] `~/.config/rmirror` no longer holds `config.yaml`, `upload_manifest.sqlite3` or `agent.log*` (the folder is gone
  if nothing else was in it). They are in `~/Library/Application Support/rMirror/` and `~/Library/Logs/rMirror/`, and
  `agent.log` has one "Moved … to …" line per file. Sign-in and the ticked notebooks are kept. Files you put in
  `~/.config/rmirror` yourself are still there.

## 3. Permission step (#48)

- [ ] If the window shows "Allow rMirror to read your notebooks": click "Open System Settings", turn rMirror on in
  Full Disk Access, then use "Reopen rMirror" (or let macOS quit and reopen it). After reopening, the permission
  screen is gone without further action.
- [ ] If the screen never appears because access was already granted, remove rMirror from Full Disk Access, reopen
  the app and repeat.

## 4. Sign in

- [ ] Open Settings (rMirror › Settings…) with ⌥ held, go to the Developer pane, choose Staging, Apply. The window
  says "Sign in again to use this server."
- [ ] Click "Sign In…". The browser opens the rMirror sign-in page; after signing in, a page says you are signed in
  and can close the tab, the address bar shows `/auth/done` with no token in it, and the rMirror window moves on by
  itself.
- [ ] Same in Safari and in Chrome if both are installed.
- [ ] Server unreachable (stored sign-in kept, e.g. staging with an expired certificate): the main window opens on the
  list with a notice "Can't reach the rMirror server" and a Try Again button (it re-checks; the notice stays while the
  server stays unreachable and goes once it answers). It is never a blank window without a button.

## 5. First run: first sync and first page (#37)

The first-run screens are a compact window (520 pt wide) with no toolbar.

- [ ] "Start with your 3 most recent notebooks" with page counts, one button "Sync 3 Notebooks (12 Pages)" (the
  numbers are yours), and "Uses M of your … remaining pages this month" under it. The numbers add up.
- [ ] "Choose different notebooks", search, tick something else, go back. With the search field focused, Return does
  not start a sync and Esc only clears the search.
- [ ] Esc never quits: on every first-run screen, including the core-problem screen (stop the core to get it) and the
  sign-in screen, Esc does not quit the app. Only Back, where a screen has one, answers Esc.
- [ ] Start the sync. Live progress, then a result screen in plain language; the notebooks appear on the website with
  their text.
- [ ] Close the window during the sync. The Dock icon disappears, the menu bar line shows progress, the sync continues.

### First page (staging end-to-end)

Needs the backend's `/sync` page routes on staging (merging to `main` deploys staging) and an account whose first
notebook's text has been read.

- [ ] When the sync has finished and the text is read, the result screen widens (about 880 pt) and shows the newest
  page of the first notebook as a PDF on the left and its text on the right, with a subtitle naming the notebook and
  "page N of M". The text can be selected and copied; the page and the text have VoiceOver labels.
- [ ] While the sync is still running, the screen shows no "Sync finished" title or counts.
- [ ] Allowance used up (pages waiting): the plain result screen shows, with its retry and problem lines; no spinner
  stays on.
- [ ] Core or backend without the page routes, or offline: the plain result screen appears after at most about 30
  seconds, never a hang. Done and Esc leave the screen.
- [ ] The wide window stays on screen on a small display or near the right edge of the screen.
- [ ] A first notebook whose last page is blank (add an empty page at the end on the tablet before the first sync):
  the screen shows the newest page that has text, not a spinner for 30 seconds and the plain screen.

## 6. Main window

- [ ] "Open rMirror" from the menu bar icon shows a window titled "rMirror" with the status as its subtitle ("Synced 2
  minutes ago"), a toolbar (Folders | Recent, Sync Now, Open on the Web, search), the notebook list and a small
  footer: "N notebooks syncing" on the left, "176 of 200 pages left this month · resets 1 January" and a small bar
  on the right. The subtitle's relative time moves on by itself (refreshed every minute).
- [ ] Cmd-Q, Cmd-W, Cmd-M, Cmd-comma, and copy and paste in the search field all work.
- [ ] Nothing clips at the smallest window size.
- [ ] Write on the tablet, let the reMarkable app sync. The page uploads by itself within a minute or two.

### Tick, undo and queue

Ticks apply at once; there is no Save bar.

- [ ] Tick one more notebook. The upload starts within about a second (the subtitle shows "Syncing 3 of 12 pages…"),
  and the footer says for a few seconds what the change means ("1 notebook added · 12 pages to upload"); the page
  number matches what is then uploaded.
- [ ] Untick a notebook. Nothing uploads, no footer line, pages already on the website stay.
- [ ] Tick several notebooks quickly (within half a second of each other). One sync starts for all of them.
- [ ] Tick a notebook while a sync runs. The subtitle says "Will sync your changes when the current sync finishes",
  and exactly one more sync follows when the running one ends, however many ticks were made meanwhile.
- [ ] Edit > Undo after a tick reads "Undo Sync Notebook" (after an untick "Undo Stop Syncing") and puts the checkbox
  back, which is sent like any tick. Cmd-Z does the same while the list has the keyboard. Edit > Redo reads "Redo Sync
  Notebook".
- [ ] Tick a folder whose new pages are more than the pages left. A sheet says ""Work" has 31 pages, and you have 12
  pages left this month" with "Cancel" and "Sync Folder"; Cancel changes nothing, Sync Folder ticks it. Untick it,
  then Edit > Undo: the same sheet asks first (and Redo of a confirmed folder tick asks again).
- [ ] Quit (Cmd-Q) with a change still queued behind a running sync (tick one notebook, untick another), then start
  rMirror again. Quitting takes at most about 3 seconds. After the restart the unticked notebook stays unticked;
  the ticked one shows unticked for a moment, then ticked, and a sync starts by itself that uploads its pages (check
  the website). It does not stay at "Not synced yet".
- [ ] A change that cannot be sent: make the core refuse it, either with an expired sign-in (in Settings >
  Account, or revoke the session in the dashboard, and tick before the next poll notices) or by quitting
  `rmirror-core` from Activity Monitor just before ticking a notebook. (Wi-Fi off does not work: starting a sync is
  local and answers even offline; the sync fails afterwards.) The subtitle and the menu bar status say
  "Changes not saved" and the footer says why. Press Sync Now (it may fail too): the footer line stays. Once the
  cause is gone (signed in again, core restarted), within about 30 seconds the change goes through by itself, the
  footer line goes and the subtitle shows the sync. While the sign-in page is showing, the retry stays quiet (no
  "Please sign in first." reappearing). Untick the notebook again while it still says "Changes not saved": the
  message goes and nothing is sent.
- [ ] A change survives a trip away from the main window: tick a notebook while a sync runs (the subtitle says "Will
  sync your changes…"), then Settings > Account > Sign Out… and sign in again (or quit `rmirror-core` from Activity
  Monitor so the core restarts). Back in the main window every notebook that was ticked still is, including the new
  one; ticking one more then syncs all of them (none of the others stops syncing on the website or in Settings).

### Toolbar and notices

- [ ] View > Hide Toolbar / Show Toolbar (Option-Cmd-T) and View > Customize Toolbar… work; "Icon and Text" in the
  customisation sheet shows the labels; every item has a tooltip. Cmd-F puts the keyboard in the toolbar's search
  field (showing the toolbar if hidden), Esc clears it.
- [ ] With the reMarkable app quit, an "Open reMarkable" item appears after "Open on the Web" and goes away once the
  app runs.
- [ ] At most one notice strip under the toolbar; with two (for example the reMarkable app quit and notebooks already
  online), it reads "1 of 2" with arrows to the other. Dismissing one hides it until you switch account or server,
  also across signing out and in with the same account and a core restart.

### Notebook list: folders, Recent, keyboard

Needs a core that sends `folders` and `parent_uuid` (with an older core the folders are worked out from the paths).

- [ ] Folders view: the folders match the tablet, nested, folders first A to Z; folders with no notebooks in them (for
  example PDF-only folders) are not shown. Clicking a folder row opens or closes it; clicking its box ticks every
  notebook below it (a dash when only some are ticked); the footer's change line counts the same pages as ticking
  those notebooks one by one.
- [ ] Close and reopen the window, then quit and start rMirror again. The same folders are open, the same view
  (Folders or Recent) and the same "Synced only" setting.
- [ ] Search: the outline shows only matching notebooks and the folders above them, all open, however deep. A
  folder's checkbox and "1 of 2 syncing" count only the notebooks shown, and its checkbox turns only those on or off.
  Clearing the search brings back the whole outline with the same folders open as before.
- [ ] Recent: newest change first, with "2 hours ago" style times. "Synced only" shows ticked or uploaded notebooks;
  unticking one there does not make it vanish until the filter is switched off and on again.
- [ ] Keyboard: click a row, then Up/Down move the selection, Right opens a folder, Left closes it, Return does
  nothing.
- [ ] Space vs type-select: Space flips the selected row's checkbox. Typing a name that contains a space (for example
  "Meeting Notes") jumps to it by type-select and does not tick anything, including a notebook that was selected
  before. A Space typed after a pause toggles again.
- [ ] Down in the toolbar's search field moves into the list at its first row; Return and Esc in the search field
  still only belong to the field; Cmd-F goes back to the search. View > Expand All and Collapse All open and close
  every folder in the outline.
- [ ] Accessibility Inspector on a running build: each row's checkbox is an `AXCheckBox` with value 0, 1 or 2 (2 is a
  folder with some notebooks syncing) and a label such as "Work, folder, 2 of 5 syncing" or "Meeting Notes, 12 pages,
  syncing". VoiceOver says whether a folder row is expanded or collapsed.
- [ ] With full keyboard access on (System Settings > Keyboard), Tab reaches the list and a focus ring shows.

### reMarkable app not running

- [ ] Signed in, past the first sync, quit the reMarkable app. Within a moment the main window shows "The reMarkable
  app isn't running" with "Open reMarkable" and the subtitle says "Waiting for the reMarkable app"; the menu shows
  the same status line and an "Open reMarkable" item. No dot on the menu bar icon, no notification, no alert, and the
  rMirror window does not come forward.
- [ ] "Open reMarkable" (window, toolbar or menu) opens the reMarkable app. The notice goes away by itself.
- [ ] Not shown while signed out, during the first sync, or on the missing-folder or permission screens.
- [ ] With the reMarkable app running only in a different macOS user account (fast user switching), the notice still
  shows. That is correct: its files land in that other account.

### Switching server or account (catch-up)

- [ ] Signed in and synced, switch server in Settings (e.g. production to staging) and sign in there. The starting
  screen shows "Checking what's already online…" briefly (the menu bar status line says the same), then the main
  window or the first sync. Afterwards only new or changed pages of ticked notebooks upload by themselves.
- [ ] Use an account that has more notebooks online than are ticked on this Mac. The main window shows "N notebooks
  from this account are already online but not syncing on this Mac." with "Sync Them" ("1 notebook … is", "Sync It"
  for one) and a dismiss button. No line in the menu bar, no dot on the icon, the window does not come forward. With
  the reMarkable app quit as well, the reMarkable notice shows first, "1 of 2", this one second.
- [ ] "Sync Them": those notebooks are ticked in the list and one sync starts at once; the notice is gone. Pages
  unchanged since the last sync are not uploaded again.
- [ ] Dismiss: the notice is gone, nothing is ticked, and it does not come back after quitting and reopening rMirror
  (the core remembers it); after switching account or server it can show again.

## 7. Menu bar item

- [ ] The icon (an "rM" mark) is sharp at 1× (an external non-Retina display) and at 2× (the built-in display), in a
  light menu bar and in a dark one (light and dark wallpaper under the translucent menu bar, or Appearance). It is a
  template image: dark on a light menu bar, light on a dark one, and highlighted while its menu is open.
- [ ] With something to do (sign-in expired, allowance used, uploads paused for a reason trying again can fix; or the
  core cannot run, sign-in needed, or no permission to read the folder) a small dot sits at the icon's top right, clear
  of the "M", at 1× and 2×, light and dark. No dot for the reMarkable app not running, notebooks already online or
  the first sync.
- [ ] The menu: a status line (the same words as the window's subtitle), the allowance line, Sync Now, Open rMirror,
  Open on the Web, Resume Syncing (only while uploads are paused for sign-in or the allowance), Open reMarkable (only
  while that app is not running), Settings…, Check for Updates…, Help, Quit. Items that cannot apply are disabled as
  in the main menu. The tooltip carries the status line.
- [ ] The menu bar item stays after the main window is closed; Quit from it stops syncing.

## 8. Notifications

Built `.app` only. Three kinds, each posted once per occurrence.

- [ ] Permission is not asked at launch or during the first sync. It is asked once, when the app first reaches the
  main window after the first sync's result (or at the first main window for someone upgrading from 1.x).
- [ ] Sign-in expired: make the core report sign-in required (for example revoke the session on the website). One
  notification; clicking it opens the sign-in step. No second one while it stays expired; after signing in and
  expiring again, one more.
- [ ] Pages used up: use an account with no pages left and pages waiting. One notification; clicking it opens the main
  window.
- [ ] No reMarkable app for 3 days with notebooks ticked. Do not change the Mac's clock. Instead:
  1. Quit rMirror and the reMarkable app; in Settings > General, "Open the reMarkable app when rMirror starts" must
     be off.
  2. In Terminal: `defaults write io.rmirror.agent remarkableApp.lastSeenRunning -date "2026-11-28T00:00:00Z"` (any
     time more than 3 days ago); check it with `defaults read io.rmirror.agent remarkableApp.lastSeenRunning`.
  3. Start rMirror without opening its window (no banner shows while it is frontmost). One notification within a
     poll or two; clicking it opens the reMarkable app. Repeat with no notebook ticked: no notification.
- [ ] Settings > General > "Notify me about problems" off: no notification for a new problem. Switching it on again
  posts a notification for a problem that still holds.
- [ ] Notifications denied for rMirror in System Settings: nothing is posted and the app shows no error.
- [ ] While rMirror is frontmost no banner shows (intended: the window already shows the problem).

## 9. Settings

- [ ] "Open rMirror when I log in" on, then restart the Mac. The menu bar icon is back after login without a window
  opening, and syncing works (Full Disk Access still applies).
- [ ] Settings opens as a toolbar window (General, Account, Sync); the title follows the selected pane. Opening it
  again brings the same window forward. The Developer pane shows only when ⌥ is held as it opens (and stays while the
  window stays open); closing and opening without ⌥ leaves it out.
- [ ] Pane resize: switch between General, Account and Sync (and Developer): the window changes height to fit each
  pane, nothing is clipped and no pane keeps empty space from the previous one. A pane's content growing after it
  opens (the allowance loading on Account, "Limit pages per notebook" turned on in Sync) grows the window too.
- [ ] Account: the email and "N of M pages left this month · resets D Month" match the main window's footer. Open
  Account on the Web opens the browser. Sign Out… asks first; Cancel keeps you signed in. Sign out and in again.
- [ ] Account while signed out: "Not signed in" with a Sign In… button; it brings the main window forward and opens the
  browser sign-in. Account while the server cannot be reached (stored sign-in kept): the email, "Can't reach the rMirror
  server right now." and Sign Out… (no Sign In…).
- [ ] Settings title: clicking General, Account and Sync in the toolbar changes the window title to match each time.
- [ ] Window size across sign-out and sign-in: make the main window clearly larger than its minimum, sign out. The
  window shrinks to the compact 520 pt sign-in page; after signing in it goes back to the main list at the size you
  left it, not stuck at the compact size or at the old page's height.
- [ ] Sync > Limit pages per notebook: set, remove. Choose Folder… changes the reMarkable folder.
- [ ] General > "Notify me about problems" is on by default and keeps its setting after a restart.
- [ ] "Open the reMarkable app when rMirror starts" (off by default): turn it on, quit both apps, start rMirror while
  working in another app. The reMarkable app starts hidden in the background, does not take focus and is not added
  to recent items; no notice shows. Quit the reMarkable app afterwards: rMirror does not start it again until rMirror
  itself is restarted. With the setting off, nothing opens.

## 10. Quit and leftovers

- [ ] Quit from the menu bar. No `rmirror-core` process and nothing listening on port 5555 afterwards
  (`lsof -nP -iTCP:5555 -sTCP:LISTEN` prints nothing).
- [ ] Open the 1.x app while 2.0 runs (or the other way round). "Another copy of rMirror is running".

## 11. HIG audit, phase 5 (`docs/reviews/mac-app-hig-audit-2026-12.html`, section 5)

On the built `.app`.

- [ ] Accessibility Inspector audit of the main window, the settings panes, each first-run screen and the first-page
  screen: zero contrast warnings and zero hit-area warnings.
- [ ] VoiceOver walk-through of first run, the main window (toolbar, list, notice strip, footer), Settings and the menu
  bar item: every control is reachable and named, and rows read as in section 6.
- [ ] Full Keyboard Access: every control and toolbar item can be reached and used with the keyboard alone, with a
  visible focus ring.
- [ ] Increase Contrast, Reduce Motion and Reduce Transparency, each in light and in dark: nothing disappears and
  nothing is illegible. (`--render-screens` renders the Increase Contrast variants; this is the real thing.)
- [ ] Every command in the menu bar does what its title says, or is disabled for a reason.
- [ ] A notched MacBook with a full menu bar: the rMirror menu bar item is still reachable and the app's menus fit.
- [ ] Minimum window size: at least five notebook rows show with one notice on screen.
- [ ] The icon looks right in the Dock, in Finder (the app and the DMG) and in System Settings > General > Login
  Items.
- [ ] Large library: a reMarkable folder with 1,000+ notebooks (generate it with a script into a throwaway
  `RMIRROR_CONFIG_PATH` and source folder) opens, scrolls and filters without lag; Expand All, Collapse All and
  ticking a big folder stay responsive.

## 12. macOS 13 pass

The app's floor is macOS 13 (Ventura). The compiler only proves the symbols exist; `Form(.grouped)`, page sizing
(`fittingSize`), `NSHostingController.sizingOptions` and the outline can behave differently there. On a macOS 13 Mac
or VM (UTM or Parallels with a Ventura image works), with the same built `.app`:

- [ ] Sections 5 to 9 once, in light mode, plus the main window in dark mode. Note anything that differs from the
  newer macOS run, especially window sizes, the Settings panes' heights and the outline's checkboxes and indentation.
- [ ] If no macOS 13 machine is available before release, the release notes say that macOS 13 is untested.

## 13. Dashboard (#105, on staging once deployed)

- [ ] New account: the setup wizard waits on the Sync step until a notebook really arrives, then offers to open it.
- [ ] Refresh the page in the middle of the first sync. Still in the wizard.
- [ ] Sidebar shows "Last active …" and turns amber after a day without activity.

## Not testable yet

- Automatic updates: needs a Sparkle key and a published feed.
- Intel: needs the Intel build from the `build-mac-app-intel.yml` workflow, on an Intel Mac.
