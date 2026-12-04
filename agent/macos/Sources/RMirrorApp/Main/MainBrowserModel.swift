import RMirrorKit
import SwiftUI

/// Screenshot renderer only: how the list starts, instead of what was remembered.
struct MainListPreview {
    var view: NotebookListView = .folders
    var syncedOnly = false
    /// nil: the first-run default (top-level folders with a ticked notebook).
    var open: Set<String>?
    var query = ""
    /// The row shown selected.
    var selected: TreeItem?
}

/// The notices the user dismissed, kept for the app's life by `MainCommands` (one list model lives only
/// as long as the stage stays `.ready`). Cleared when the account or the server changes.
@MainActor
final class NoticeDismissals {
    private(set) var keys: Set<String> = []
    private var account: String?

    func dismiss(_ key: String) { keys.insert(key) }

    /// Returns true when `key` is another account or server than before (the dismissals were cleared).
    func accountChanged(to key: String) -> Bool {
        guard key != account else { return false }
        account = key
        keys = []
        return true
    }
}

/// The notebook list's local state: the view, the search, which folders are open, the outline shown, the
/// ticked notebooks and the notices the user dismissed. The tree is built once per notebook reload; the
/// outline is rebuilt only when the view, the search or the data change (and, with "Synced only", the
/// ticks); opening and closing folders never rebuilds it. Folder tick counts are worked out once per
/// selection change.
///
/// A tick takes effect at once: `toggle` changes `selection`, registers the change with the window's
/// undo manager and hands it to the `SelectionCommitter`, which sends it to the core.
@MainActor
final class MainBrowserModel: ObservableObject {
    @Published var query = "" {
        didSet {
            guard query != oldValue else { return }
            searchOpen = tree.searchExpanded(query)
            rebuildOutline()
        }
    }
    @Published private(set) var view: NotebookListView
    @Published private(set) var syncedOnly: Bool
    /// Folders open in the outline (remembered); a search opens its own set, `searchOpen`.
    @Published private(set) var open: Set<String> = []
    /// Folders a search opened: every folder above a match, until the user closes one.
    @Published private(set) var searchOpen: Set<String> = []
    @Published private(set) var outline = NotebookOutline()
    /// The ticked notebooks as the user sees them. Each change goes to the committer at once; while one
    /// is unsent or failed, reloads keep it instead of the core's older selection.
    @Published private(set) var selection: Set<String> = []
    /// Ticked notebooks below each folder, for the folder checkboxes and "2 of 5 syncing".
    @Published private(set) var folderCounts: [String: Int] = [:]
    /// The outline's selected row.
    @Published var selectedRow: TreeItem?
    /// A folder tick that would upload more pages than are left this month: the sheet asks first.
    @Published var folderSyncRequest: FolderSyncRequest?
    /// `MainNoticeKind.dismissalKey` of the notices the user dismissed. In memory only (`dismissals`, which
    /// outlives this model), and cleared when the account or the server changes (`accountChanged(to:)`).
    @Published private(set) var dismissedNotices: Set<String> = []
    /// Where dismissed notices are kept for the app's life (`MainCommands.noticeDismissals`), so a new
    /// list after a stage round trip does not bring them back.
    var dismissals = NoticeDismissals() {
        didSet { if dismissedNotices != dismissals.keys { dismissedNotices = dismissals.keys } }
    }

    /// Set by the toolbar: moves the keyboard to its search field (Edit › Find). Nil while the toolbar
    /// has no search field.
    var focusSearch: (() -> Void)?
    /// Sends tick changes to the core. Nil in screenshots: ticks then change only the list.
    var committer: SelectionCommitter?
    /// The window's undo manager (Edit › Undo).
    weak var undoManager: UndoManager?
    /// This month's allowance, for the folder sheet.
    var quota: QuotaInfo?

    private(set) var tree = NotebookTree.empty
    private(set) var notebooks: [NotebookEntry] = []
    private(set) var saved: Set<String> = []
    /// Page count per notebook, for "Sync again" on notebooks removed on the web.
    private(set) var pageCounts: [String: Int] = [:]
    /// The clock for "3 days ago" (fixed in screenshots).
    let now: () -> Date

