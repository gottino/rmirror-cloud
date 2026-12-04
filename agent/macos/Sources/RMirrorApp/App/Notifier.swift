import AppKit
import Combine
import RMirrorKit
@preconcurrency import UserNotifications

/// Sends the three notifications (`ProblemNotification`) and handles their clicks. Permission is asked
/// the first time the app reaches normal use right after the first sync's result, never at launch and
/// never twice. Does nothing outside an app bundle, and nothing while Settings has it switched off.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    private let store: AppStore
    private let defaults: UserDefaults
    private let bundleURL: URL
    private let openSignIn: () -> Void
    private let openRemarkable: () -> Void
    private let openMain: () -> Void
    private var planner = NotificationPlanner()
    private var cancellables: Set<AnyCancellable> = []

    private nonisolated static let kindKey = "problemNotification"

    init(store: AppStore, defaults: UserDefaults = .standard, bundleURL: URL = Bundle.main.bundleURL,
         openSignIn: @escaping () -> Void, openRemarkable: @escaping () -> Void, openMain: @escaping () -> Void) {
        self.store = store
        self.defaults = defaults
        self.bundleURL = bundleURL
        self.openSignIn = openSignIn
        self.openRemarkable = openRemarkable
        self.openMain = openMain
        super.init()
    }

    private var hasBundle: Bool { NotifierPolicy.hasAppBundle(bundleURL: bundleURL) }

    /// Sets the delegate (so a click that launched the app is delivered) and starts watching the store.
    /// `@Published` emits before it stores the new value, so both subscriptions hop to the next run loop
    /// turn; `evaluate` then reads the current state.
    func start() {
        guard hasBundle else { return }
        UNUserNotificationCenter.current().delegate = self
        store.$stage
            .removeDuplicates()
            .receive(on: RunLoop.main)
            .sink { [weak self] stage in self?.stageChanged(stage) }
            .store(in: &cancellables)
        store.$state
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in self?.evaluate() }
            .store(in: &cancellables)
    }

    private func stageChanged(_ stage: Stage) {
        if NotifierPolicy.shouldRequestPermission(stage: stage, alreadyAsked: defaults.bool(forKey: NotifierPolicy.askedKey),
                                                  bundleURL: bundleURL) {
            defaults.set(true, forKey: NotifierPolicy.askedKey)
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { [weak self] _, _ in
                Task { @MainActor in self?.evaluate() }
            }
        }
        evaluate()
    }

    private func evaluate() {
        Task { @MainActor in
            let settings = await UNUserNotificationCenter.current().notificationSettings()
            let authorized = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            // Read after the await so the values are current.
            let canPost = NotifierPolicy.mayPost(bundleURL: bundleURL,
                                                 notifyProblems: SettingsKeys.notifyProblemsEnabled(defaults),
                                                 authorized: authorized)
            let now = Date()
            // While the reMarkable app runs it was seen just now.
            let lastSeen = store.remarkableAppRunning ? now : store.lastSeenRemarkableRunning
            let kinds = planner.evaluate(state: store.state, lastSeenRemarkableRunning: lastSeen, now: now,
                                         hasTickedNotebooks: store.hasTickedNotebooks, canPost: canPost)
            for kind in kinds { post(kind) }
        }
    }

    private func post(_ kind: ProblemNotification) {
        let content = UNMutableNotificationContent()
        content.title = AppCopy.Notification.title(kind)
        content.body = AppCopy.Notification.body(kind)
        content.userInfo = [Self.kindKey: kind.rawValue]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "rmirror.\(kind.rawValue)",
                                                                     content: content, trigger: nil))
    }

    // There is no `willPresent`: while rMirror is frontmost macOS shows no banner, which is intended,
    // because the window already shows the problem.

    // MARK: Clicks

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let raw = response.notification.request.content.userInfo[Self.kindKey] as? String
        completionHandler()
        Task { @MainActor in
            switch raw.flatMap(ProblemNotification.init(rawValue:)) {
            case .signInExpired: self.openSignIn()
            case .noRemarkableForDays: self.openRemarkable()
            case .pagesUsedUp: self.openMain()
            case nil: break
            }
        }
    }
}
