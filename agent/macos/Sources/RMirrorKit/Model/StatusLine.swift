import Foundation

/// The main window's title-bar subtitle: one sentence for the state of syncing right now.
public enum StatusLine {
    /// The first branch that applies wins:
    /// 1. a change the user made that the core does not have: queued behind a running sync, or failed
    ///    ("Changes not saved", retried every 30 s). The user's own change outranks everything the core
    ///    reports, a running sync included, since that sync does not carry it. 2. a running sync with its progress,
    /// 3. uploads paused for sign-in or the allowance, 4. the reMarkable app not running,
    /// 5. "Synced <relative time>" from `last_upload_at`, 6. "Not synced yet".
    ///
    /// `now` is injected so the relative time is deterministic. The relative time reads in English
    /// whatever the Mac's language (`SharedCopy.relative`), like the rest of the copy.
    public static func subtitle(state: AppState?, remarkableRunning: Bool,
                                committerPhase: SelectionCommitter.Phase, now: Date) -> String {
        switch committerPhase {
        case .queued: return MainCopy.queuedChange
        case .failed: return MainCopy.changesNotSaved
        case .idle, .waiting, .committing: break
        }
        if let state, state.sync.state == .running {
            return MainCopy.syncingSubtitle(uploaded: state.sync.counts.uploaded, total: state.sync.counts.pagesTotal)
        }
        switch state?.queue.pausedReason {
        case .signIn?, .quota?: return MainCopy.uploadsPausedSubtitle
        default: break
        }
        if !remarkableRunning { return MainCopy.waitingForRemarkableSubtitle }
        if let last = state?.lastUploadAt {
            return MainCopy.syncedAgoSubtitle(SharedCopy.relative(last, now: now))
        }
        return MainCopy.notSyncedYetSubtitle
    }
}
