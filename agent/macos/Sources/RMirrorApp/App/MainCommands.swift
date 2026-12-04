import AppKit
import Combine
import RMirrorKit
import SwiftUI

/// The actions behind the menu bar's File and View menus and the main window's toolbar, and the check
/// that decides which of them are available. The main window's list (`MainBrowserModel`) registers
/// itself while it is on screen, so the list commands are disabled whenever the window shows another
/// screen or is closed.
///
/// Also owns the app's one `SelectionCommitter`, so a tick change outlives the window (it is sent, or
/// saved at quit, even after the window closes) and every stage round trip, and the dismissed notices.
@MainActor
final class MainCommands: NSObject, NSMenuItemValidation, NSToolbarItemValidation {
    /// Where "rMirror Help" goes. The app has no help site of its own, so this is the support address
    /// the dashboard and the legal pages already give.
    static let helpURL = SupportMail.url(version: nil)

    private let store: AppStore
    private let open: (URL) -> Void
    weak var browser: MainBrowserModel? {
        didSet { if browser !== oldValue { browserChanged?() } }
    }
    /// Called when the list registers or goes away (the toolbar follows its view and search).
    var browserChanged: (() -> Void)?

    /// Sends the main window's tick changes to the core. Its `latest` is what the list shows while a
    /// change is unsent, so the change survives the list being rebuilt.
    let committer: SelectionCommitter
    /// The notices dismissed in the main window, kept while the list is rebuilt.
    let noticeDismissals = NoticeDismissals()
    /// What each change that started a sync means ("2 notebooks added · 31 pages to upload"), sent once
    /// the core accepted it. The footer shows it for a few seconds.
    let committedChanges = PassthroughSubject<String, Never>()
    private var cancellables: Set<AnyCancellable> = []

    /// - Parameter committer: nil makes the real one, which sends through `store.commit`.
    init(store: AppStore, open: @escaping (URL) -> Void = { NSWorkspace.shared.open($0) },
         committer: SelectionCommitter? = nil) {
        self.store = store
        self.open = open
        let changes = committedChanges
        self.committer = committer ?? SelectionCommitter(canRetry: { @MainActor [weak store] in store?.stage == .ready }) { @MainActor [weak store] kind in
            guard let store else { return .failed(.coreUnreachable) }
            let message = Self.changeMessage(for: kind, store: store)
            let outcome = await store.commit(kind)
            if outcome == .done, let message { changes.send(message) }
            return outcome
        }
        super.init()
        // A queued change goes out as soon as the running sync finishes.
        store.syncFinished
            .sink { [weak self] in self?.committer.syncFinished() }
            .store(in: &cancellables)
        // Ticks left unsynced at the last quit go out once the core is ready with its notebooks.
        store.$notebooks
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                guard let self else { return }
                self.store.replayUnsyncedAdds(through: self.committer)
            }
            .store(in: &cancellables)
    }

    /// Quitting: removals are saved now; ticks that add notebooks are kept and synced at the next launch.
    func flushForQuit() async {
        store.rememberSyncOwedIfRunning()
        store.rememberUnsyncedAdds(await committer.flushForQuit())
    }

    /// The footer line for a change, worked out from the notebooks as the core has them before it is sent.
    private static func changeMessage(for kind: CommitKind, store: AppStore) -> String? {
        guard case .sync(let uuids) = kind else { return nil }
        let notebooks = store.notebooks
        let diff = NotebookList.diff(notebooks, saved: NotebookList.savedSelection(notebooks), draft: Set(uuids))
        return MainCopy.changeMessage(diff, quota: store.state?.quota)
    }

    static func dashboardURL(_ state: AppState?) -> URL? {
        SafeURL.dashboardURL(base: state?.environment.dashboardURL)
    }

    /// The toolbar's "Open reMarkable" shows while the reMarkable app is not running (and is installed).
    var offersOpenRemarkable: Bool {
        store.stage == .ready && !store.remarkableAppRunning && store.remarkableAppInstalled
    }

    // MARK: File

    @objc func syncNow(_ sender: Any?) {
        Task { await store.syncNow() }
    }

    @objc func openOnWeb(_ sender: Any?) {
        if let url = Self.dashboardURL(store.state) { open(url) }
    }

    @objc func openRemarkable(_ sender: Any?) { store.openRemarkableApp() }

    /// The menu bar's "Resume Syncing": try again after uploads were paused for sign-in or the allowance.
    @objc func resumeSync(_ sender: Any?) {
        Task { await store.resumeSync() }
    }

    // MARK: View

    @objc func showFolders(_ sender: Any?) { browser?.setView(.folders) }
    @objc func showRecent(_ sender: Any?) { browser?.setView(.recent) }
    /// The toolbar's Folders | Recent switch.
    @objc func chooseView(_ sender: Any?) {
        guard let group = sender as? NSToolbarItemGroup else { return }
        browser?.setView(group.selectedIndex == 1 ? .recent : .folders)
    }
    @objc func toggleSyncedOnly(_ sender: Any?) {
        guard let browser else { return }
        browser.setSyncedOnly(!browser.syncedOnly)
    }
    @objc func expandAll(_ sender: Any?) { browser?.expandAll() }
    @objc func collapseAll(_ sender: Any?) { browser?.collapseAll() }

    // MARK: Edit and Help

    @objc func focusSearch(_ sender: Any?) { browser?.focusSearch?() }
    @objc func openHelp(_ sender: Any?) { open(Self.helpURL) }

    // MARK: Validation

    func validateToolbarItem(_ item: NSToolbarItem) -> Bool { isEnabled(item.action) }

    /// Availability shared by the menu bar and the toolbar.
    func isEnabled(_ action: Selector?) -> Bool {
        switch action {
        case #selector(syncNow(_:)):
            return store.stage == .ready && store.state?.sync.state != .running && !store.isStartingSync
        case #selector(openOnWeb(_:)):
            return Self.dashboardURL(store.state) != nil
        case #selector(openRemarkable(_:)):
            return offersOpenRemarkable
        case #selector(resumeSync(_:)):
            return MenuBarState.offersResume(pausedReason: store.state?.queue.pausedReason)
        case #selector(showFolders(_:)), #selector(showRecent(_:)), #selector(toggleSyncedOnly(_:)),
             #selector(chooseView(_:)):
            return browser != nil
        case #selector(expandAll(_:)):
            guard let browser else { return false }
            return browser.showsTree && browser.canExpandAll
        case #selector(collapseAll(_:)):
            guard let browser else { return false }
            return browser.showsTree && browser.canCollapseAll
        case #selector(focusSearch(_:)):
            return browser?.focusSearch != nil
        default:
            return true
        }
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(showFolders(_:)):
            item.state = browser?.view == .folders ? .on : .off
        case #selector(showRecent(_:)):
            item.state = browser?.view == .recent ? .on : .off
        case #selector(toggleSyncedOnly(_:)):
            item.state = browser?.syncedOnly == true ? .on : .off
        default:
            break
        }
        return isEnabled(item.action)
    }
}

private struct MainCommandsKey: EnvironmentKey {
    static let defaultValue: MainCommands? = nil
}

extension EnvironmentValues {
    /// The menu bar's commands; the main view hands its list model to them.
    var mainCommands: MainCommands? {
        get { self[MainCommandsKey.self] }
        set { self[MainCommandsKey.self] = newValue }
    }
}
