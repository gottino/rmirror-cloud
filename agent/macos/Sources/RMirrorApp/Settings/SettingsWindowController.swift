import AppKit
import RMirrorKit
import SwiftUI

/// The Settings window: a toolbar-pane window (General, Account, Sync, and Developer when asked for), one
/// `Form` per pane. One instance; opening it again brings it to the front. The window's title is the
/// selected pane's (`PaneTabViewController` keeps it in step).
@MainActor
final class SettingsWindowController: NSWindowController {
    private let store: AppStore
    let tabs = PaneTabViewController()
    private var developerItem: NSTabViewItem?
    private var hasBeenPresented = false
    /// Watches each pane's preferred size, so the window follows a pane that grows or shrinks.
    private var sizeObservations: [ObjectIdentifier: NSKeyValueObservation] = [:]

    private let openMain: () -> Void

    init(store: AppStore, openMain: @escaping () -> Void = {}) {
        self.store = store
        self.openMain = openMain
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: SettingsLayout.paneWidth, height: 300),
                              styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.toolbarStyle = .preference
        super.init(window: window)

        tabs.tabStyle = .toolbar
        tabs.onSelect = { [weak window] label in window?.title = label }
        for pane in SettingsPane.everyday { tabs.addTabViewItem(makeItem(for: pane)) }
        window.contentViewController = tabs
        window.title = tabs.tabViewItems.first?.label ?? SettingsCopy.windowTitle
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    /// Brings the window to the front, deciding now whether Developer is part of it. `optionHeld` is
    /// whether ⌥ is down as Settings is opened.
    func present(optionHeld: Bool = NSEvent.modifierFlags.contains(.option),
                 defaults: UserDefaults = .standard) {
        let wants = SettingsPane.includesDeveloper(
            optionHeld: optionHeld,
            showDeveloperOptions: defaults.bool(forKey: SettingsKeys.showDeveloperOptions),
            developerAlreadyShowing: developerItem != nil && (window?.isVisible == true || window?.isMiniaturized == true))
        setDeveloperPane(shown: wants)
        guard let window else { return }
        if store.settings == nil { Task { await store.loadSettings() } }
        if !hasBeenPresented {
            hasBeenPresented = true
            fitWindowToSelectedPane(animate: false)
            window.center()
        }
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
    }

    /// The panes in the toolbar now.
    var panes: [SettingsPane] { tabs.tabViewItems.compactMap { ($0.identifier as? String).flatMap(SettingsPane.init) } }

    private func setDeveloperPane(shown: Bool) {
        if shown, developerItem == nil {
            let item = makeItem(for: .developer)
            developerItem = item
            tabs.addTabViewItem(item)
        } else if !shown, let item = developerItem {
            if tabs.tabViewItems[tabs.selectedTabViewItemIndex] === item { tabs.selectedTabViewItemIndex = 0 }
            tabs.removeTabViewItem(item)
            if let host = item.viewController { sizeObservations[ObjectIdentifier(host)] = nil }
            developerItem = nil
        }
    }

    /// Resizes the window's content to the selected pane's preferred size, keeping its top left corner.
    private func fitWindowToSelectedPane(animate: Bool) {
        guard let window, let item = tabs.tabViewItems[safe: tabs.selectedTabViewItemIndex],
              let size = item.viewController?.preferredContentSize, size.height > 0 else { return }
        var frame = window.frameRect(forContentRect: NSRect(origin: .zero, size: size))
        frame.origin = NSPoint(x: window.frame.minX, y: window.frame.maxY - frame.height)
        guard frame != window.frame else { return }
        window.setFrame(frame, display: true, animate: animate)
    }

    private func makeItem(for pane: SettingsPane) -> NSTabViewItem {
        let (title, symbol): (String, String)
        let root: AnyView
        switch pane {
        case .general:
            (title, symbol) = (SettingsCopy.generalHeading, "gearshape")
            root = AnyView(GeneralPane())
        case .account:
            (title, symbol) = (SettingsCopy.accountHeading, "person.crop.circle")
            root = AnyView(AccountPane(openMain: openMain))
        case .sync:
            (title, symbol) = (SettingsCopy.syncingHeading, "arrow.triangle.2.circlepath")
            root = AnyView(SyncPane())
        case .developer:
            (title, symbol) = (SettingsCopy.Developer.heading, "hammer")
            root = AnyView(DeveloperPane())
        }
        let host = NSHostingController(rootView: root.environmentObject(store).tint(Theme.accent))
        host.sizingOptions = [.preferredContentSize]
        host.title = title
        let selfItemID = pane.rawValue
        sizeObservations[ObjectIdentifier(host)] = host.observe(\.preferredContentSize, options: [.new]) { [weak self] host, _ in
            MainActor.assumeIsolated {
                guard let self, let selected = self.tabs.tabViewItems[safe: self.tabs.selectedTabViewItemIndex],
                      selected.identifier as? String == selfItemID, selected.viewController === host else { return }
                self.fitWindowToSelectedPane(animate: self.window?.isVisible == true)
            }
        }
        let item = NSTabViewItem(viewController: host)
        item.identifier = pane.rawValue
        item.label = title
        item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
        return item
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}

/// An `NSTabViewController` that reports the label of the pane that was just selected. It does not
/// set the window's title by itself once the window has been given one.
@MainActor
final class PaneTabViewController: NSTabViewController {
    var onSelect: ((String) -> Void)?

    override func tabView(_ tabView: NSTabView, didSelect tabViewItem: NSTabViewItem?) {
        super.tabView(tabView, didSelect: tabViewItem)
        if let label = tabViewItem?.label { onSelect?(label) }
    }
}
