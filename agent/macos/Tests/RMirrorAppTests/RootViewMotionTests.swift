import XCTest
@testable import RMirrorApp

@MainActor
final class RootViewMotionTests: XCTestCase {
    func testReduceMotionSwapsScreensWithoutAnimation() {
        XCTAssertNil(RootView.stageAnimation(reduceMotion: true))
        XCTAssertNotNil(RootView.stageAnimation(reduceMotion: false))
    }
}
