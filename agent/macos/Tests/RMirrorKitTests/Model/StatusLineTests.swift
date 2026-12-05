import XCTest
@testable import RMirrorKit

/// The title-bar subtitle: one sentence, first matching branch wins.
@MainActor
final class StatusLineTests: XCTestCase {
    private let now = Fixtures.now

    private func subtitle(_ state: AppState?, running: Bool = true,
                          phase: SelectionCommitter.Phase = .idle) -> String {
        StatusLine.subtitle(state: state, remarkableRunning: running, committerPhase: phase, now: now)
    }

    private func syncing(uploaded: Int, total: Int?) -> AppState {
        var state = Fixtures.readyState
        state.sync = SyncProgress(state: .running, counts: SyncCounts(uploaded: uploaded, pagesTotal: total))
        return state
    }

    func testQueuedChangeWinsOverEverything() {
        var state = syncing(uploaded: 3, total: 12)
        state.queue.pausedReason = .quota
        XCTAssertEqual(subtitle(state, running: false, phase: .queued), MainCopy.queuedChange)
    }

    func testFailedChangeWinsOverEverythingButIsNotQueued() {
        var state = syncing(uploaded: 3, total: 12)
        state.queue.pausedReason = .quota
        XCTAssertEqual(subtitle(state, running: false, phase: .failed(.cloudUnavailable)), "Changes not saved")
        XCTAssertEqual(subtitle(Fixtures.readyState, phase: .failed(.notSignedIn)), MainCopy.changesNotSaved)
        XCTAssertEqual(subtitle(nil, phase: .failed(.coreUnreachable)), MainCopy.changesNotSaved)
    }

    func testOtherCommitterPhasesDoNotChangeTheSubtitle() {
        for phase in [SelectionCommitter.Phase.idle, .waiting, .committing] {
            XCTAssertEqual(subtitle(syncing(uploaded: 3, total: 12), phase: phase), "Syncing 3 of 12 pages…")
        }
    }

    func testRunningSyncShowsProgress() {
        XCTAssertEqual(subtitle(syncing(uploaded: 3, total: 12)), "Syncing 3 of 12 pages…")
        XCTAssertEqual(subtitle(syncing(uploaded: 3, total: nil)), "Syncing 3 pages…")
        XCTAssertEqual(subtitle(syncing(uploaded: 0, total: nil)), "Syncing…")
        XCTAssertEqual(subtitle(syncing(uploaded: 30, total: 12)), "Syncing 12 of 12 pages…")
    }

    func testRunningSyncWinsOverPausedAndNotRunning() {
        var state = syncing(uploaded: 1, total: 2)
        state.queue.pausedReason = .signIn
        XCTAssertEqual(subtitle(state, running: false), "Syncing 1 of 2 pages…")
    }

    func testPausedForSignInOrAllowance() {
        for reason in [PausedReason.signIn, .quota] {
            var state = Fixtures.readyState
            state.queue.pausedReason = reason
            XCTAssertEqual(subtitle(state, running: false), "Uploads are paused", "\(reason)")
        }
        XCTAssertEqual(subtitle(Fixtures.quotaExhaustedState), "Uploads are paused")
    }

    func testOtherPauseReasonsFallThrough() {
        var state = Fixtures.readyState
        state.queue.pausedReason = .offline
        XCTAssertEqual(subtitle(state), "Synced 15 minutes ago")
    }

    func testWaitingForTheRemarkableApp() {
        XCTAssertEqual(subtitle(Fixtures.readyState, running: false), "Waiting for the reMarkable app")
    }

    func testSyncedAgoFromLastUpload() {
        var state = Fixtures.readyState
        state.lastUploadAt = now.addingTimeInterval(-120)
        XCTAssertEqual(subtitle(state), "Synced 2 minutes ago")
        state.lastUploadAt = now.addingTimeInterval(-10)
        XCTAssertEqual(subtitle(state), "Synced just now")
    }

    func testNotSyncedYetWithoutAnUpload() {
        var state = Fixtures.readyState
        state.lastUploadAt = nil
        XCTAssertEqual(subtitle(state), "Not synced yet")
        XCTAssertEqual(subtitle(nil), "Not synced yet")
    }
}
