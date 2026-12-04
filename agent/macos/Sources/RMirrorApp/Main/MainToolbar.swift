import AppKit
import Combine
import RMirrorKit

/// The main window's toolbar and title-bar subtitle, while the window shows the notebook list.
///
/// Items: the Folders | Recent switch, Sync Now, Open on the Web, Open reMarkable (only while the
/// reMarkable app is not running) and the search field (Edit › Find). The user can customise it in the
/// standard way; it starts as icons only, with labels in "Icon and Text". Every item is also in the menu
/// bar, and the actions are `MainCommands`', so the menu and the toolbar enable the same things.
@MainActor
final class MainToolbar: NSObject, NSToolbarDelegate {
    enum ID {
        static let viewSwitch = NSToolbarItem.Identifier("viewSwitch")
        static let syncNow = NSToolbarItem.Identifier("syncNow")
        static let openOnWeb = NSToolbarItem.Identifier("openOnWeb")
        static let openRemarkable = NSToolbarItem.Identifier("openRemarkable")
        static let search = NSToolbarItem.Identifier("search")
    }

    static let toolbarIdentifier = "io.rmirror.main.toolbar"

    private let store: AppStore
    private let commands: MainCommands
    /// Off for screenshots and tests: the user's own arrangement is neither read nor written.
    private let autosaves: Bool
    private let now: () -> Date
    private weak var window: NSWindow?
    private var cancellables: Set<AnyCancellable> = []
    private var browserCancellables: Set<AnyCancellable> = []
    private var subtitleTimer: Timer?

    /// The items currently made, for the switch's state and the search field. Weak: a customisation may drop them.
    private weak var viewSwitch: NSToolbarItemGroup?
    private weak var searchItem: NSSearchToolbarItem?

    init(store: AppStore, commands: MainCommands, autosaves: Bool = true, now: @escaping () -> Date = Date.init) {
        self.store = store
        self.commands = commands
        self.autosaves = autosaves
        self.now = now
        super.init()
    }

    // MARK: Installing

