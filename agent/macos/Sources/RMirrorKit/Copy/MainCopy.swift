import Foundation

/// Wording for the main window (the notebook list after onboarding). Shared wording such as the status
/// line, the allowance, sync progress and results lives in `SharedCopy`; this file only holds what is
/// specific to this window. Plain language: title case for buttons, menu items and tabs, sentence case for body text and notices,
/// "Sync" as the one verb (never "tick" or "select"), no exclamation marks or em dashes.
public enum MainCopy {
    // MARK: Toolbar

    public static let openOnWeb = "Open on the Web"
    public static let syncNow = "Sync Now"
    /// Label of the Folders | Recent switch in the toolbar ("Icon and Text", the customisation palette).
    public static let viewSwitchLabel = "View"
    public static let searchLabel = "Search"
    public static let syncNowHelp = "Sync the notebooks you chose now"
    public static let openOnWebHelp = "Open your notebooks on the rMirror website"
    public static let openRemarkableHelp = "Open the reMarkable app so new pages arrive"
    public static let viewSwitchHelp = "Show notebooks by folder or by most recent change"
    public static let searchHelp = "Search notebooks by name or folder"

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
    /// VoiceOver label of the footer's allowance bar.
    public static let allowanceBarLabel = "Pages used this month"

    // MARK: Footer

    /// Left of the footer: "8 notebooks syncing", "1 notebook syncing", "No notebooks syncing".
    public static func notebooksSyncing(_ count: Int) -> String {
        count <= 0 ? "No notebooks syncing" : "\(SharedCopy.notebooks(count)) syncing"
    }
    /// Right of the footer: "176 of 200 pages left this month · resets 1 January", or without the reset
    /// day when it is not known. `left` nil: "Unlimited pages".
    public static func footerAllowance(left: Int?, limit: Int, resetDay: String?) -> String {
        guard let left else { return "Unlimited pages" }
        let base = "\(left) of \(SharedCopy.pages(limit)) left this month"
        guard let resetDay else { return base }
        return "\(base) \u{00B7} resets \(resetDay)"
    }

    // MARK: Notices

    public static let dismiss = "Dismiss"
    /// "1 of 2": which of the waiting notices shows.
    public static func noticePosition(_ index: Int, of count: Int) -> String { "\(index) of \(count)" }
    public static let previousNotice = "Previous Notice"
    public static let nextNotice = "Next Notice"
    public static let tryAgain = "Try Again"
    public static let pausedTitle = "Uploads are paused"
    public static let pausedBody = "New pages are waiting to upload. Try again to continue."

    public static let signInProblemTitle = "Sign in again to keep syncing"
    public static let signInProblemBody = "Your sign-in has expired. New pages wait on this Mac until you sign in."
    public static let signIn = "Sign In…"

    public static let serverUnreachableTitle = "Can't reach the rMirror server"
    public static let serverUnreachableBody = "Your notebooks will sync when it's back."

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

    public static let searchPlaceholder = "Search notebooks"
    public static let clearSearch = "Clear Search"
    /// Heading for notebooks that are not in a folder.
    public static let topLevelGroup = "Notebooks"

    /// VoiceOver label of the toolbar's Folders | Recent switch.
    public static let viewPickerLabel = "Show notebooks"
    public static let viewFolders = "Folders"
    public static let viewRecent = "Recent"
    public static let expandAll = "Expand All"
    public static let collapseAll = "Collapse All"
    public static let showSyncedOnly = "Show Synced Only"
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

    /// VoiceOver label for a folder's checkbox: "Work, folder, 3 of 5 syncing". The outline itself says
    /// whether the folder is expanded or collapsed.
    public static func folderAccessibilityLabel(name: String, syncing: Int, total: Int) -> String {
        if total == 0 { return "\(name), folder, empty" }
        return "\(name), folder, \(folderSummary(syncing: syncing, total: total))"
    }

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

    /// VoiceOver label for a notebook's checkbox: "Meeting Notes, 12 pages, syncing".
    public static func rowAccessibilityLabel(name: String, pages: Int, syncing: Bool) -> String {
        "\(name), \(SharedCopy.pages(pages)), \(syncing ? Self.syncing : notSyncing)"
    }

    public static let rowAccessibilityHint = "Turns syncing on or off for this notebook"

    // MARK: Empty and loading states

    public static let loading = "Looking for your notebooks…"
    public static let emptyTitle = "No notebooks yet"
    public static let emptyBody = "Notebooks appear here once the reMarkable app on this Mac has them. Open the reMarkable app and let it finish syncing."
    public static func noMatches(_ query: String) -> String { "No notebooks match \u{201C}\(query)\u{201D}" }
    public static let noMatchesBody = "Check the spelling, or search for a folder name."

    // MARK: What a change means (the footer shows it for a few seconds after each sync it starts)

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

    /// The footer's line after a change started a sync: the summary, and on a second line the
    /// over-allowance note when the upload is more than the pages left. Nil when nothing was added.
    public static func changeMessage(_ diff: SelectionDiff, quota: QuotaInfo?) -> String? {
        guard !diff.added.isEmpty else { return nil }
        let summary = changeSummary(added: diff.added.count, removed: diff.removed.count, pagesToUpload: diff.pagesToUpload)
        guard NotebookList.exceedsAllowance(pages: diff.pagesToUpload, quota: quota),
              let remaining = NotebookList.remainingPages(quota) else { return summary }
        return summary + "\n" + overAllowance(remaining: remaining)
    }

