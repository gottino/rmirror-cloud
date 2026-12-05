import Foundation

/// What the menu bar item shows beyond its menu: the dot on the icon and whether "Resume Syncing" is offered.
public enum MenuBarState {
    /// The dot: the user has something to do. Same source as the main window's top notice: a sign-in
    /// problem, a used-up allowance, or paused uploads that trying again can fix. The reMarkable app not
    /// running, an unreachable server and "already online" are notices in the window only and never a dot.
    ///
    /// Also on for a core that cannot run, a sign-in step and a folder macOS will not let rMirror read:
    /// no window opens by itself for those, so the dot is the only signal. Not for the first sync, which
    /// the user starts on purpose.
    public static func needsAttention(_ notices: NoticeQueue, stage: Stage) -> Bool {
        switch stage {
        case .coreProblem, .signIn, .permission: return true
        default: break
        }
        return notices.items.contains { kind in
            switch kind {
            case .signInProblem, .allowanceUsed, .uploadsPaused: return true
            case .serverUnreachable, .remarkableNotRunning, .alreadyOnline: return false
            }
        }
    }

    /// "Resume Syncing" shows only while uploads are paused for sign-in or the allowance.
    public static func offersResume(pausedReason: PausedReason?) -> Bool {
        switch pausedReason {
        case .signIn?, .quota?: return true
        default: return false
        }
    }
}
