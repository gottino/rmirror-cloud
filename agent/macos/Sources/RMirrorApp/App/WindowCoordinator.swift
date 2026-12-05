import AppKit
import RMirrorKit
import SwiftUI

/// Owns the app's windows and the Dock icon policy.
///
/// rMirror lives in the menu bar. While any of its windows is open (its own, or Sparkle's update
/// window) it also shows a Dock icon and behaves like a normal app (Cmd-Tab, Dock click), so the
/// window is easy to find again. When the last one closes it goes back to menu-bar-only.
@MainActor
final class WindowCoordinator: NSObject, NSWindowDelegate {
    enum WindowKind: String, CaseIterable { case main }

    private var windows: [WindowKind: NSWindow] = [:]
    private let content: (WindowKind) -> AnyView
    /// The Settings window; one instance, created when first needed.
    private let makeSettings: () -> SettingsWindowController
    private lazy var settingsController: SettingsWindowController = makeSettings()
    private let visibilityChanged: (Bool) -> Void
    /// The main window's toolbar and subtitle, present only on the list screen (`.ready`).
    private let mainToolbar: MainToolbar?
    private var closeObserver: NSObjectProtocol?
    private var stage: Stage = .starting
    /// True while the first-page screen shows a page: pages are then `firstPageWidth` wide, not `pageWidth`.
    private var wantsWide = false
    private static let mainFrameName = "io.rmirror.agent.main"

    /// Sizes of the main window: the list screen is a resizable window; every other screen is a
    /// fixed-width page that is as tall as its content. Sizes are the content's, below the title bar and
    /// toolbar: the window's frame adds them, so the toolbar never takes room from the list.
    enum MainWindowSize {
        static let minimum = NSSize(width: 560, height: 420)
        static let standard = NSSize(width: 760, height: 560)
        static let pageWidth: CGFloat = 520
        /// The first-page screen while it shows a page beside its text.
        static let firstPageWidth: CGFloat = 880
        static let pageMinHeight: CGFloat = 300
        static let pageMaxHeight: CGFloat = 760
    }

    init(content: @escaping (WindowKind) -> AnyView, settings: @escaping () -> SettingsWindowController,
         mainToolbar: MainToolbar? = nil,
         visibilityChanged: @escaping (Bool) -> Void = { _ in }) {
        self.content = content
        self.makeSettings = settings
        self.mainToolbar = mainToolbar
        self.visibilityChanged = visibilityChanged
        super.init()
        // Any window of the app closing (Sparkle's too) may mean none is left.
        closeObserver = NotificationCenter.default.addObserver(
            forName: NSWindow.willCloseNotification, object: nil, queue: .main
        ) { [weak self] _ in
            // Decide after the window is actually gone.
            DispatchQueue.main.async {
                MainActor.assumeIsolated { self?.updatePolicyAfterClose() }
            }
        }
    }

    /// Sizes the main window for the screen it now shows. `.ready`: a resizable window with the toolbar,
    /// content 760 by 560 unless the user's own size was saved, at least 560 by 420. Any other screen: no
    /// toolbar, fixed width 520, height from the content.
    func fit(to stage: Stage) {
        self.stage = stage
        guard let window = windows[.main] else { return }
        apply(stage, to: window)
        // The new screen's view is not laid out yet; measure again once it is.
        guard stage != .ready else { return }
        DispatchQueue.main.async { [weak self, weak window] in
            MainActor.assumeIsolated {
                guard let self, let window, self.stage == stage else { return }
                self.apply(stage, to: window)
            }
        }
    }

    /// Widens or narrows the page screens (the first page is wide), keeping the top left corner fixed.
    func setWide(_ wide: Bool) {
        guard wide != wantsWide else { return }
        wantsWide = wide
        fit(to: stage)
    }

    private func apply(_ stage: Stage, to window: NSWindow) {
        if stage == .ready {
            // The toolbar first: adding it grows the frame, and the sizes below are the content's.
            mainToolbar?.install(in: window)
            let wasPage = !window.styleMask.contains(.resizable)
            window.styleMask.insert(.resizable)
            window.contentMinSize = MainWindowSize.minimum
            window.contentMaxSize = NSSize(width: CGFloat.greatestFiniteMagnitude,
                                           height: CGFloat.greatestFiniteMagnitude)
            if wasPage {
                // Back from a page: the saved size wins, else the standard one.
                if !window.setFrameUsingName(Self.mainFrameName) { resize(window, to: MainWindowSize.standard) }
            }
            window.setFrameAutosaveName(Self.mainFrameName)
            return
        }
        // Pages must not overwrite the saved size of the list window.
        window.setFrameAutosaveName("")
        mainToolbar?.remove(from: window)
        window.styleMask.remove(.resizable)
        window.contentView?.layoutSubtreeIfNeeded()
        let fitting = window.contentView?.fittingSize ?? .zero
        let height = min(max(fitting.height, MainWindowSize.pageMinHeight), MainWindowSize.pageMaxHeight)
        let size = NSSize(width: wantsWide ? MainWindowSize.firstPageWidth : MainWindowSize.pageWidth, height: height)
        window.contentMinSize = size
        window.contentMaxSize = size
        resize(window, to: size)
    }

    /// Resizes the content, keeping the window's top left corner where it is.
    private func resize(_ window: NSWindow, to size: NSSize) {
        let top = window.frame.maxY
        window.setContentSize(size)
        var frame = window.frame
        frame.origin.y = top - frame.height
        // Stay on screen: shift left (never up or down from the top edge) if the right edge would leave it.
        if let visible = window.screen?.visibleFrame, frame.maxX > visible.maxX {
            frame.origin.x = max(visible.minX, visible.maxX - frame.width)
        }
        window.setFrame(frame, display: true)
    }

    func show(_ kind: WindowKind) {
        let window = windows[kind] ?? makeWindow(kind)
        windows[kind] = window
        NSApp.setActivationPolicy(.regular)
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        visibilityChanged(true)
    }

    /// Opens Settings, or brings it to the front. Developer joins the panes when ⌥ is held now.
    func showSettings() {
        NSApp.setActivationPolicy(.regular)
        settingsController.present()
        NSApp.activate(ignoringOtherApps: true)
        visibilityChanged(true)
    }

    /// True while any real window of the app is on screen or minimised: rMirror's own, Sparkle's
    /// update window, an open panel. The menu bar item's window, menus and tooltips do not count.
    var hasVisibleWindow: Bool {
        NSApp.windows.contains { window in
            WindowRules.keepsDockIcon(isVisible: window.isVisible, isMiniaturized: window.isMiniaturized,
                                      isTitled: window.styleMask.contains(.titled),
                                      className: String(describing: type(of: window)))
        }
    }

    private func makeWindow(_ kind: WindowKind) -> NSWindow {
        let size = MainWindowSize.standard
        // No `.fullSizeContentView`: the title bar is the standard opaque one, so content starts below it
        // and the header can never sit under the title.
        let window = NSWindow(
            contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = AppCopy.mainWindowTitle
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentViewController = NSHostingController(rootView: content(kind))
        window.setContentSize(size)
        // The saved size is read first; `fit` then decides what this screen needs.
        if !window.setFrameUsingName(Self.mainFrameName) { window.center() }
        windows[kind] = window
        apply(stage, to: window)
        return window
    }

    private func updatePolicyAfterClose() {
        guard !hasVisibleWindow, NSApp.activationPolicy() != .accessory else { return }
        NSApp.setActivationPolicy(.accessory)
        visibilityChanged(false)
    }
}