    /// Subtitle while a change waits for the running sync to finish.
    public static let queuedChange = "Will sync your changes when the current sync finishes"
    /// Subtitle (and menu bar status) while a change could not be saved; it is tried again by itself.
    public static let changesNotSaved = "Changes not saved"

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

    /// Undo action names for `UndoManager.setActionName`: the system adds "Undo " and "Redo " itself,
    /// so the Edit menu reads `undoTick` / `undoUntick`.
    public static let tickActionName = "Sync Notebook"
    public static let untickActionName = "Stop Syncing"
    public static let undoTick = "Undo \(tickActionName)"
    public static let undoUntick = "Undo \(untickActionName)"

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
            openOnWeb, syncNow, viewSwitchLabel, searchLabel, dismiss, previousNotice, nextNotice, tryAgain,
            openRemarkable, syncThem(count: 1), syncThem(count: 12),
            notNow, clearSearch, viewFolders, viewRecent,
            expandAll, collapseAll, showSyncedOnly, showAllNotebooks, syncFolder, cancel, undoTick, undoUntick,
            tickActionName, untickActionName, syncAgain, keepRemoved, signIn,
        ]
    }

    /// Every string above, with representative arguments, for wording checks.
    public static var allStrings: [String] {
        [
            openOnWeb, viewSwitchLabel, searchLabel, syncNowHelp, openOnWebHelp, openRemarkableHelp, viewSwitchHelp,
            searchHelp, allowanceExhaustedTitle, allowanceUsedAccessibility(used: 24, limit: 200), allowanceBarLabel,
            notebooksSyncing(8), notebooksSyncing(1), notebooksSyncing(0),
            footerAllowance(left: 176, limit: 200, resetDay: "1 January"), footerAllowance(left: 1, limit: 1, resetDay: nil),
            footerAllowance(left: nil, limit: -1, resetDay: nil),
            dismiss, noticePosition(1, of: 2), previousNotice, nextNotice, tryAgain, pausedTitle, pausedBody,
            remarkableNotRunningTitle, remarkableNotRunningBody, openRemarkable,
            selectionNoticeTitle(count: 1), selectionNoticeTitle(count: 12),
            selectionNoticeBody(count: 1), selectionNoticeBody(count: 12), syncThem(count: 1), syncThem(count: 12), notNow, syncNow,
            searchPlaceholder, clearSearch, topLevelGroup,
            viewPickerLabel, viewFolders, viewRecent, expandAll, collapseAll,
            showSyncedOnly, noSyncedTitle, noSyncedBody, showAllNotebooks, listAccessibilityLabel,
            folderSummary(syncing: 3, total: 5), folderSummary(syncing: 4, total: 4), folderSummary(syncing: 0, total: 4), emptyFolder, tickFolder, untickFolder,
            folderAccessibilityLabel(name: "Work", syncing: 2, total: 5),
            folderAccessibilityLabel(name: "Home", syncing: 0, total: 3),
            folderAccessibilityLabel(name: "Templates", syncing: 0, total: 0),
            groupAccessibility(folder: "Work", count: 4),
            syncIndicator(.empty), syncIndicator(.notSynced(total: 12)),
            syncIndicator(.partly(synced: 4, total: 12)), syncIndicator(.complete(total: 12)),
            syncing, notSyncing,
            rowAccessibilityLabel(name: "Meeting Notes", pages: 12, syncing: true),
            rowAccessibilityLabel(name: "Quick Notes", pages: 1, syncing: false),
            rowAccessibilityHint,
            loading, emptyTitle, emptyBody, noMatches("garden"), noMatchesBody,
            changeSummary(added: 2, removed: 0, pagesToUpload: 31), changeSummary(added: 0, removed: 1, pagesToUpload: 0),
            changeSummary(added: 1, removed: 2, pagesToUpload: 1),
            overAllowance(remaining: 12), overAllowance(remaining: 1), overAllowance(remaining: 0),
            queuedChange, changesNotSaved, folderSheetTitle(name: "Work", pages: 31, remaining: 12),
            folderSheetTitle(name: "Home", pages: 1, remaining: 1), syncFolder, cancel, undoTick, undoUntick,
            tickActionName, untickActionName, signInProblemTitle, signInProblemBody, signIn,
            serverUnreachableTitle, serverUnreachableBody,
            syncingSubtitle(uploaded: 3, total: 12), syncingSubtitle(uploaded: 3, total: nil), syncingSubtitle(uploaded: 0, total: nil),
            uploadsPausedSubtitle, waitingForRemarkableSubtitle, syncedAgoSubtitle("2 minutes ago"), notSyncedYetSubtitle,
            deletedTitle, deletedBody, syncAgain, keepRemoved, deletedWhen("yesterday"),
            syncAgainUploads(pages: 12), syncAgainUploads(pages: 1), syncAgainUploads(pages: nil),
        ] + allowanceExhaustedLines(uploadsPaused: true, resetDay: "1 December")
          + allowanceExhaustedLines(uploadsPaused: true, resetDay: nil)
          + allowanceExhaustedLines(uploadsPaused: false, resetDay: "1 December")
    }
}
