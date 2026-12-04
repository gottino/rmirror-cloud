import XCTest
@testable import RMirrorKit

final class NotificationPlannerTests: XCTestCase {
    private let now = Fixtures.now
    private var planner = NotificationPlanner()

    private func evaluate(_ state: AppState?, lastSeen: Date? = Fixtures.now, ticked: Bool = true) -> [ProblemNotification] {
        planner.evaluate(state: state, lastSeenRemarkableRunning: lastSeen, now: now, hasTickedNotebooks: ticked)
    }

    private func exhausted(pending: Int, remaining: Int = 0) -> AppState {
        var state = Fixtures.readyState
        state.quota = QuotaInfo(used: 200, limit: 200, remaining: remaining)
        state.queue.pending = pending
        return state
    }

    func testSignInExpiredPostsOnce() {
        XCTAssertEqual(evaluate(Fixtures.signInRequiredState), [.signInExpired])
        XCTAssertEqual(evaluate(Fixtures.signInRequiredState), [])
        XCTAssertEqual(evaluate(Fixtures.signInRequiredState), [])
    }

    func testSignInExpiredAgainAfterRecoveryPostsAgain() {
        XCTAssertEqual(evaluate(Fixtures.signInRequiredState), [.signInExpired])
        XCTAssertEqual(evaluate(Fixtures.readyState), [])
        XCTAssertEqual(evaluate(Fixtures.signInRequiredState), [.signInExpired])
    }

    func testFlappingQuotaPostsOnce() {
        XCTAssertEqual(evaluate(exhausted(pending: 4)), [.pagesUsedUp])
        XCTAssertEqual(evaluate(exhausted(pending: 4)), [])
        XCTAssertEqual(evaluate(exhausted(pending: 6)), [])
        // Cleared and exhausted again: a new occurrence.
        XCTAssertEqual(evaluate(exhausted(pending: 4, remaining: 5)), [])
        XCTAssertEqual(evaluate(exhausted(pending: 4)), [.pagesUsedUp])
    }

    func testUsedUpNeedsPagesWaitingAndALimit() {
        XCTAssertEqual(evaluate(exhausted(pending: 0)), [])
        var unlimited = exhausted(pending: 3)
        unlimited.quota = QuotaInfo(used: 9, limit: -1, remaining: nil)
        XCTAssertEqual(evaluate(unlimited), [])
    }

    func testNoRemarkableNeedsTickedNotebooks() {
        let longAgo = now.addingTimeInterval(-10 * 86_400)
        XCTAssertEqual(evaluate(Fixtures.readyState, lastSeen: longAgo, ticked: false), [])
        XCTAssertEqual(evaluate(Fixtures.readyState, lastSeen: longAgo, ticked: true), [.noRemarkableForDays])
        XCTAssertEqual(evaluate(Fixtures.readyState, lastSeen: longAgo, ticked: true), [])
    }

    func testNoRemarkableAfterThreeDays() {
        XCTAssertEqual(evaluate(Fixtures.readyState, lastSeen: now.addingTimeInterval(-3 * 86_400)), [],
                       "exactly 3 days is not more than 3 days")
        XCTAssertEqual(evaluate(Fixtures.readyState, lastSeen: now.addingTimeInterval(-3 * 86_400 - 1)),
                       [.noRemarkableForDays])
        var never = NotificationPlanner()
        XCTAssertEqual(never.evaluate(state: Fixtures.readyState, lastSeenRemarkableRunning: nil, now: now,
                                      hasTickedNotebooks: true), [], "never seen: nothing to measure from")
    }

    func testUnknownStateChangesNothing() {
        XCTAssertEqual(evaluate(Fixtures.signInRequiredState), [.signInExpired])
        XCTAssertEqual(evaluate(nil), [])
        XCTAssertEqual(evaluate(Fixtures.signInRequiredState), [], "a missed poll is not a recovery")
    }

    func testSeveralProblemsAtOnceComeInOrder() {
        var state = exhausted(pending: 2)
        state.auth.signInRequired = true
        XCTAssertEqual(evaluate(state, lastSeen: now.addingTimeInterval(-5 * 86_400)),
                       [.signInExpired, .noRemarkableForDays, .pagesUsedUp])
    }
}

final class NotifierPolicyTests: XCTestCase {
    private let app = URL(fileURLWithPath: "/Applications/rMirror.app")
    private let bare = URL(fileURLWithPath: "/tmp/.build/debug")

    func testNoBundleNoNotifications() {
        XCTAssertFalse(NotifierPolicy.hasAppBundle(bundleURL: bare))
        XCTAssertFalse(NotifierPolicy.mayPost(bundleURL: bare, notifyProblems: true, authorized: true))
        XCTAssertFalse(NotifierPolicy.shouldRequestPermission(stage: .ready, alreadyAsked: false, bundleURL: bare))
        XCTAssertTrue(NotifierPolicy.mayPost(bundleURL: app, notifyProblems: true, authorized: true))
    }

    func testSettingAndAuthorizationSwitchPostingOff() {
        XCTAssertFalse(NotifierPolicy.mayPost(bundleURL: app, notifyProblems: false, authorized: true))
        XCTAssertFalse(NotifierPolicy.mayPost(bundleURL: app, notifyProblems: true, authorized: false))
    }

    func testPermissionAskedOnceAtTheFirstReadyStage() {
        func ask(_ stage: Stage, asked: Bool = false) -> Bool {
            NotifierPolicy.shouldRequestPermission(stage: stage, alreadyAsked: asked, bundleURL: app)
        }
        XCTAssertTrue(ask(.ready), "after the first sync, or the first launch of an upgraded app")
        XCTAssertFalse(ask(.ready, asked: true))
        XCTAssertFalse(ask(.starting), "never at launch")
        XCTAssertFalse(ask(.firstSyncResult))
        XCTAssertFalse(ask(.signIn(reason: .expired)))
    }

    func testProblemHeldWhilePostingIsNotAllowedIsAnnouncedOnceWhenItIs() {
        var planner = NotificationPlanner()
        func run(_ canPost: Bool) -> [ProblemNotification] {
            planner.evaluate(state: Fixtures.signInRequiredState, lastSeenRemarkableRunning: Fixtures.now,
                             now: Fixtures.now, hasTickedNotebooks: true, canPost: canPost)
        }
        XCTAssertEqual(run(false), [])
        XCTAssertEqual(run(false), [])
        XCTAssertEqual(run(true), [.signInExpired])
        XCTAssertEqual(run(true), [])
    }
}
