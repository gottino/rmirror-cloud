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

/// The notebook list's local state: the view, the search, which folders are open, the outline shown and
/// the selection being edited. The tree is built once per notebook reload; the outline is rebuilt only
/// when the view, the search or the data change (and, with "Synced only", the ticks); opening and
/// closing folders never rebuilds it. Folder tick counts are worked out once per selection change.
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
    /// The selection as the user is editing it. Sent to the core only on "Save" / "Save and sync".
    @Published private(set) var draft: Set<String> = []
    @Published private(set) var diff = SelectionDiff()
    /// Ticked notebooks below each folder, for the folder checkboxes and "2 of 5 selected".
    @Published private(set) var folderCounts: [String: Int] = [:]
    /// The outline's selected row.
    @Published var selectedRow: TreeItem?
    /// The outline has the keyboard: Return then does not reach the footer's default button.
    @Published var listHasKeyboard = false
    @Published private(set) var allVisibleSelected = true
    @Published private(set) var noVisibleSelected = true

    /// Set by the main view: moves the keyboard to the search field (Edit › Find).
    var focusSearch: (() -> Void)?

    private(set) var tree = NotebookTree.empty
    private(set) var notebooks: [NotebookEntry] = []
    private(set) var saved: Set<String> = []
    /// Page count per notebook, for "Sync again" on notebooks removed on the web.
    private(set) var pageCounts: [String: Int] = [:]
    /// The clock for "3 days ago" (fixed in screenshots).
    let now: () -> Date

    private var folders: [FolderEntry] = []
    private var expandable: Set<String> = []
    /// Notebooks "Select all" / "Select none" act on: the search results or the Recent list, else every notebook.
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
    /// The draft in list order, for sending to the core.
    var selectionToSave: [String] { NotebookList.orderedSelection(notebooks, draft: draft) }

    /// Call whenever the store's notebooks or folders change. Keeps an unsaved edit, dropping notebooks that disappeared.
    func update(_ newNotebooks: [NotebookEntry], folders newFolders: [FolderEntry]) {
        guard newNotebooks != notebooks || newFolders != folders else { return }
        let hadEdits = !diff.isEmpty
        notebooks = newNotebooks
        folders = newFolders
        tree = NotebookTree(folders: newFolders, notebooks: newNotebooks)
        expandable = tree.expandableFolderIDs
        saved = NotebookList.savedSelection(newNotebooks)
        draft = hadEdits ? NotebookList.reconciling(draft: draft, with: newNotebooks) : saved
        pageCounts = Dictionary(newNotebooks.map { ($0.uuid, $0.pageCount) }, uniquingKeysWith: { first, _ in first })
        kept = []
        settleOpenFolders()
        if isSearching { searchOpen = tree.searchExpanded(query) }
        folderCounts = tree.selectedCounts(draft)
        rebuildOutline()
        recomputeDiff()
        if let pendingSelection, !outline.isEmpty {
            selectedRow = pendingSelection
            self.pendingSelection = nil
        }
    }

    // MARK: Ticks

    func isSelected(_ uuid: String) -> Bool { draft.contains(uuid) }
    func isSaved(_ uuid: String) -> Bool { saved.contains(uuid) }
    /// A folder's checkbox; while searching it counts only the notebooks shown.
    func checkState(_ folderID: String) -> TriState {
        guard let searchVisible else { return tree.tickState(folderID, counts: folderCounts) }
        return tree.checkState(for: folderID, selected: draft, visible: searchVisible)
    }

    /// Ticked and all notebooks below a folder ("3 of 5 syncing"); while searching only those shown.
    func folderCounts(_ folderID: String) -> (syncing: Int, total: Int) {
        guard let searchVisible else {
            return (folderCounts[folderID] ?? 0, tree.folders[folderID]?.totalNotebooks ?? 0)
        }
        let shown = tree.notebookIDs(under: folderID).filter(searchVisible.contains)
        return (shown.filter(draft.contains).count, shown.count)
    }

    func toggle(_ item: TreeItem) {
        keepRowsOnScreen()
        switch item {
        case .notebook(let id): setDraft(NotebookList.toggling(id, in: draft))
        case .folder(let id): setDraft(tree.togglingFolder(id, in: draft, visible: searchVisible))
        }
    }

    func selectAllVisible() {
        keepRowsOnScreen()
        setDraft(NotebookList.selectingAll(visibleNotebookIDs, in: draft))
    }

    func selectNoneVisible() {
        keepRowsOnScreen()
        setDraft(NotebookList.selectingNone(visibleNotebookIDs, in: draft))
    }

    /// Ticks these notebooks in the draft, as if the user had ticked each one ("Tick them" in the notice
    /// after a catch-up). Nothing is saved or uploaded until "Save and sync".
    func tick(_ uuids: [String]) {
        guard !uuids.isEmpty else { return }
        keepRowsOnScreen()
        setDraft(NotebookList.selectingAll(uuids, in: draft))
    }

    func cancel() { setDraft(saved) }
    /// Screenshot renderer only: start with a pending change so the footer shows.
    func replaceDraft(_ next: Set<String>) { setDraft(NotebookList.reconciling(draft: next, with: notebooks)) }

    /// After a successful save: treat the draft as saved until the reloaded notebooks confirm it.
    func markSaved() {
        saved = draft
        recomputeDiff()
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

    private func setDraft(_ next: Set<String>) {
        guard next != draft else { return }
        draft = next
        folderCounts = tree.selectedCounts(next)
        if view == .recent && syncedOnly { rebuildOutline() } else { recomputeVisibleFlags() }
        recomputeDiff()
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
            let ids = RecentList.visible(tree, query: query, syncedOnly: syncedOnly, saved: saved, draft: draft, kept: kept)
            next = .flat(ids)
            visibleNotebookIDs = ids
            searchVisible = nil
        }
        if next != outline { outline = next }
        recomputeVisibleFlags()
    }

    private func recomputeVisibleFlags() {
        let all = visibleNotebookIDs.allSatisfy(draft.contains)
        let none = !visibleNotebookIDs.contains(where: draft.contains)
        if all != allVisibleSelected { allVisibleSelected = all }
        if none != noVisibleSelected { noVisibleSelected = none }
    }

    private func recomputeDiff() {
        let next = NotebookList.diff(notebooks, saved: saved, draft: draft)
        if next != diff { diff = next }
    }
}
