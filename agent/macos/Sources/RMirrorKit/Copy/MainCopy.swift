import Foundation

/// Wording for the main window (the notebook list after onboarding). Shared wording such as the status
/// line, the allowance, sync progress and results lives in `SharedCopy`; this file only holds what is
/// specific to this window. Plain language: title case for buttons, menu items and tabs, sentence case for body text and notices,
/// "Sync" as the one verb (never "tick" or "select"), no exclamation marks or em dashes.
public enum MainCopy {
    // MARK: Header

    public static let openOnWeb = "Open on the Web"
    public static let syncNow = "Sync Now"
    public static let settings = "Settings"
    public static let settingsHelp = "Open rMirror settings"
    public static let accountFallback = "Your rMirror account"
    public static func signedInAs(_ email: String) -> String { "Signed in as \(email)" }

    // MARK: Allowance

    public static let allowanceExhaustedTitle = "You've used this month's pages"

    /// The banner under the title, true to what the core reports: uploads paused for the allowance,
    /// or still uploading and waiting to be turned into text. `resetDay` is "1 December" when known.
    public static func allowanceExhaustedLines(uploadsPaused: Bool, resetDay: String?) -> [String] {
        if uploadsPaused {
            if let resetDay { return ["Uploads are paused until your pages reset on \(resetDay)."] }
            return ["Uploads are paused until your pages reset."]
        }
        let body = "New pages still upload. They are turned into text after your pages reset."
        if let resetDay { return [body, "Resets \(resetDay)"] }
        return [body]
    }
    public static func allowanceUsedAccessibility(used: Int, limit: Int) -> String {
        "\(used) of \(SharedCopy.pages(limit)) used"
    }

    // MARK: Sync strips

    public static let syncingTitle = "Syncing your notebooks"
    public static let dismiss = "Dismiss"
    public static let tryAgain = "Try Again"
    public static let pausedTitle = "Uploads are paused"
    public static let pausedBody = "New pages are waiting to upload. Try again to continue."

    public static let signInProblemTitle = "Sign in again to keep syncing"
    public static let signInProblemBody = "Your sign-in has expired. New pages wait on this Mac until you sign in."
    public static let signIn = "Sign In…"

    // MARK: reMarkable app not running

    public static let remarkableNotRunningTitle = "The reMarkable app isn't running"
    public static let remarkableNotRunningBody = "New pages won't arrive until it's open. It can stay in the background."
    public static let openRemarkable = "Open reMarkable"

    // MARK: Notebooks already online (after switching server or account)

    /// "12 notebooks from this account are already online but not syncing on this Mac."
    public static func selectionNoticeTitle(count: Int) -> String {
        count == 1
            ? "1 notebook from this account is already online but not syncing on this Mac."
            : "\(count) notebooks from this account are already online but not syncing on this Mac."
    }
    public static func selectionNoticeBody(count: Int) -> String {
        count == 1 ? "Syncing it only uploads what is new or changed." : "Syncing them only uploads what is new or changed."
    }
    public static func syncThem(count: Int) -> String { count == 1 ? "Sync It" : "Sync Them" }
    public static let notNow = "Not Now"

    // MARK: Notebook list

    public static let listTitle = "Notebooks to sync"
    public static let searchPlaceholder = "Search notebooks"
    public static let clearSearch = "Clear Search"
    public static let syncAll = "Sync All"
    public static let syncNone = "Sync None"
    public static let syncAllShown = "Sync All Shown"
    public static let syncNoneShown = "Sync None Shown"
    /// Heading for notebooks that are not in a folder.
    public static let topLevelGroup = "Notebooks"

