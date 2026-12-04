import XCTest
@testable import RMirrorKit

final class TaskSleepTests: XCTestCase {
    func testConvertsDurationsToNanoseconds() {
        XCTAssertEqual(nanoseconds(of: .seconds(3)), 3_000_000_000)
        XCTAssertEqual(nanoseconds(of: .milliseconds(1_500)), 1_500_000_000)
        XCTAssertEqual(nanoseconds(of: .nanoseconds(7)), 7)
        XCTAssertEqual(nanoseconds(of: .zero), 0)
    }

    func testNegativeIsZeroAndHugeIsTheMaximum() {
        XCTAssertEqual(nanoseconds(of: .seconds(-5)), 0)
        XCTAssertEqual(nanoseconds(of: .seconds(Int64.max)), .max)
    }

    func testCancellingASleepThrowsAndReturnsPromptly() async {
        let task = Task { try await taskSleep(for: .seconds(3_600)) }
        task.cancel()
        let result = await task.result
        XCTAssertThrowsError(try result.get()) { XCTAssertTrue($0 is CancellationError) }
    }
}
