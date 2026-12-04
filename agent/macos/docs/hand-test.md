# Hand-test for rMirror for Mac 2.0

What could not be checked without a person at the Mac. Use staging (`https://staging.rmirror.io`) and a test
account. Budget about 30 minutes. Note the macOS version and whether the Mac is Apple Silicon or Intel.

Before you start: quit any running rMirror 1.x from its menu bar icon (both use port 5555).

## 1. Install and first open

1. Open `rMirror-2.0.0-arm64.dmg`, drag rMirror to Applications (replace the 1.x app if asked), open it.
2. Expected: Gatekeeper shows the normal "downloaded from the internet" dialog once, not a warning that the app
   cannot be checked. A menu bar icon appears and the rMirror window opens by itself, with a Dock icon.
3. Record every macOS prompt that appears (issue #48 asks for this list).

## 2. Existing sign-in and state (upgrade over 1.x)

- Expected: if 1.x was signed in on this Mac, 2.0 is signed in too, possibly after one keychain prompt
  ("rMirror wants to use your confidential information"). Note whether the prompt appears.
- Expected: no first-sync screen if you had chosen notebooks in 1.x, and nothing is uploaded again.
  Check `~/Library/Logs/rMirror/agent.log` for unexpected uploads.
- Expected: `~/.config/rmirror` no longer holds `config.yaml`, `upload_manifest.sqlite3` or `agent.log*` (the folder
  is gone if nothing else was in it). They are in `~/Library/Application Support/rMirror/` and
  `~/Library/Logs/rMirror/`, and `agent.log` has one "Moved … to …" line per file. Sign-in and the ticked notebooks
  are kept and nothing is uploaded again. Files you put in `~/.config/rmirror` yourself are still there.

## 3. Permission step (#48)

1. If the window shows "Allow rMirror to read your notebooks": click "Open System Settings", turn rMirror on in
   Full Disk Access, then use "Reopen rMirror" (or let macOS quit and reopen it).
2. Expected: after reopening, the permission screen is gone without further action.
3. If the screen never appears because access was already granted, remove rMirror from Full Disk Access, reopen
   the app and repeat.

## 4. Sign in

1. Open Settings (rMirror › Settings…) with ⌥ held, go to the Developer pane, choose Staging, Apply. Expected: "Sign in again to use this server."
2. Click "Sign in". Expected: the browser opens the rMirror sign-in page; after signing in, a page says you are
   signed in and can close the tab, the address bar shows `/auth/done` with no token in it, and the rMirror window
   moves on by itself.
3. Try it in Safari and in Chrome if both are installed.

## 5. First sync (#37)

1. Expected: "Start with your 3 most recent notebooks" with page counts, one button "Sync N notebooks (M pages)",
   and "Uses M of your … remaining pages this month" under it. The numbers must add up.
2. Click "Choose different notebooks", search, tick something else, go back. Press Return and Esc while the search
   field has focus. Expected: Return does not start a sync, Esc only clears the search.
3. Start the sync. Expected: live progress, then a result screen in plain language; the notebooks appear on the
   website with their text.
4. Close the window during the sync. Expected: the Dock icon disappears, the menu bar line shows progress, the
   sync continues.

## 6. Main window

- "Open rMirror" from the menu bar icon shows a window titled "rMirror" with the status as its subtitle ("Synced 2
  minutes ago"), a toolbar (Folders | Recent, Sync Now, Open on the Web, search), the notebook list and a small
  footer: "N notebooks syncing" on the left, "176 of 200 pages left this month · resets 1 January" and a small bar
  on the right. The subtitle's relative time moves on by itself (it is refreshed every minute).
- Tick one more notebook. Expected: no Save bar; the upload starts within about a second (the subtitle shows
  "Syncing 3 of 12 pages…"), and the footer says for a few seconds what the change means ("1 notebook added · 12
  pages to upload"); the page number matches what is then uploaded.
- Untick a notebook. Expected: nothing uploads, no footer line, pages already on the website stay.
- Tick a notebook while a sync runs. Expected: the subtitle says "Will sync your changes when the current sync
  finishes", and exactly one more sync follows when the running one ends, however many ticks were made meanwhile.
- Edit > Undo after a tick reads "Undo Sync Notebook" (after an untick "Undo Stop Syncing") and puts the checkbox
  back, which is saved (or synced) like any tick. Cmd-Z does the same while the list has the keyboard. Edit > Redo
  reads "Redo Sync Notebook".
- Tick a folder whose new pages are more than the pages left. Expected: a sheet ""Work" has 31 pages, and you have
  12 pages left this month" with "Cancel" and "Sync Folder"; Cancel changes nothing, Sync Folder ticks it.
- Quit (Cmd-Q) with a change still queued behind a running sync, then start rMirror again. Expected: quitting takes
  at most about 3 seconds, and the ticks are as you left them after the restart (then synced).
- Toolbar: View > Hide Toolbar / Show Toolbar (Option-Cmd-T) and View > Customize Toolbar… work; "Icon and Text"
  in the customisation sheet shows the labels; every item has a tooltip. Cmd-F puts the keyboard in the toolbar's
  search field (showing the toolbar if hidden), Esc clears it. With the reMarkable app quit, an "Open reMarkable"
  item appears after "Open on the Web" and goes away once the app runs.
- Notices: at most one strip under the toolbar; with two (for example the reMarkable app quit and notebooks
  already online), it reads "1 of 2" with arrows to the other. Dismissing one hides it until you switch account or
  server.
- Cmd-Q, Cmd-W, Cmd-M, Cmd-comma, and copy and paste in the search field all work.
- Nothing clips at the smallest window size, and at least five rows show with one notice.
- Write on the tablet, let the reMarkable app sync. Expected: the page uploads by itself within a minute or two.

### Notebook list: folders, Recent, keyboard

Needs a core that sends `folders` and `parent_uuid` (with an older core the folders are worked out from the paths).

- Folders view: the folders match the tablet, nested, folders first A to Z, folders with no notebooks in them (for example PDF-only folders) are not shown.
  Clicking a folder row opens or closes it; clicking its box ticks every notebook below it (a dash when only some
  are ticked); the footer's change line counts the same pages as ticking those notebooks one by one.
- Close and reopen the window, then quit and start rMirror again. Expected: the same folders are open, the same
  view (Folders or Recent) and the same "Synced only" setting.
- Search: the outline shows only matching notebooks and the folders above them, all open, however deep. A folder's
  checkbox and "1 of 2 syncing" count only the notebooks shown, and its checkbox turns only those on or off.
  Clearing the search brings back the whole outline with the same folders open as before.
- Recent: newest change first, with "2 hours ago" style times. "Synced only" shows ticked or uploaded notebooks;
  unticking one there does not make it vanish until the filter is switched off and on again.
- Keyboard (not covered by tests): click a row, then Up/Down move the selection, Right opens a folder, Left closes
  it, typing a name jumps to it (type-select), Space flips the selected row's checkbox, Return does nothing.
  Down in the toolbar's search field moves into the list at its first row; Return and Esc in the search field
  still only belong to the field; Cmd-F goes back to the search. View > Expand All and Collapse All open and close every folder in the outline.
- Accessibility Inspector on a running build: each row's checkbox is an `AXCheckBox` with value 0, 1 or 2 (2 is a
  folder with some notebooks syncing) and a label such as "Work, folder, 2 of 5 syncing" or "Meeting Notes,
  12 pages, syncing". VoiceOver says whether a folder row is expanded or collapsed.
- With full keyboard access on (System Settings > Keyboard), Tab reaches the list and a focus ring shows.

### reMarkable app not running

- Signed in, past the first sync, quit the reMarkable app. Expected: within a moment the main window shows "The
  reMarkable app isn't running" with "Open reMarkable", and the menu bar icon gets a dot; its menu shows the same
  line and an "Open reMarkable" item. No notification, no alert, and the rMirror window does not come forward.
- "Open reMarkable" (window or menu) opens the reMarkable app. Expected: the warning and the dot go away by themselves.
- Not shown while signed out, during the first sync, or on the missing-folder or permission screens.
- With the reMarkable app running only in a different macOS user account (fast user switching), the warning still
  shows. That is correct: its files land in that other account.

### Switching server or account (catch-up)

- Signed in and synced, switch server in Settings (e.g. production to staging) and sign in there. Expected: the
  starting screen shows "Checking what's already online…" briefly (the menu bar status line says the same), then the
  main window or the first sync. Afterwards only new or changed pages of ticked notebooks upload by themselves.
- Use an account that has more notebooks online than are ticked on this Mac. Expected: the main window shows "N
  notebooks from this account are already online but not syncing on this Mac." with "Sync Them" ("1 notebook …
  is", "Sync It" for one) and a dismiss button. No line in the menu bar, no dot on the icon, the window does not
  come forward. With the reMarkable app quit as well, the reMarkable notice shows first, "1 of 2", this one second.
- "Sync Them". Expected: those notebooks are ticked in the list and one sync starts at once; the notice is gone.
  Pages unchanged since the last sync are not uploaded again.
- Dismiss. Expected: the notice is gone, nothing is ticked, and it does not come back after quitting and reopening
  rMirror (the core remembers it); after switching account or server it can show again.

## 7. Settings

- "Open rMirror when I log in" on, then restart the Mac. Expected: the menu bar icon is back after login without
  a window opening, and syncing works (Full Disk Access still applies).
- Settings opens as a toolbar window (General, Account, Sync); the title follows the selected pane. Opening it again
  brings the same window forward. The Developer pane shows only when ⌥ is held as it opens (and stays while the
  window stays open); closing and opening without ⌥ leaves it out.
- Account: the email and "N of M pages left this month · resets D Month" match the main window's footer. Open
  Account on the Web… opens the browser. Sign Out… asks first; Cancel keeps you signed in. Sign out and in again.
- Sync → Limit pages per notebook: set, remove. Choose Folder… changes the reMarkable folder.
- General → Notify Me About Problems is on by default and keeps its setting after a restart.
- "Open the reMarkable app when rMirror starts" (off by default): turn it on, quit both apps, start rMirror while
  working in another app. Expected: the reMarkable app starts hidden in the background, does not take focus and is
  not added to recent items; no warning shows. Quit the reMarkable app afterwards: rMirror does not start it again
  until rMirror itself is restarted. With the setting off, nothing opens.

## 8. Quit and leftovers

- Quit from the menu bar. Expected: no `rmirror-core` process and nothing listening on port 5555 afterwards
  (`lsof -nP -iTCP:5555 -sTCP:LISTEN` prints nothing).
- Open the 1.x app while 2.0 runs (or the other way round). Expected: "Another copy of rMirror is running".

## 9. Dashboard (#105, on staging once deployed)

- New account: the setup wizard waits on the Sync step until a notebook really arrives, then offers to open it.
- Refresh the page in the middle of the first sync. Expected: still in the wizard.
- Sidebar shows "Last active …" and turns amber after a day without activity.

## Not testable yet

- Automatic updates: needs a Sparkle key and a published feed.
- Intel: needs the Intel build from the `build-mac-app-intel.yml` workflow, on an Intel Mac.
- macOS 13 to 26.