    /// Gives the window its toolbar and live subtitle. Does nothing if it already has them.
    func install(in window: NSWindow) {
        guard window.toolbar?.identifier != Self.toolbarIdentifier else { return }
        self.window = window
        let toolbar = NSToolbar(identifier: Self.toolbarIdentifier)
        toolbar.delegate = self
        toolbar.allowsUserCustomization = true
        // The default first, so a saved "Icon and Text" choice wins when the saved arrangement is read.
        toolbar.displayMode = .iconOnly
        toolbar.autosavesConfiguration = autosaves
        window.toolbar = toolbar
        window.toolbarStyle = .unified
        window.titleVisibility = .visible

        commands.browserChanged = { [weak self] in self?.bindBrowser() }
        bindBrowser()

        // @Published sends before the value is stored: read the store on the next turn of the run loop.
        Publishers.Merge4(
            store.$state.map { _ in () }.eraseToAnyPublisher(),
            store.$remarkableAppRunning.map { _ in () }.eraseToAnyPublisher(),
            store.$remarkableAppInstalled.map { _ in () }.eraseToAnyPublisher(),
            commands.committer.$phase.map { _ in () }.eraseToAnyPublisher()
        )
        .receive(on: DispatchQueue.main)
        .sink { [weak self] in self?.refresh() }
        .store(in: &cancellables)

        // "Synced 2 minutes ago" stays true while nothing else changes.
        subtitleTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.refreshSubtitle() }
        }
        refresh()
    }

    /// Takes the toolbar and subtitle away (the window shows an onboarding page).
    func remove(from window: NSWindow) {
        guard window.toolbar?.identifier == Self.toolbarIdentifier else { return }
        window.toolbar = nil
        window.subtitle = ""
        cancellables = []
        browserCancellables = []
        subtitleTimer?.invalidate()
        subtitleTimer = nil
        commands.browserChanged = nil
        commands.browser?.focusSearch = nil
    }

    // MARK: Following the store and the list

    private func refresh() {
        refreshSubtitle()
        updateOpenRemarkableItem()
        window?.toolbar?.validateVisibleItems()
    }

    func refreshSubtitle() {
        guard let window else { return }
        let subtitle = StatusLine.subtitle(state: store.state, remarkableRunning: !store.showsRemarkableAppWarning,
                                           committerPhase: commands.committer.phase, now: now())
        if window.subtitle != subtitle { window.subtitle = subtitle }
    }

    /// The list (re)registered: follow its view and search, and give it the way to the search field.
    private func bindBrowser() {
        browserCancellables = []
        guard let browser = commands.browser else { return }
        browser.focusSearch = { [weak self] in self?.focusSearch() }
        // Ticks are undone with the window's own undo manager (Edit › Undo reaches it through the responder chain).
        if let undoManager = window?.undoManager { browser.undoManager = undoManager }
        browser.$view
            .sink { [weak self] view in self?.viewSwitch?.selectedIndex = view == .recent ? 1 : 0 }
            .store(in: &browserCancellables)
        // The list can clear the search itself ("Clear Search" when nothing matches).
        browser.$query
            .sink { [weak self] query in
                guard let field = self?.searchItem?.searchField, field.stringValue != query else { return }
                field.stringValue = query
            }
            .store(in: &browserCancellables)
    }

    /// Edit › Find: shows the toolbar if hidden and puts the keyboard in the search field.
    private func focusSearch() {
        guard let toolbar = window?.toolbar else { return }
        if !toolbar.isVisible { toolbar.isVisible = true }
        guard let searchItem, toolbar.items.contains(searchItem) else { return }
        searchItem.beginSearchInteraction()
    }

    /// "Open reMarkable" is in the toolbar exactly while the reMarkable app is not running.
    private func updateOpenRemarkableItem() {
        guard let toolbar = window?.toolbar else { return }
        let index = toolbar.items.firstIndex { $0.itemIdentifier == ID.openRemarkable }
        let wanted = commands.offersOpenRemarkable
        if wanted, index == nil {
            toolbar.insertItem(withItemIdentifier: ID.openRemarkable, at: Self.openRemarkableIndex(in: toolbar.items))
        } else if !wanted, let index {
            toolbar.removeItem(at: index)
        }
    }

    /// After Open on the Web if it is there, else before the search field, else at the end.
    static func openRemarkableIndex(in items: [NSToolbarItem]) -> Int {
        if let web = items.firstIndex(where: { $0.itemIdentifier == ID.openOnWeb }) { return web + 1 }
        if let search = items.firstIndex(where: { $0.itemIdentifier == ID.search }) { return search }
        return items.count
    }

    @objc private func searchChanged(_ sender: NSSearchField) {
        guard let browser = commands.browser, browser.query != sender.stringValue else { return }
        browser.query = sender.stringValue
    }

    // MARK: NSToolbarDelegate

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [ID.viewSwitch, .flexibleSpace, ID.syncNow, ID.openOnWeb, ID.search]
    }

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [ID.viewSwitch, ID.syncNow, ID.openOnWeb, ID.openRemarkable, ID.search, .space, .flexibleSpace]
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier identifier: NSToolbarItem.Identifier,
                 willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        switch identifier {
        case ID.viewSwitch:
            let group = NSToolbarItemGroup(
                itemIdentifier: identifier, titles: [MainCopy.viewFolders, MainCopy.viewRecent],
                selectionMode: .selectOne, labels: [MainCopy.viewFolders, MainCopy.viewRecent],
                target: commands, action: #selector(MainCommands.chooseView(_:)))
            group.label = MainCopy.viewSwitchLabel
            group.paletteLabel = MainCopy.viewSwitchLabel
            group.toolTip = MainCopy.viewSwitchHelp
            group.selectedIndex = commands.browser?.view == .recent ? 1 : 0
            if flag { viewSwitch = group }
            return group
        case ID.syncNow:
            return button(identifier, label: MainCopy.syncNow, help: MainCopy.syncNowHelp,
                          symbol: "arrow.triangle.2.circlepath", action: #selector(MainCommands.syncNow(_:)))
        case ID.openOnWeb:
            return button(identifier, label: MainCopy.openOnWeb, help: MainCopy.openOnWebHelp,
                          symbol: "globe", action: #selector(MainCommands.openOnWeb(_:)))
        case ID.openRemarkable:
            return button(identifier, label: MainCopy.openRemarkable, help: MainCopy.openRemarkableHelp,
                          symbol: "arrow.up.forward.app", action: #selector(MainCommands.openRemarkable(_:)))
        case ID.search:
            let item = NSSearchToolbarItem(itemIdentifier: identifier)
            item.label = MainCopy.searchLabel
            item.paletteLabel = MainCopy.searchLabel
            item.toolTip = MainCopy.searchHelp
            item.preferredWidthForSearchField = 220
            item.searchField.placeholderString = MainCopy.searchPlaceholder
            item.searchField.target = self
            item.searchField.action = #selector(searchChanged(_:))
            item.searchField.stringValue = commands.browser?.query ?? ""
            if flag { searchItem = item }
            return item
        default:
            return nil
        }
    }

    private func button(_ identifier: NSToolbarItem.Identifier, label: String, help: String, symbol: String,
                        action: Selector) -> NSToolbarItem {
        let item = NSToolbarItem(itemIdentifier: identifier)
        item.label = label
        item.paletteLabel = label
        item.toolTip = help
        item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
        item.isBordered = true
        item.target = commands
        item.action = action
        return item
    }
}