    /// The intro line in the "Folders" view: syncing a folder is a shortcut, not a standing rule.
    public static let listIntroFolders = "Notebooks you sync stay in sync, and new pages upload on their own. Syncing a folder syncs the notebooks in it now, not ones added later."
    public static let viewPickerLabel = "Show notebooks"
    public static let viewFolders = "Folders"
    public static let viewRecent = "Recent"
    public static let expandAll = "Expand All"
    public static let collapseAll = "Collapse All"
    public static let showSyncedOnly = "Show Synced Only"
    public static let syncedOnlyHelp = "Show only notebooks that are syncing or already have pages in rMirror"
    public static let noSyncedTitle = "No synced notebooks yet"
    public static let noSyncedBody = "Turn on a notebook's checkbox to start syncing it."
    public static let showAllNotebooks = "Show All Notebooks"
    public static let listAccessibilityLabel = "Notebooks"

    /// Right-hand text on a folder row: "3 of 5 syncing", "All 4 syncing" or "None syncing", counting
    /// every notebook below it.
    public static func folderSummary(syncing: Int, total: Int) -> String {
        if syncing <= 0 { return "None syncing" }
        if syncing >= total { return "All \(total) syncing" }
        return "\(syncing) of \(total) syncing"
    }
    public static let emptyFolder = "Empty"
    public static let tickFolder = "Sync all notebooks in this folder"
    public static let untickFolder = "Stop syncing all notebooks in this folder"

    /// VoiceOver label for a folder row: "Work, folder, 3 of 5 syncing, expanded".
    public static func folderAccessibilityLabel(name: String, syncing: Int, total: Int, expanded: Bool) -> String {
        if total == 0 { return "\(name), folder, empty" }
        return "\(name), folder, \(folderSummary(syncing: syncing, total: total)), \(expanded ? "expanded" : "collapsed")"
    }
    public static let folderAccessibilityHint = "Opens or closes the folder"

    /// VoiceOver value for a notebook in the Recent view: "Changed 3 days ago".
    public static func changedAccessibility(_ relative: String) -> String { "Changed \(relative)" }

    public static func groupAccessibility(folder: String, count: Int) -> String {
        "\(folder), \(SharedCopy.notebooks(count))"
    }

    public static func syncIndicator(_ indicator: SyncIndicator) -> String {
        switch indicator {
        case .empty: return "No pages yet"
        case .notSynced: return "Not synced yet"
        case .partly(let synced, let total): return "\(synced) of \(SharedCopy.pages(total)) synced"
        case .complete(let total): return "\(total) of \(SharedCopy.pages(total)) synced"
        }
    }

    public static let syncing = "syncing"
    public static let notSyncing = "not syncing"

    /// VoiceOver label for a row: "Meeting Notes, 12 pages, syncing".
    public static func rowAccessibilityLabel(name: String, pages: Int, syncing: Bool) -> String {
        "\(name), \(SharedCopy.pages(pages)), \(syncing ? Self.syncing : notSyncing)"
    }

    /// VoiceOver value for a row: where it is and how much has synced.
    public static func rowAccessibilityValue(folder: String?, indicator: String) -> String {
        guard let folder else { return indicator }
        return "In \(folder). \(indicator)"
    }

    public static let rowAccessibilityHint = "Turns syncing on or off for this notebook"

    // MARK: Empty and loading states

    public static let loading = "Looking for your notebooks…"
    public static let emptyTitle = "No notebooks yet"
    public static let emptyBody = "Notebooks appear here once the reMarkable app on this Mac has them. Open the reMarkable app and let it finish syncing."
    public static func noMatches(_ query: String) -> String { "No notebooks match \u{201C}\(query)\u{201D}" }
    public static let noMatchesBody = "Check the spelling, or search for a folder name."

    // MARK: Pending change

    /// "2 notebooks added · 31 pages to upload", "1 notebook removed", "1 notebook added · 2 removed · 4 pages to upload".
    /// `pagesToUpload` counts every ticked notebook's pages not uploaded yet (the sync covers the whole
    /// selection), so it can include pages of notebooks that were ticked before.
    public static func changeSummary(added: Int, removed: Int, pagesToUpload: Int) -> String {
        var parts: [String] = []
        if added > 0 { parts.append("\(SharedCopy.notebooks(added)) added") }
        if removed > 0 { parts.append(added > 0 ? "\(removed) removed" : "\(SharedCopy.notebooks(removed)) removed") }
        if added > 0 && pagesToUpload > 0 { parts.append("\(SharedCopy.pages(pagesToUpload)) to upload") }
        return parts.joined(separator: " · ")
    }

