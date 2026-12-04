import XCTest
@testable import RMirrorKit

final class NoticeQueueTests: XCTestCase {
    private func queue(_ state: AppState?, running: Bool = true, online: Int = 0,
                       dismissed: Set<String> = []) -> NoticeQueue {
        NoticeQueue(state: state, remarkableRunning: running, selectionNoticeCount: online, dismissed: dismissed)
    }

    private var everything: AppState {
        var state = Fixtures.quotaExhaustedState
        state.queue.pausedReason = .signIn
        state.quota = Fixtures.quotaExhaustedState.quota
        return state
    }

    func testServerUnreachableShowsOnlyWhileOffline() {
        XCTAssertEqual(queue(Fixtures.offlineState).items, [.serverUnreachable])
        XCTAssertEqual(queue(Fixtures.checkingSignInState).items, [])
        XCTAssertEqual(queue(Fixtures.readyState).items, [])
    }

    func testServerUnreachableComesRightAfterSignInProblem() {
        var state = everything
        state.auth = Fixtures.offlineState.auth
        XCTAssertEqual(queue(state, running: false, online: 2).items,
                       [.signInProblem, .serverUnreachable, .allowanceUsed, .remarkableNotRunning, .alreadyOnline(count: 2)])
    }

    func testServerUnreachableCanBeDismissed() {
        XCTAssertEqual(queue(Fixtures.offlineState, dismissed: ["serverUnreachable"]).items, [])
    }

    func testNothingToSayWhenAllIsWell() {
        XCTAssertEqual(queue(Fixtures.readyState).items, [])
        XCTAssertEqual(queue(nil).items, [])
    }

    func testQueueOrdersByPriority() {
        // Sign-in and an exhausted allowance together, the reMarkable app closed, notebooks online.
        let items = queue(everything, running: false, online: 4).items
        XCTAssertEqual(items, [.signInProblem, .allowanceUsed, .remarkableNotRunning, .alreadyOnline(count: 4)])
        XCTAssertEqual(MainNoticeKind.allCases.map(\.dismissalKey), [
            "signInProblem", "serverUnreachable", "allowanceUsed", "uploadsPaused", "remarkableNotRunning", "alreadyOnline",
        ])
    }

    func testEachKindOnItsOwn() {
        XCTAssertEqual(queue(Fixtures.signInRequiredState).items, [.signInProblem])
        XCTAssertEqual(queue(Fixtures.quotaExhaustedState).items, [.allowanceUsed])
        XCTAssertEqual(queue(Fixtures.readyState, running: false).items, [.remarkableNotRunning])
        XCTAssertEqual(queue(Fixtures.readyState, online: 12).items, [.alreadyOnline(count: 12)])

        // Allowance back, uploads still paused: the user can try again.
        var paused = Fixtures.quotaExhaustedState
        paused.quota = QuotaInfo(used: 10, limit: 200, remaining: 190, resetAt: nil, fetchedAt: Fixtures.now)
        XCTAssertEqual(queue(paused).items, [.uploadsPaused])
        paused.queue.pausedReason = .unknown("weird")
        XCTAssertEqual(queue(paused).items, [.uploadsPaused])
    }

    func testPauseReasonsTheCoreResolvesItselfSayNothing() {
        for reason in [PausedReason.offline, .rateLimited] {
            var state = Fixtures.readyState
            state.queue.pausedReason = reason
            XCTAssertEqual(queue(state).items, [], "\(reason)")
        }
    }

    func testUploadsPausedHiddenWhileSyncRuns() {
        var state = Fixtures.quotaExhaustedState
        state.quota = QuotaInfo(used: 10, limit: 200, remaining: 190, resetAt: nil, fetchedAt: Fixtures.now)
        state.sync = SyncProgress(state: .running)
        XCTAssertEqual(queue(state).items, [])
    }

    func testDismissedNoticeLeavesQueue() {
        let all = queue(everything, running: false, online: 4)
        let dismissed = queue(everything, running: false, online: 4,
                              dismissed: [MainNoticeKind.allowanceUsed.dismissalKey, "alreadyOnline"])
        XCTAssertEqual(all.items.count, 4)
        XCTAssertEqual(dismissed.items, [.signInProblem, .remarkableNotRunning])
    }

    func testDismissalIgnoresTheCount() {
        let dismissed: Set<String> = [MainNoticeKind.alreadyOnline(count: 1).dismissalKey]
        XCTAssertEqual(queue(Fixtures.readyState, online: 7, dismissed: dismissed).items, [])
    }

    func testAlreadyOnlineHiddenAtZero() {
        XCTAssertEqual(queue(Fixtures.readyState, online: 0).items, [])
        XCTAssertEqual(queue(Fixtures.readyState, online: -3).items, [])
        XCTAssertEqual(queue(Fixtures.readyState, online: 1).items, [.alreadyOnline(count: 1)])
    }

    func testCurrentIsTheFirstItem() {
        XCTAssertEqual(queue(everything, running: false).current, .signInProblem)
        XCTAssertNil(queue(Fixtures.readyState).current)
    }
}
