import AppKit
import RMirrorKit
import SwiftUI

/// The actions behind the menu bar's File and View menus, and the check that decides which of them are
/// available. The main window's list (`MainBrowserModel`) registers itself while it is on screen, so the
/// list commands are disabled whenever the window shows another screen or is closed.
@MainActor
final class MainCommands: NSObject, NSMenuItemValidation {
    /// Where "rMirror Help" goes. The app has no help site of its own, so this is the support address
    /// the dashboard and the legal pages already give.
    static let helpURL = URL(string: "mailto:support@rmirror.io")!

    private let store: AppStore
    private let open: (URL) -> Void
    weak var browser: MainBrowserModel?

    init(store: AppStore, open: @escaping (URL) -> Void = { NSWorkspace.shared.open($0) }) {
        self.store = store
        self.open = open
    }

    // MARK: File

    @objc func syncNow(_ sender: Any?) {
        Task { await store.syncNow() }
    }

    @objc func openOnWeb(_ sender: Any?) {
        if let url = MainStatus.dashboardURL(store.state) { open(url) }
    }

    // MARK: View

    @objc func showFolders(_ sender: Any?) { browser?.setView(.folders) }
    @objc func showRecent(_ sender: Any?) { browser?.setView(.recent) }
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

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(syncNow(_:)):
            return store.stage == .ready && store.state?.sync.state != .running && !store.isStartingSync
        case #selector(openOnWeb(_:)):
            return MainStatus.dashboardURL(store.state) != nil
        case #selector(showFolders(_:)):
            item.state = browser?.view == .folders ? .on : .off
            return browser != nil
        case #selector(showRecent(_:)):
            item.state = browser?.view == .recent ? .on : .off
            return browser != nil
        case #selector(toggleSyncedOnly(_:)):
            item.state = browser?.syncedOnly == true ? .on : .off
            return browser != nil
        case #selector(expandAll(_:)):
            guard let browser else { return false }
            return browser.showsTree && browser.canExpandAll
        case #selector(collapseAll(_:)):
            guard let browser else { return false }
            return browser.showsTree && browser.canCollapseAll
        case #selector(focusSearch(_:)):
            return browser?.focusSearch != nil
        case #selector(openHelp(_:)):
            return true
        default:
            return true
        }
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