    private var folders: [FolderEntry] = []
    private var expandable: Set<String> = []
    /// Notebooks on screen: the search results or the Recent list, else every notebook.
    private var visibleNotebookIDs: [String] = []
    /// The notebooks a search shows, nil when not searching the outline. Folder checkboxes and folder
    /// ticks then count only these.
    private var searchVisible: Set<String>?
    /// "Synced only": rows that were on screen when something was ticked here (see `RecentList`).
    private var kept: Set<String> = []
    private var rememberedOpen: Set<String>?
    private var openIsSet = false
    private let defaults: UserDefaults?
    private var pendingSelection: TreeItem?

    /// - Parameter defaults: where the view, filter and open folders are remembered; nil remembers nothing.
    init(defaults: UserDefaults? = .standard, preview: MainListPreview? = nil, now: @escaping () -> Date = Date.init) {
        self.defaults = defaults
        self.now = now
        if let preview {
            view = preview.view
            syncedOnly = preview.syncedOnly
            rememberedOpen = preview.open
            query = preview.query
            pendingSelection = preview.selected
        } else {
            let prefs = defaults.map(NotebookListPreferences.load(from:)) ?? NotebookListPreferences()
            view = prefs.view
            syncedOnly = prefs.syncedOnly
            rememberedOpen = prefs.open
        }
    }

    var hasNotebooks: Bool { !notebooks.isEmpty }
    var isSearching: Bool { !NotebookList.searchTerms(query).isEmpty }
    /// The whole outline, with the remembered open folders (not search results or recent notebooks).
    var showsTree: Bool { view == .folders && !isSearching }
    /// Which folders are open in the list as shown: the remembered ones, or a search's own.
    var expanded: Set<String> { showsTree ? open : searchOpen }
    /// The Recent view's flat list, whose rows also show the folder path.
    var isFlat: Bool { view == .recent }
    /// A change is waiting, in flight, queued behind a running sync, or failed: the list shows it (the
    /// committer's `latest`, which outlives this model), not what the core has.
    private var unsentSelection: Set<String>? {
        guard let committer, committer.phase != .idle else { return nil }
        return Set(committer.latest)
    }

    /// Call whenever the store's notebooks or folders change. Keeps a change the core does not have yet,
    /// dropping notebooks that disappeared.
    func update(_ newNotebooks: [NotebookEntry], folders newFolders: [FolderEntry]) {
        guard newNotebooks != notebooks || newFolders != folders else { return }
        let unsent = unsentSelection
        notebooks = newNotebooks
        folders = newFolders
        tree = NotebookTree(folders: newFolders, notebooks: newNotebooks)
        expandable = tree.expandableFolderIDs
        saved = NotebookList.savedSelection(newNotebooks)
        selection = unsent.map { NotebookList.reconciling(draft: $0, with: newNotebooks) } ?? saved
        pageCounts = Dictionary(newNotebooks.map { ($0.uuid, $0.pageCount) }, uniquingKeysWith: { first, _ in first })
        kept = []
        settleOpenFolders()
        if isSearching { searchOpen = tree.searchExpanded(query) }
        folderCounts = tree.selectedCounts(selection)
        rebuildOutline()
        if let pendingSelection, !outline.isEmpty {
            selectedRow = pendingSelection
            self.pendingSelection = nil
        }
    }

    // MARK: Ticks

    func isSelected(_ uuid: String) -> Bool { selection.contains(uuid) }
    func isSaved(_ uuid: String) -> Bool { saved.contains(uuid) }
    /// A folder's checkbox; while searching it counts only the notebooks shown.
    func checkState(_ folderID: String) -> TriState {
        guard let searchVisible else { return tree.tickState(folderID, counts: folderCounts) }
        return tree.checkState(for: folderID, selected: selection, visible: searchVisible)
    }

