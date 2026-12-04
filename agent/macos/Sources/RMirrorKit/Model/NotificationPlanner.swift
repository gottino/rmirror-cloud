import Foundation

/// The three problems that need the user, and nothing else. Each is sent once per occurrence.
public enum ProblemNotification: String, Equatable, CaseIterable, Sendable {
    /// The saved sign-in stopped working. Opens the sign-in step.
    case signInExpired
    /// The reMarkable app has not run for more than 3 days while notebooks are ticked. Opens reMarkable.
    case noRemarkableForDays
    /// This month's pages are used up and pages are waiting. Opens the main window.
    case pagesUsedUp
}

/// Decides which notifications to send now. Each kind is returned only on the change into its condition
/// and again only after the condition cleared, so a problem that lasts is announced once.
public struct NotificationPlanner: Sendable {
    /// More than this long without the reMarkable app running counts as "for days".
    public static let remarkableAbsence: TimeInterval = 3 * 24 * 60 * 60

    /// The kinds whose condition holds now (and was announced, or would have been).
    public private(set) var active: Set<ProblemNotification> = []

    public init() {}

    /// - Parameter state: the core's state; nil (not known right now) changes nothing.
    /// - Parameter lastSeenRemarkableRunning: nil when it was never seen: no notification then.
    /// - Parameter hasTickedNotebooks: the saved selection is not empty.
    public mutating func evaluate(state: AppState?, lastSeenRemarkableRunning: Date?, now: Date,
                                  hasTickedNotebooks: Bool) -> [ProblemNotification] {
        guard let state else { return [] }
        var holding: Set<ProblemNotification> = []
        if state.auth.signInRequired { holding.insert(.signInExpired) }
        if let last = lastSeenRemarkableRunning, hasTickedNotebooks,
           now.timeIntervalSince(last) > Self.remarkableAbsence {
            holding.insert(.noRemarkableForDays)
        }
        if let quota = state.quota, !quota.isUnlimited, quota.remaining == 0, state.queue.pending > 0 {
            holding.insert(.pagesUsedUp)
        }
        let fresh = ProblemNotification.allCases.filter { holding.contains($0) && !active.contains($0) }
        active = holding
        return fresh
    }
}

/// Whether the app may ask for permission and send notifications. Pure, so it can be tested.
public enum NotifierPolicy {
    /// The notification centre only works inside an app bundle; `swift run` and tests have none.
    public static func hasAppBundle(bundleURL: URL) -> Bool {
        bundleURL.pathExtension == "app"
    }

    /// Whether to post: in an app bundle and not switched off in Settings.
    public static func mayPost(bundleURL: URL, notifyProblems: Bool) -> Bool {
        hasAppBundle(bundleURL: bundleURL) && notifyProblems
    }

    /// Ask the first time the main window's stage becomes `ready` right after the first sync's result,
    /// and never again. Never at launch.
    public static func shouldRequestPermission(previous: Stage?, stage: Stage, alreadyAsked: Bool,
                                               bundleURL: URL) -> Bool {
        hasAppBundle(bundleURL: bundleURL) && !alreadyAsked && previous == .firstSyncResult && stage == .ready
    }

    /// UserDefaults key (Bool): permission was asked for.
    public static let askedKey = "notifications.permissionAsked"
}
