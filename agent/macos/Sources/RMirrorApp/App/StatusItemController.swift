import AppKit
import Combine
import RMirrorKit

/// The menu bar item: a vector template icon (a dot on it while the user has something to do) and a
/// standard menu. The menu is rebuilt each time it opens (`menuNeedsUpdate`), so the status line is
/// current. Commands are `MainCommands`', so this menu and the main menu enable the same things.
@MainActor
final class StatusItemController: NSObject, NSMenuDelegate {
    private let item: NSStatusItem
    private weak var store: AppStore?
    private let commands: MainCommands
    private var updateAvailable = false
    private let openMain: () -> Void
    private let openSettings: () -> Void
    private let checkForUpdates: () -> Void
    private var cancellables: Set<AnyCancellable> = []

    @MainActor
    init(store: AppStore, commands: MainCommands, openMain: @escaping () -> Void,
         openSettings: @escaping () -> Void, checkForUpdates: @escaping () -> Void) {
        self.store = store
        self.commands = commands
        self.openMain = openMain
        self.openSettings = openSettings
        self.checkForUpdates = checkForUpdates
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        super.init()

        item.button?.image = Self.icon(attention: false)
        item.button?.setAccessibilityLabel(AppCopy.appName)

        let menu = NSMenu()
        menu.delegate = self
        item.menu = menu
        rebuild(menu)

        store.$stage.combineLatest(store.$state, store.$remarkableAppRunning, store.$selectionNoticeHidden)
            .receive(on: RunLoop.main)
            .sink { [weak self] _, _, _, _ in self?.refreshIcon() }
            .store(in: &cancellables)
        commands.committer.$phase
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in self?.refreshIcon() }
            .store(in: &cancellables)
    }

    /// Shows or hides "Update Available…" (and the dot on the icon).
    func setUpdateAvailable(_ available: Bool) {
        updateAvailable = available
        refreshIcon()
    }

    // MARK: State

    private var statusText: String {
        guard let store else { return SharedCopy.statusLine(stage: .starting, state: nil) }
        guard store.stage == .ready else { return SharedCopy.statusLine(stage: store.stage, state: store.state) }
        return StatusLine.subtitle(state: store.state, remarkableRunning: !store.showsRemarkableAppWarning,
                                   committerPhase: commands.committer.phase, now: Date())
    }

    /// The same notices the main window shows (nothing dismissed: dismissing is a window thing).
    private var needsAttention: Bool {
        guard let store else { return false }
        let notices = NoticeQueue(state: store.state, remarkableRunning: !store.showsRemarkableAppWarning,
                                  selectionNoticeCount: store.selectionNoticeCount, dismissed: [])
        return MenuBarState.needsAttention(notices, stage: store.stage)
    }

    private func refreshIcon() {
        item.button?.image = Self.icon(attention: needsAttention || updateAvailable)
        item.button?.toolTip = AppCopy.StatusMenu.tooltip(statusText)
    }

    // MARK: Menu

    func menuNeedsUpdate(_ menu: NSMenu) {
        rebuild(menu)
        refreshIcon()
    }

    private func rebuild(_ menu: NSMenu) {
        menu.removeAllItems()
        menu.autoenablesItems = true
        menu.addItem(label(statusText))
        if let allowance = SettingsCopy.allowanceLine(quota: store?.state?.quota) {
            menu.addItem(label(allowance))
        }
        menu.addItem(.separator())
        menu.addItem(commandItem(AppCopy.StatusMenu.syncNow, #selector(MainCommands.syncNow(_:))))
        menu.addItem(ownItem(AppCopy.StatusMenu.open, #selector(openMainAction), key: "o"))
        menu.addItem(commandItem(AppCopy.StatusMenu.openOnWeb, #selector(MainCommands.openOnWeb(_:))))
        if MenuBarState.offersResume(pausedReason: store?.state?.queue.pausedReason) {
            menu.addItem(commandItem(AppCopy.StatusMenu.resumeSyncing, #selector(MainCommands.resumeSync(_:))))
        }
        if commands.offersOpenRemarkable {
            menu.addItem(commandItem(AppCopy.StatusMenu.openRemarkable, #selector(MainCommands.openRemarkable(_:))))
        }
        menu.addItem(.separator())
        menu.addItem(ownItem(AppCopy.StatusMenu.settings, #selector(openSettingsAction), key: ","))
        // A background check found an update: the reminder rMirror controls (see `Updater`).
        if updateAvailable {
            menu.addItem(ownItem(AppCopy.StatusMenu.updateAvailable, #selector(checkForUpdatesAction)))
        }
        menu.addItem(ownItem(AppCopy.StatusMenu.checkForUpdates, #selector(checkForUpdatesAction)))
        menu.addItem(commandItem(AppCopy.StatusMenu.help, #selector(MainCommands.openHelp(_:))))
        menu.addItem(.separator())
        menu.addItem(ownItem(AppCopy.StatusMenu.quit, #selector(quitAction), key: "q"))
    }

    /// A line of information: no action, so it is disabled.
    private func label(_ title: String) -> NSMenuItem {
        let menuItem = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        menuItem.isEnabled = false
        return menuItem
    }

    /// An item that runs a `MainCommands` action; `MainCommands.validateMenuItem` enables it.
    private func commandItem(_ title: String, _ action: Selector) -> NSMenuItem {
        let menuItem = NSMenuItem(title: title, action: action, keyEquivalent: "")
        menuItem.target = commands
        return menuItem
    }

    private func ownItem(_ title: String, _ action: Selector, key: String = "") -> NSMenuItem {
        let menuItem = NSMenuItem(title: title, action: action, keyEquivalent: key)
        menuItem.target = self
        return menuItem
    }

    // MARK: Icon

    /// The rM logo (the handwritten mark, `agent/resources/menubar_icon.png`) as a template image, so it
    /// follows the menu bar's light or dark appearance. With `attention`, a 6 pt dot sits at the top right,
    /// with a 0.5 pt gap cut around it so it reads against the "M". If the logo file is missing, the mark
    /// is drawn in code instead.
    static func icon(attention: Bool = false) -> NSImage {
        let image = NSImage(size: iconSize, flipped: false) { rect in
            if let logo = logoImage {
                logo.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1)
            } else {
                NSColor.black.setStroke()
                let mark = markPath()
                mark.lineWidth = 1.7
                mark.lineCapStyle = .round
                mark.lineJoinStyle = .round
                mark.stroke()
            }
            if attention {
                // Cut a gap in the mark, then draw the dot in the gap.
                NSGraphicsContext.current?.saveGraphicsState()
                NSGraphicsContext.current?.compositingOperation = .clear
                NSBezierPath(ovalIn: dotRect.insetBy(dx: -0.5, dy: -0.5)).fill()
                NSGraphicsContext.current?.restoreGraphicsState()
                NSColor.black.setFill()
                NSBezierPath(ovalIn: dotRect).fill()
            }
            return true
        }
        image.isTemplate = true
        return image
    }

    /// The logo artwork is 48 x 44 px; shown at 22 x 20 pt it stays sharp on Retina displays.
    static let iconSize = NSSize(width: 22, height: 20)
    /// Where the attention dot sits (top right, 6 pt across).
    static let dotRect = NSRect(x: 16, y: 14, width: 6, height: 6)

    /// `MenuBarIcon.png` from the app bundle (the build script copies `agent/resources/menubar_icon.png`
    /// there). When running from the build folder during development, the file is read from the repo.
    static let logoImage: NSImage? = {
        if let url = Bundle.main.url(forResource: "MenuBarIcon", withExtension: "png"),
           let image = NSImage(contentsOf: url) {
            return image
        }
        #if DEBUG
        var folder = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { folder.deleteLastPathComponent() }   // …/agent
        let source = folder.appendingPathComponent("resources/menubar_icon.png")
        if let image = NSImage(contentsOf: source) { return image }
        #endif
        return nil
    }()

    /// Fallback when the logo file is missing: a small "r" and a capital "M", as strokes.
    private static func markPath() -> NSBezierPath {
        let path = NSBezierPath()
        // r: stem with an arm curling to the right.
        path.move(to: NSPoint(x: 2.5, y: 3))
        path.line(to: NSPoint(x: 2.5, y: 9.5))
        path.move(to: NSPoint(x: 2.5, y: 7.2))
        path.curve(to: NSPoint(x: 6, y: 9.6), controlPoint1: NSPoint(x: 2.8, y: 9), controlPoint2: NSPoint(x: 4.4, y: 9.9))
        // M: two stems and a V between.
        path.move(to: NSPoint(x: 7.5, y: 3))
        path.line(to: NSPoint(x: 7.5, y: 11.5))
        path.line(to: NSPoint(x: 10.25, y: 5.5))
        path.line(to: NSPoint(x: 12.5, y: 10.5))
        path.line(to: NSPoint(x: 12.5, y: 3))
        return path
    }

    @objc private func openMainAction() { openMain() }
    @objc private func openSettingsAction() { openSettings() }
    @objc private func checkForUpdatesAction() { checkForUpdates() }
    @objc private func quitAction() { NSApp.terminate(nil) }
}