    /// Ticked and all notebooks below a folder ("3 of 5 syncing"); while searching only those shown.
    func folderCounts(_ folderID: String) -> (syncing: Int, total: Int) {
        guard let searchVisible else {
            return (folderCounts[folderID] ?? 0, tree.folders[folderID]?.totalNotebooks ?? 0)
        }
        let shown = tree.notebookIDs(under: folderID).filter(searchVisible.contains)
        return (shown.filter(selection.contains).count, shown.count)
    }

    /// A checkbox was clicked (or Space pressed on a row): the change takes effect at once. A folder
    /// whose newly ticked notebooks would upload more pages than are left this month asks first.
    func toggle(_ item: TreeItem) {
        keepRowsOnScreen()
        switch item {
        case .notebook(let id):
            apply(NotebookList.toggling(id, in: selection))
        case .folder(let id):
            let next = tree.togglingFolder(id, in: selection, visible: searchVisible)
            if let request = folderRequestIfOverAllowance(id, next) {
                folderSyncRequest = request
                return
            }
            apply(next, folderID: id)
        }
    }

    /// A folder change that would upload more pages than are left this month: the sheet's question.
    private func folderRequestIfOverAllowance(_ folderID: String, _ next: Set<String>,
                                              actionName: String? = nil, isUndoOrRedo: Bool = false) -> FolderSyncRequest? {
        let pages = newPages(next)
        guard pages > 0, NotebookList.exceedsAllowance(pages: pages, quota: quota),
              let remaining = NotebookList.remainingPages(quota) else { return nil }
        return FolderSyncRequest(folderID: folderID, folderName: tree.folders[folderID]?.name ?? "",
                                 pages: pages, remaining: remaining,
                                 selection: isUndoOrRedo ? next : nil, actionName: actionName)
    }

    /// "Sync Folder" in the sheet.
    func confirmFolderSync() {
        guard let request = folderSyncRequest else { return }
        folderSyncRequest = nil
        keepRowsOnScreen()
        if let earlier = request.selection {
            apply(NotebookList.reconciling(draft: earlier, with: notebooks), actionName: request.actionName,
                  folderID: request.folderID)
        } else {
            apply(tree.togglingFolder(request.folderID, in: selection, visible: searchVisible), folderID: request.folderID)
        }
    }

    func cancelFolderSync() { folderSyncRequest = nil }

    /// "Sync Them" in the notice after a catch-up: ticks these notebooks at once, as if ticked by hand.
    func tick(_ uuids: [String]) {
        guard !uuids.isEmpty else { return }
        keepRowsOnScreen()
        apply(NotebookList.selectingAll(uuids, in: selection))
    }

    // MARK: Notices

    func dismissNotice(_ kind: MainNoticeKind) {
        dismissals.dismiss(kind.dismissalKey)
        dismissedNotices = dismissals.keys
    }

    /// The signed-in account and the server, as one value (`accountKey(_:)`). When it changes, the
    /// dismissed notices come back: "already online" means something new for another account. Nil (the
    /// core has not answered, as during a restart) is no change.
    func accountChanged(to key: String?) {
        guard let key, dismissals.accountChanged(to: key) else { return }
        if dismissedNotices != dismissals.keys { dismissedNotices = dismissals.keys }
    }

    /// Who is signed in, and where: nil while the core has not answered.
    static func accountKey(_ state: AppState?) -> String? {
        guard let state else { return nil }
        return state.environment.apiURL + "\n" + (state.auth.email ?? "")
    }

    // MARK: View, filter and folders

    func setView(_ next: NotebookListView) {
        guard next != view else { return }
        view = next
        kept = []
        savePreferences()
        rebuildOutline()
    }

    func setSyncedOnly(_ next: Bool) {
        guard next != syncedOnly else { return }
        syncedOnly = next
        kept = []
        savePreferences()
        rebuildOutline()
    }

    /// The outline opened or closed folders: remembered in the outline, kept for the search only while searching.
    func setExpanded(_ next: Set<String>) {
        if showsTree { setOpen(next) } else if next != searchOpen { searchOpen = next }
    }
    /// The whole outline only; a search opens its own folders (the menu items are disabled then too).
    func expandAll() { if showsTree { setOpen(expandable) } }
    func collapseAll() { if showsTree { setOpen([]) } }
    var canExpandAll: Bool { !expandable.isSubset(of: open) }
    var canCollapseAll: Bool { !open.isEmpty }

