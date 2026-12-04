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
    private var previousStage: Stage?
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
    func start() {
        guard hasBundle else { return }
        UNUserNotificationCenter.current().delegate = self
        store.$stage
            .removeDuplicates()
            .sink { [weak self] stage in self?.stageChanged(stage) }
            .store(in: &cancellables)
        store.$state
            .sink { [weak self] _ in self?.evaluate() }
            .store(in: &cancellables)
    }

    private func stageChanged(_ stage: Stage) {
        let previous = previousStage
        previousStage = stage
        if NotifierPolicy.shouldRequestPermission(previous: previous, stage: stage,
                                                  alreadyAsked: defaults.bool(forKey: NotifierPolicy.askedKey),
                                                  bundleURL: bundleURL) {
            defaults.set(true, forKey: NotifierPolicy.askedKey)
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }
        evaluate()
    }

    private func evaluate() {
        let now = Date()
        // While the reMarkable app runs it was seen just now.
        let lastSeen = store.remarkableAppRunning ? now : store.lastSeenRemarkableRunning
        let kinds = planner.evaluate(state: store.state, lastSeenRemarkableRunning: lastSeen, now: now,
                                     hasTickedNotebooks: store.hasTickedNotebooks)
        guard NotifierPolicy.mayPost(bundleURL: bundleURL, notifyProblems: SettingsKeys.notifyProblemsEnabled(defaults))
        else { return }
        for kind in kinds { post(kind) }
    }

    private func post(_ kind: ProblemNotification) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
            let content = UNMutableNotificationContent()
            content.title = AppCopy.Notification.title(kind)
            content.body = AppCopy.Notification.body(kind)
            content.userInfo = [Self.kindKey: kind.rawValue]
            center.add(UNNotificationRequest(identifier: "rmirror.\(kind.rawValue)", content: content, trigger: nil))
        }
    }

    // MARK: Clicks

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let raw = response.notification.request.content.userInfo[Self.kindKey] as? String
        Task { @MainActor in
            switch raw.flatMap(ProblemNotification.init(rawValue:)) {
            case .signInExpired: self.openSignIn()
            case .noRemarkableForDays: self.openRemarkable()
            case .pagesUsedUp: self.openMain()
            case nil: break
            }
            completionHandler()
        }
    }
}
