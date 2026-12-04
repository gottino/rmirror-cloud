import AppKit
import Combine
import RMirrorKit
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var supervisor: CoreSupervisor?
    private var store: AppStore!
    private var windows: WindowCoordinator!
    private var commands: MainCommands!
    private var statusItem: StatusItemController!
    private var notifier: Notifier?
    private var cancellables: Set<AnyCancellable> = []
    private var hasShownWindowForFirstRun = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)

        store = AppStore(dependencies: .init(
            makeAPI: { LocalAPIClient(port: $0.port, appToken: $0.appToken) },
            openURL: { OnboardingSystem.openInBrowser($0) },
            restartCore: { [weak self] in self?.supervisor?.restart() },
            remarkableApp: RemarkableAppWatcher(),
            preferences: .standard
        ))

        commands = MainCommands(store: store)

        windows = WindowCoordinator(
            content: { [store, commands] kind in
                switch kind {
                case .main:
                    return AnyView(RootView().environmentObject(store!).environment(\.mainCommands, commands)
                        .tint(Theme.accent))
                }
            },
            settings: { [store, weak self] in
                SettingsWindowController(store: store!, openMain: { self?.windows.show(.main) })
            },
            mainToolbar: MainToolbar(store: store, commands: commands),
            visibilityChanged: { [store] visible in
                store!.setWindowVisible(visible)
                Updater.shared.refreshDockBadge()
            }
        )

        statusItem = StatusItemController(
            store: store,
            commands: commands,
            openMain: { [weak self] in self?.windows.show(.main) },
            openSettings: { [weak self] in self?.windows.showSettings() },
            checkForUpdates: { [weak self] in self?.checkForUpdates() }
        )

        // Notifications: the delegate is set now so a click that launched the app is handled.
        notifier = Notifier(
            store: store,
            openSignIn: { [weak self] in
                guard let self else { return }
                self.windows.show(.main)
                // An old notification clicked after signing in again: just show the window.
                guard case .signIn = self.store.stage else { return }
                Task { await self.store.beginSignIn() }
            },
            openRemarkable: { [weak self] in self?.commands.openRemarkable(nil) },
            openMain: { [weak self] in self?.windows.show(.main) }
        )
        notifier?.start()

        // The standard menu bar: Cmd-Q, Cmd-W, Cmd-comma, the editing commands and the list commands.
        MainMenu.install(
            commands: commands,
            openSettings: { [weak self] in self?.windows.showSettings() },
            checkForUpdates: { [weak self] in self?.checkForUpdates() }
        )

        // Automatic updates (inactive until the app is built with a feed URL and public key).
        // A background check only shows a reminder in the menu bar item; it never opens a window.
        Updater.shared.onUpdateAvailableChange = { [weak self] available in
            self?.statusItem.setUpdateAvailable(available)
        }
        Updater.shared.start()

        startCore()

        // "Open the reMarkable app when rMirror starts": hidden, without taking focus, once per run.
        // Does not wait for sign-in; the reMarkable app syncs on its own.
        store.openRemarkableAppAtStartIfWanted()

        // Bring the window forward by itself when the user has something to do (see
        // `WindowRules.opensWindowByItself`): never for a sign-in that expired or a core that failed
        // while no window is open; the menu bar icon shows a dot then.
        store.$stage
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { [weak self] stage in self?.stageChanged(stage) }
            .store(in: &cancellables)

        // The first-page screen widens the window while it shows a page.
        store.$wantsWideWindow
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { [weak self] wide in self?.windows.setWide(wide) }
            .store(in: &cancellables)

        NSAppleEventManager.shared().setEventHandler(
            self,
            andSelector: #selector(handleURLEvent(_:withReply:)),
            forEventClass: AEEventClass(kInternetEventClass),
            andEventID: AEEventID(kAEGetURL)
        )
    }

    private func startCore() {
        guard let spec = CoreLocator.launchSpec() else {
            store.coreStatusChanged(.failed(.cannotLaunch("core not found in the app bundle")))
            return
        }
        let supervisor = CoreSupervisor(spec: spec)
        supervisor.setStatusHandler { [weak self] status in
            Task { @MainActor in self?.store.coreStatusChanged(status) }
        }
        self.supervisor = supervisor
        supervisor.start()
    }

    private func stageChanged(_ stage: Stage) {
        windows.fit(to: stage)
        let opens = WindowRules.opensWindowByItself(
            stage: stage,
            firstLaunch: !hasShownWindowForFirstRun && !Preferences.hasLaunchedBefore,
            firstStageThisSession: !hasShownWindowForFirstRun,
            windowVisible: windows.hasVisibleWindow
        )
        if opens { windows.show(.main) }
        if stage != .starting {
            hasShownWindowForFirstRun = true
            Preferences.hasLaunchedBefore = true
        }
    }

    /// `rmirror://…` links, used by the sign-in result page to bring the app forward.
    /// The link carries nothing the app trusts; it only opens the window.
    @objc private func handleURLEvent(_ event: NSAppleEventDescriptor, withReply reply: NSAppleEventDescriptor) {
        windows.show(.main)
        Task { await store.refresh() }
    }

    /// Clicking the Dock icon or opening the app again shows the window.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        windows.show(.main)
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    /// A tick change not sent yet (waiting, queued behind a running sync, or failed): its unticks are
    /// saved now, its ticks are kept and synced at the next launch (`MainCommands.flushForQuit`).
    /// Bounded: quitting never waits more than `quitFlushTimeout`.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let commands, commands.committer.phase != .idle else { return .terminateNow }
        Self.flushThenReply(timeout: Self.quitFlushTimeout, flush: { await commands.flushForQuit() },
                            reply: { NSApp.reply(toApplicationShouldTerminate: true) })
        return .terminateLater
    }

    static let quitFlushTimeout: Duration = .seconds(3)

    /// Runs `flush` and calls `reply` once: when it finishes or when `timeout` passes, whichever is first.
    static func flushThenReply(timeout: Duration, flush: @escaping @MainActor () async -> Void,
                               reply: @escaping @MainActor () -> Void) {
        var replied = false
        let replyOnce: @MainActor () -> Void = {
            guard !replied else { return }
            replied = true
            reply()
        }
        Task { @MainActor in
            await flush()
            replyOnce()
        }
        Task { @MainActor in
            try? await Task.sleep(for: timeout)
            replyOnce()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        supervisor?.stopAndWait()
    }

    private func checkForUpdates() {
        Updater.shared.checkForUpdates(store: store, showWindow: { [weak self] in self?.windows.show(.main) })
    }
}

enum Preferences {
    private static let launchedKey = "hasLaunchedBefore"
    static var hasLaunchedBefore: Bool {
        get { UserDefaults.standard.bool(forKey: launchedKey) }
        set { UserDefaults.standard.set(newValue, forKey: launchedKey) }
    }
}