    /// Shown, without blocking, when the pages to upload are more than the pages left this month.
    public static func overAllowance(remaining: Int) -> String {
        if remaining <= 0 {
            return "You have no pages left this month. These pages are turned into text after your pages reset."
        }
        return "That's more than the \(SharedCopy.pages(remaining)) you have left this month. The rest is turned into text after your pages reset."
    }

    /// Subtitle while a change waits for the running sync to finish.
    public static let queuedChange = "Will sync your changes when the current sync finishes"

    // MARK: Subtitle (title bar)

    /// "Syncing 3 of 12 pages…", "Syncing 3 pages…" while the total is unknown, "Syncing…" before the first page.
    public static func syncingSubtitle(uploaded: Int, total: Int?) -> String {
        if let total, total > 0 { return "Syncing \(min(uploaded, total)) of \(SharedCopy.pages(total))…" }
        if uploaded > 0 { return "Syncing \(SharedCopy.pages(uploaded))…" }
        return "Syncing…"
    }
    public static let uploadsPausedSubtitle = "Uploads are paused"
    public static let waitingForRemarkableSubtitle = "Waiting for the reMarkable app"
    /// "Synced 2 minutes ago"
    public static func syncedAgoSubtitle(_ relative: String) -> String { "Synced \(relative)" }
    public static let notSyncedYetSubtitle = "Not synced yet"

    // MARK: Syncing a folder that would use more than the pages left

    /// Title of the sheet asking first: "“Work” has 31 pages, and you have 12 pages left this month".
    public static func folderSheetTitle(name: String, pages: Int, remaining: Int) -> String {
        "\u{201C}\(name)\u{201D} has \(SharedCopy.pages(pages)), and you have \(SharedCopy.pages(remaining)) left this month"
    }
    public static let syncFolder = "Sync Folder"
    public static let cancel = "Cancel"

    // MARK: Undo (Edit menu)

    public static let undoTick = "Undo Sync Notebook"
    public static let undoUntick = "Undo Stop Syncing"

    /// The save bar's words. `MainFooter` still shows them; they go when it does.
    public enum Legacy {
        public static let removalNote = "Notebooks that stop syncing keep their pages in rMirror."
        public static let saveAndSync = "Save and sync"
        public static let save = "Save"
        public static let saving = "Saving…"
        public static let waitForSync = "You can sync these once the current sync finishes."
    }

    // MARK: Removed on the web

    public static let deletedTitle = "Removed on the web"
    public static let deletedBody = "You deleted these notebooks on the rMirror website. Sync one again to bring it back, or keep it removed and rMirror leaves it alone."
    public static let syncAgain = "Sync Again"
    /// Under a notebook removed on the web: what "Sync again" uploads.
    public static func syncAgainUploads(pages: Int?) -> String {
        guard let pages else { return "Sync again uploads the whole notebook again." }
        return "Sync again uploads \(SharedCopy.pages(pages))."
    }
    public static let keepRemoved = "Keep Removed"
    public static func deletedWhen(_ relative: String) -> String { "Removed \(relative)" }

    // MARK: Checks

    /// Buttons, menu items, toolbar labels, tabs and window titles: checked for title case.
    public static var controlStrings: [String] {
        [
            openOnWeb, syncNow, settings, dismiss, tryAgain, openRemarkable, syncThem(count: 1), syncThem(count: 12),
            notNow, clearSearch, syncAll, syncNone, syncAllShown, syncNoneShown, viewFolders, viewRecent,
            expandAll, collapseAll, showSyncedOnly, showAllNotebooks, syncFolder, cancel, undoTick, undoUntick,
            syncAgain, keepRemoved, signIn,
        ]
    }

