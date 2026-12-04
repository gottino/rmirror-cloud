import Foundation

/// Sleeps for `duration`, or throws `CancellationError` when the task is cancelled. Use this instead of
/// `Task.sleep(for:)` everywhere in the app.
///
/// `Task.sleep(for:)` is generic over the clock and is compiled into our own module. Built with Swift 6.2
/// or 6.3 (Xcode 26, the CI runners), a cancelled sleep left a task allocation behind and the caller
/// aborted with "freed pointer was not the last allocation". `Task.sleep(nanoseconds:)` lives in the
/// runtime and does not have that problem.
public func taskSleep(for duration: Duration) async throws {
    try await Task.sleep(nanoseconds: nanoseconds(of: duration))
}

/// `duration` in whole nanoseconds: negative durations are zero, ones too long for `UInt64` the maximum.
func nanoseconds(of duration: Duration) -> UInt64 {
    let (seconds, attoseconds) = duration.components
    guard seconds >= 0 else { return 0 }
    let limit = UInt64.max / 1_000_000_000
    guard UInt64(seconds) < limit else { return .max }
    return UInt64(seconds) * 1_000_000_000 + UInt64(max(attoseconds, 0) / 1_000_000_000)
}
