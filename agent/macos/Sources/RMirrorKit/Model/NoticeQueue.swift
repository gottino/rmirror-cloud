import Foundation

/// A notice the main window can show. The order of the cases is the priority: the first one that
/// applies is the one on screen (`NoticeQueue.current`).
public enum MainNoticeKind: Equatable, CaseIterable, Sendable {
    case signInProblem
    case serverUnreachable
    case allowanceUsed
    case uploadsPaused
    case remarkableNotRunning
    case alreadyOnline(count: Int)

    public static var allCases: [MainNoticeKind] {
        [.signInProblem, .serverUnreachable, .allowanceUsed, .uploadsPaused, .remarkableNotRunning, .alreadyOnline(count: 0)]
    }

    /// The stable string `NoticeQueue.dismissed` holds for this kind: the case name, nothing else
    /// ("signInProblem", "serverUnreachable", "allowanceUsed", "uploadsPaused", "remarkableNotRunning",
    /// "alreadyOnline").
    /// The count of `alreadyOnline` is not part of it, so dismissing hides the kind whatever the count.
    public var dismissalKey: String {
        switch self {
        case .signInProblem: return "signInProblem"
        case .serverUnreachable: return "serverUnreachable"
        case .allowanceUsed: return "allowanceUsed"
        case .uploadsPaused: return "uploadsPaused"
        case .remarkableNotRunning: return "remarkableNotRunning"
        case .alreadyOnline: return "alreadyOnline"
        }
    }
}

/// Which notices apply, in priority order. The window shows `current` and nothing else: one notice at a time.
public struct NoticeQueue: Equatable, Sendable {
    public let items: [MainNoticeKind]

    /// - Parameters:
    ///   - selectionNoticeCount: `AppStore.selectionNoticeCount`; 0 (or less) hides "already online".
    ///   - dismissed: `MainNoticeKind.dismissalKey` values the user dismissed.
    public init(state: AppState?, remarkableRunning: Bool, selectionNoticeCount: Int, dismissed: Set<String>) {
        var kinds: [MainNoticeKind] = []
        let syncing = state?.sync.state == .running
        let reason = state?.queue.pausedReason
        let allowanceExhausted = state?.quota?.isExhausted == true

        if reason == .signIn { kinds.append(.signInProblem) }
        // A stored sign-in the cloud cannot confirm (the server is down or the network is). The core keeps retrying.
        if state?.auth.state == .offline { kinds.append(.serverUnreachable) }
        if allowanceExhausted { kinds.append(.allowanceUsed) }
        if !syncing, let state, Self.canTryAgain(state) { kinds.append(.uploadsPaused) }
        if !remarkableRunning { kinds.append(.remarkableNotRunning) }
        if selectionNoticeCount > 0 { kinds.append(.alreadyOnline(count: selectionNoticeCount)) }

        items = kinds.filter { !dismissed.contains($0.dismissalKey) }
    }

    /// The notice to show now.
    public var current: MainNoticeKind? { items.first }

    /// Uploads paused for a reason the user can act on by trying again: the allowance is back while the
    /// core still waits, or a reason this app does not know. Offline and rate limits resolve themselves.
    private static func canTryAgain(_ state: AppState) -> Bool {
        switch state.queue.pausedReason {
        case .quota?: return state.quota.map { !$0.isExhausted } ?? false
        case .unknown?: return true
        default: return false
        }
    }
}