    /// Every string above, with representative arguments, for wording checks.
    public static var allStrings: [String] {
        [
            openOnWeb, settings, settingsHelp, accountFallback, signedInAs("sample@example.com"),
            allowanceExhaustedTitle, allowanceUsedAccessibility(used: 24, limit: 200),
            syncingTitle, dismiss, tryAgain, pausedTitle, pausedBody,
            remarkableNotRunningTitle, remarkableNotRunningBody, openRemarkable,
            selectionNoticeTitle(count: 1), selectionNoticeTitle(count: 12),
            selectionNoticeBody(count: 1), selectionNoticeBody(count: 12), syncThem(count: 1), syncThem(count: 12), notNow, syncNow,
            listTitle, searchPlaceholder, clearSearch, syncAll, syncNone,
            syncAllShown, syncNoneShown, topLevelGroup,
            listIntroFolders, viewPickerLabel, viewFolders, viewRecent, expandAll, collapseAll,
            showSyncedOnly, syncedOnlyHelp, noSyncedTitle, noSyncedBody, showAllNotebooks, listAccessibilityLabel,
            folderSummary(syncing: 3, total: 5), folderSummary(syncing: 4, total: 4), folderSummary(syncing: 0, total: 4), emptyFolder, tickFolder, untickFolder,
            folderAccessibilityLabel(name: "Work", syncing: 2, total: 5, expanded: true),
            folderAccessibilityLabel(name: "Home", syncing: 0, total: 3, expanded: false),
            folderAccessibilityLabel(name: "Templates", syncing: 0, total: 0, expanded: false),
            folderAccessibilityHint, changedAccessibility("3 days ago"),
            groupAccessibility(folder: "Work", count: 4),
            syncIndicator(.empty), syncIndicator(.notSynced(total: 12)),
            syncIndicator(.partly(synced: 4, total: 12)), syncIndicator(.complete(total: 12)),
            syncing, notSyncing,
            rowAccessibilityLabel(name: "Meeting Notes", pages: 12, syncing: true),
            rowAccessibilityLabel(name: "Quick Notes", pages: 1, syncing: false),
            rowAccessibilityValue(folder: "Work / 2026", indicator: syncIndicator(.complete(total: 12))),
            rowAccessibilityHint,
            loading, emptyTitle, emptyBody, noMatches("garden"), noMatchesBody,
            changeSummary(added: 2, removed: 0, pagesToUpload: 31), changeSummary(added: 0, removed: 1, pagesToUpload: 0),
            changeSummary(added: 1, removed: 2, pagesToUpload: 1),
            overAllowance(remaining: 12), overAllowance(remaining: 1), overAllowance(remaining: 0),
            queuedChange, folderSheetTitle(name: "Work", pages: 31, remaining: 12),
            folderSheetTitle(name: "Home", pages: 1, remaining: 1), syncFolder, cancel, undoTick, undoUntick,
            signInProblemTitle, signInProblemBody, signIn,
            syncingSubtitle(uploaded: 3, total: 12), syncingSubtitle(uploaded: 3, total: nil), syncingSubtitle(uploaded: 0, total: nil),
            uploadsPausedSubtitle, waitingForRemarkableSubtitle, syncedAgoSubtitle("2 minutes ago"), notSyncedYetSubtitle,
            deletedTitle, deletedBody, syncAgain, keepRemoved, deletedWhen("yesterday"),
            syncAgainUploads(pages: 12), syncAgainUploads(pages: 1), syncAgainUploads(pages: nil),
        ] + allowanceExhaustedLines(uploadsPaused: true, resetDay: "1 December")
          + allowanceExhaustedLines(uploadsPaused: true, resetDay: nil)
          + allowanceExhaustedLines(uploadsPaused: false, resetDay: "1 December")
    }
}
