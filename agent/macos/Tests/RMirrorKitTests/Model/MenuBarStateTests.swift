import XCTest
@testable import RMirrorKit

final class MenuBarStateTests: XCTestCase {
    private func queue(_ state: AppState?, running: Bool = true, online: Int = 0) -> NoticeQueue {
        NoticeQueue(state: state, remarkableRunning: running, selectionNoticeCount: online, dismissed: [])
    }

    func testNoDotWhenAllIsWell() {
        XCTAssertFalse(MenuBarState.needsAttention(queue(Fixtures.readyState)))
        XCTAssertFalse(MenuBarState.needsAttention(queue(nil)))
    }

    func testDotForSignInProblem() {
        var state = Fixtures.readyState
        state.queue.pausedReason = .signIn
        XCTAssertTrue(MenuBarState.needsAttention(queue(state)))
    }

    func testDotForUsedUpAllowance() {
        XCTAssertTrue(MenuBarState.needsAttention(queue(Fixtures.quotaExhaustedState)))
    }

    func testDotForPausedUploadsThatTryingAgainCanFix() {
        var state = Fixtures.readyState
        state.queue.pausedReason = .unknown("something_new")
        XCTAssertEqual(queue(state).items, [.uploadsPaused])
        XCTAssertTrue(MenuBarState.needsAttention(queue(state)))
    }

    func testNoDotForWindowOnlyNotices() {
        // The reMarkable app being closed and notebooks already online are for the window.
        let notices = queue(Fixtures.readyState, running: false, online: 3)
        XCTAssertEqual(notices.items, [.remarkableNotRunning, .alreadyOnline(count: 3)])
        XCTAssertFalse(MenuBarState.needsAttention(notices))
    }

    func testNoDotWhileOfflineOrRateLimited() {
        var state = Fixtures.readyState
        state.queue.pausedReason = .offline
        XCTAssertFalse(MenuBarState.needsAttention(queue(state)))
        state.queue.pausedReason = .rateLimited
        XCTAssertFalse(MenuBarState.needsAttention(queue(state)))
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