    // MARK: Private

    /// Pages the newly ticked notebooks in `next` would upload.
    private func newPages(_ next: Set<String>) -> Int {
        next.subtracting(selection).reduce(0) { total, id in
            total + (tree.notebooks[id].map(NotebookList.pagesToUpload) ?? 0)
        }
    }

    /// Shows `next`, makes it undoable and sends it. Undo and Redo come back here, so they are sent too.
    /// `folderID`: the change was a folder's, so undoing or redoing it asks first like the folder did.
    private func apply(_ next: Set<String>, actionName: String? = nil, folderID: String? = nil) {
        let previous = selection
        guard next != previous else { return }
        let name = actionName ?? (next.isSubset(of: previous) ? MainCopy.untickActionName : MainCopy.tickActionName)
        setSelection(next)
        if let undoManager {
            undoManager.registerUndo(withTarget: self) { model in
                MainActor.assumeIsolated { model.restore(previous, actionName: name, folderID: folderID) }
            }
            undoManager.setActionName(name)
        }
        committer?.change(to: NotebookList.orderedSelection(notebooks, draft: next), saved: saved)
    }

    /// Undo or Redo: back to an earlier selection, keeping the original action's name for the other
    /// direction. A folder's change that would now upload more pages than are left asks first (Cancel
    /// leaves the ticks as they are; the step is then gone from the undo history).
    private func restore(_ earlier: Set<String>, actionName: String, folderID: String?) {
        keepRowsOnScreen()
        let target = NotebookList.reconciling(draft: earlier, with: notebooks)
        if let folderID,
           let request = folderRequestIfOverAllowance(folderID, target, actionName: actionName, isUndoOrRedo: true) {
            folderSyncRequest = request
            return
        }
        apply(target, actionName: actionName, folderID: folderID)
    }

    private func setSelection(_ next: Set<String>) {
        guard next != selection else { return }
        selection = next
        folderCounts = tree.selectedCounts(next)
        if view == .recent && syncedOnly { rebuildOutline() }
    }

    /// "Synced only": nothing on screen disappears because of a tick made here.
    private func keepRowsOnScreen() {
        guard view == .recent && syncedOnly else { return }
        kept.formUnion(visibleNotebookIDs)
    }

    private func setOpen(_ next: Set<String>) {
        guard next != open else { return }
        open = next
        savePreferences()
    }

    /// First load: the remembered folders (pruned), or the first-run default. Later loads: prune.
    private func settleOpenFolders() {
        guard !tree.isEmpty else { return }
        let next: Set<String>
        if openIsSet {
            next = tree.pruned(open: open)
        } else {
            openIsSet = true
            next = rememberedOpen.map(tree.pruned(open:)) ?? tree.defaultOpen(selected: saved)
        }
        open = next
        if next != rememberedOpen {
            rememberedOpen = next
            savePreferences()
        }
    }

    private func savePreferences() {
        guard let defaults else { return }
        NotebookListPreferences(view: view, syncedOnly: syncedOnly, open: openIsSet ? open : rememberedOpen)
            .save(to: defaults)
    }

    private func rebuildOutline() {
        let next: NotebookOutline
        switch (view, isSearching) {
        case (.folders, false):
            next = tree.outline()
            visibleNotebookIDs = tree.notebookOrder
            searchVisible = nil
        case (.folders, true):
            let ids = tree.searchResults(query)
            let shown = Set(ids)
            next = tree.outline(only: shown)
            visibleNotebookIDs = ids
            searchVisible = shown
        case (.recent, _):
            let ids = RecentList.visible(tree, query: query, syncedOnly: syncedOnly, saved: saved, draft: selection, kept: kept)
            next = .flat(ids)
            visibleNotebookIDs = ids
            searchVisible = nil
        }
        if next != outline { outline = next }
    }
}
