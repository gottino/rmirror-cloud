import XCTest
@testable import RMirrorKit

final class MenuBarStateTests: XCTestCase {
    private func queue(_ state: AppState?, running: Bool = true, online: Int = 0) -> NoticeQueue {
        NoticeQueue(state: state, remarkableRunning: running, selectionNoticeCount: online, dismissed: [])
    }

    func testNoDotWhenAllIsWell() {
        XCTAssertFalse(MenuBarState.needsAttention(queue(Fixtures.readyState), stage: .ready))
        XCTAssertFalse(MenuBarState.needsAttention(queue(nil), stage: .ready))
    }

    func testDotForSignInProblem() {
        var state = Fixtures.readyState
        state.queue.pausedReason = .signIn
        XCTAssertTrue(MenuBarState.needsAttention(queue(state), stage: .ready))
    }

    func testDotForUsedUpAllowance() {
        XCTAssertTrue(MenuBarState.needsAttention(queue(Fixtures.quotaExhaustedState), stage: .ready))
    }

    func testDotForPausedUploadsThatTryingAgainCanFix() {
        var state = Fixtures.readyState
        state.queue.pausedReason = .unknown("something_new")
        XCTAssertEqual(queue(state).items, [.uploadsPaused])
        XCTAssertTrue(MenuBarState.needsAttention(queue(state), stage: .ready))
    }

    func testNoDotForWindowOnlyNotices() {
        // The reMarkable app being closed and notebooks already online are for the window.
        let notices = queue(Fixtures.readyState, running: false, online: 3)
        XCTAssertEqual(notices.items, [.remarkableNotRunning, .alreadyOnline(count: 3)])
        XCTAssertFalse(MenuBarState.needsAttention(notices, stage: .ready))
    }

    func testNoDotWhileOfflineOrRateLimited() {
        var state = Fixtures.readyState
        state.queue.pausedReason = .offline
        XCTAssertFalse(MenuBarState.needsAttention(queue(state), stage: .ready))
        state.queue.pausedReason = .rateLimited
        XCTAssertFalse(MenuBarState.needsAttention(queue(state), stage: .ready))
    }

    func testDotForStagesNeedingTheUserWithNoWindow() {
        let quiet = queue(Fixtures.readyState)
        let stages: [(Stage, Bool)] = [
            (.starting, false), (.coreProblem(.portInUse), true), (.signIn(reason: .expired), true),
            (.remarkableMissing, false), (.permission, true), (.firstSync, false), (.firstSyncProgress, false), (.firstSyncResult, false),
            (.ready, false),
        ]
        for (stage, expected) in stages {
            XCTAssertEqual(MenuBarState.needsAttention(quiet, stage: stage), expected, "\(stage)")
        }
    }

    func testResumeOnlyForSignInOrQuota() {
        XCTAssertTrue(MenuBarState.offersResume(pausedReason: .signIn))
        XCTAssertTrue(MenuBarState.offersResume(pausedReason: .quota))
        XCTAssertFalse(MenuBarState.offersResume(pausedReason: .offline))
        XCTAssertFalse(MenuBarState.offersResume(pausedReason: .rateLimited))
        XCTAssertFalse(MenuBarState.offersResume(pausedReason: .unknown("x")))
        XCTAssertFalse(MenuBarState.offersResume(pausedReason: nil))
    }
}
