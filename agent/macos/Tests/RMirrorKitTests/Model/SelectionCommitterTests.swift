import XCTest
@testable import RMirrorKit

/// A sleep the test wakes by hand.
@MainActor
private final class SleepGate {
    private var waiting: [CheckedContinuation<Void, Never>] = []
    /// Every pause asked for, in order.
    private(set) var durations: [Duration] = []
    var sleepers: Int { waiting.count }
    func sleep(_ duration: Duration) async throws {
        durations.append(duration)
        await withCheckedContinuation { waiting.append($0) }
    }
    func releaseAll() {
        let all = waiting
        waiting = []
        all.forEach { $0.resume() }
    }
}

@MainActor
final class SelectionCommitterTests: XCTestCase {
    private var gate = SleepGate()
    private var commits: [CommitKind] = []
    private var outcomes: [CommitOutcome] = []

    private func makeCommitter() -> SelectionCommitter {
        gate = SleepGate()
        commits = []
        outcomes = []
        return SelectionCommitter(sleep: { [gate] in try await gate.sleep($0) }, commit: { [unowned self] kind in
            self.commits.append(kind)
            return self.outcomes.isEmpty ? .done : self.outcomes.removeFirst()
        })
    }

    private func waitUntil(_ condition: @MainActor () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        let deadline = Date().addingTimeInterval(3)
        while !condition() {
            if Date() > deadline { XCTFail("timed out", file: file, line: line); return }
            try? await Task.sleep(nanoseconds: 2_000_000)
        }
    }

    /// Ticks, lets the debounce pass and waits for the commit to be sent and answered.
    private func tick(_ committer: SelectionCommitter, _ selection: [String], saved: Set<String> = []) async {
        let before = commits.count
        let sleeping = gate.sleepers // a retry timer may be waiting already
        committer.change(to: selection, saved: saved)
        await waitUntil { self.gate.sleepers > sleeping }
        gate.releaseAll()
        await waitUntil { self.commits.count > before && committer.phase != .committing }
    }

    func testRapidTicksDebounceToOneCommit() async {
        let committer = makeCommitter()
        committer.change(to: ["a"], saved: [])
        committer.change(to: ["a", "b"], saved: [])
        committer.change(to: ["a", "b", "c"], saved: [])
        XCTAssertEqual(committer.phase, .waiting)
        await waitUntil { self.gate.sleepers == 3 }
        gate.releaseAll()
        await waitUntil { committer.phase == .idle }
        XCTAssertEqual(commits, [.sync(["a", "b", "c"])])
    }

    func testAddingNotebookCommitsAsSync() async {
        let committer = makeCommitter()
        await tick(committer, ["a", "b"], saved: ["a"])
        XCTAssertEqual(commits, [.sync(["a", "b"])])
    }

    func testUntickOnlyCommitsAsSave() async {
        let committer = makeCommitter()
        await tick(committer, ["a"], saved: ["a", "b"])
        XCTAssertEqual(commits, [.save(["a"])])
        await tick(committer, [], saved: ["a"])
        XCTAssertEqual(commits.last, .save([]))
    }

    func testBusyQueuesOneFollowUp() async {
        let committer = makeCommitter()
        outcomes = [.busy]
        await tick(committer, ["a"])
        XCTAssertEqual(committer.phase, .queued)

        committer.change(to: ["a", "b"], saved: [])
        committer.change(to: ["a", "b", "c"], saved: [])
        try? await Task.sleep(nanoseconds: 30_000_000)
        XCTAssertEqual(gate.sleepers, 1, "only the retry timer is armed while queued")
        XCTAssertEqual(commits.count, 1)
        XCTAssertEqual(committer.phase, .queued)

        committer.syncFinished()
        await waitUntil { committer.phase == .idle }
        XCTAssertEqual(commits, [.sync(["a"]), .sync(["a", "b", "c"])])

        committer.syncFinished()
        try? await Task.sleep(nanoseconds: 30_000_000)
        XCTAssertEqual(commits.count, 2, "syncFinished with nothing queued sends nothing")
    }

    func testFailedCommitKeepsDraftAndRetriesOnNextChange() async {
        let committer = makeCommitter()
        outcomes = [.failed(.notSignedIn)]
        await tick(committer, ["a"])
        XCTAssertEqual(committer.phase, .failed(.notSignedIn))

        await tick(committer, ["a", "b"])
        XCTAssertEqual(commits, [.sync(["a"]), .sync(["a", "b"])])
        XCTAssertEqual(committer.phase, .idle)
    }

    func testFailedCommitIsRetriedAfterTheFailedRetryInterval() async {
        gate = SleepGate()
        commits = []
        outcomes = [.failed(.cloudUnavailable), .failed(.cloudUnavailable)]
        let committer = SelectionCommitter(failedRetryInterval: .seconds(30), sleep: { [gate] in try await gate.sleep($0) },
                                           commit: { [unowned self] kind in
            self.commits.append(kind)
            return self.outcomes.isEmpty ? .done : self.outcomes.removeFirst()
        })
        await tick(committer, ["a"])
        XCTAssertEqual(committer.phase, .failed(.cloudUnavailable))
        await waitUntil { self.gate.sleepers == 1 }
        XCTAssertEqual(gate.durations.last, .seconds(30))

        gate.releaseAll()
        await waitUntil { self.commits.count == 2 && committer.phase != .committing }
        XCTAssertEqual(committer.phase, .failed(.cloudUnavailable), "failed again: armed again")
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { committer.phase == .idle }
        XCTAssertEqual(commits, [.sync(["a"]), .sync(["a"]), .sync(["a"])])
    }

    func testRetryWaitsWhileTheAppIsNotOnTheMainStage() async {
        gate = SleepGate()
        commits = []
        outcomes = [.failed(.notSignedIn)]
        var onMainStage = false
        let committer = SelectionCommitter(failedRetryInterval: .seconds(30), sleep: { [gate] in try await gate.sleep($0) },
                                           canRetry: { onMainStage },
                                           commit: { [unowned self] kind in
            self.commits.append(kind)
            return self.outcomes.isEmpty ? .done : self.outcomes.removeFirst()
        })
        await tick(committer, ["a"])
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { self.gate.sleepers == 1 }
        XCTAssertEqual(commits.count, 1, "no request, so nothing writes a problem, while off the main stage")
        XCTAssertEqual(committer.phase, .failed(.notSignedIn), "still failed, retry armed again")

        onMainStage = true
        gate.releaseAll()
        await waitUntil { committer.phase == .idle }
        XCTAssertEqual(commits, [.sync(["a"]), .sync(["a"])])
    }

    func testRevertingAFailedChangeClearsItAndStopsTheRetry() async {
        let committer = makeCommitter()
        outcomes = [.failed(.cloudUnavailable)]
        await tick(committer, ["a"], saved: ["x"])
        XCTAssertEqual(committer.phase, .failed(.cloudUnavailable))
        await waitUntil { self.gate.sleepers == 1 }

        committer.change(to: ["x"], saved: ["x"])
        XCTAssertEqual(committer.phase, .idle)
        XCTAssertNil(committer.unsavedProblem)
        gate.releaseAll()
        try? await Task.sleep(nanoseconds: 30_000_000)
        XCTAssertEqual(commits.count, 1, "no no-op request, neither from the debounce nor the old retry")
        XCTAssertEqual(committer.phase, .idle)
    }

    func testAStaleFailedRetryDoesNothingAfterANewChange() async {
        let committer = makeCommitter()
        outcomes = [.failed(.other)]
        await tick(committer, ["a"])
        await waitUntil { self.gate.sleepers == 1 }
        // A new change before the retry: its own debounce sends it; the old retry timer is stale.
        await tick(committer, ["a", "b"])
        await waitUntil { committer.phase == .idle }
        gate.releaseAll()
        try? await Task.sleep(nanoseconds: 30_000_000)
        XCTAssertEqual(commits, [.sync(["a"]), .sync(["a", "b"])])
    }

    func testUnsavedProblemStaysUntilACommitSucceeds() async {
        let committer = makeCommitter()
        XCTAssertNil(committer.unsavedProblem)
        outcomes = [.failed(.notSignedIn), .busy]
        await tick(committer, ["a"])
        XCTAssertEqual(committer.unsavedProblem, .notSignedIn)

        // The retry finds a sync running: queued, still not saved.
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { committer.phase == .queued }
        XCTAssertEqual(committer.unsavedProblem, .notSignedIn)

        committer.syncFinished()
        await waitUntil { committer.phase == .idle }
        XCTAssertNil(committer.unsavedProblem)
    }

    func testChangeDuringCommitRearmsDebounceAfterIt() async {
        gate = SleepGate()
        let releaseCommit = AsyncGate()
        let recorder = Recorder()
        let slow = SelectionCommitter(sleep: { [gate] in try await gate.sleep($0) }, commit: { kind in
            recorder.kinds.append(kind)
            if recorder.kinds.count == 1 { await releaseCommit.wait() }
            return .done
        })
        slow.change(to: ["a"], saved: [])
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { slow.phase == .committing }

        slow.change(to: ["a", "b"], saved: [])
        XCTAssertEqual(slow.phase, .committing)
        XCTAssertEqual(recorder.kinds.count, 1, "never two commits at once")
        releaseCommit.open()
        await waitUntil { slow.phase == .waiting }
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { slow.phase == .idle }
        XCTAssertEqual(recorder.kinds, [.sync(["a"]), .sync(["a", "b"])])
    }

    /// A committer whose first commit waits for `release` and answers `first`; later ones answer `.done`.
    private func slowCommitter(first: CommitOutcome, release: AsyncGate, recorder: Recorder) -> SelectionCommitter {
        gate = SleepGate()
        return SelectionCommitter(sleep: { [gate] in try await gate.sleep($0) }, commit: { kind in
            recorder.kinds.append(kind)
            if recorder.kinds.count == 1 {
                await release.wait()
                return first
            }
            return .done
        })
    }

    func testSyncFinishedWhileCommittingRunsFollowUpAfterBusy() async {
        let release = AsyncGate(), recorder = Recorder()
        let committer = slowCommitter(first: .busy, release: release, recorder: recorder)
        committer.change(to: ["a"], saved: [])
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { committer.phase == .committing }
        committer.syncFinished()
        release.open()
        await waitUntil { committer.phase == .idle }
        XCTAssertEqual(recorder.kinds, [.sync(["a"]), .sync(["a"])])
    }

    func testSyncFinishedWhileWaitingOrIdleDoesNothing() async {
        let committer = makeCommitter()
        committer.syncFinished()
        XCTAssertEqual(committer.phase, .idle)
        committer.change(to: ["a"], saved: [])
        committer.syncFinished()
        XCTAssertEqual(committer.phase, .waiting)
        XCTAssertTrue(commits.isEmpty)
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { committer.phase == .idle }
        XCTAssertEqual(commits, [.sync(["a"])], "an early syncFinished must not be remembered")
    }

    func testQueuedChangeRetriesAfterTheInterval() async {
        let committer = makeCommitter()
        outcomes = [.busy, .busy]
        await tick(committer, ["a"])
        XCTAssertEqual(committer.phase, .queued)
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { self.commits.count == 2 && committer.phase == .queued }
        XCTAssertEqual(commits, [.sync(["a"]), .sync(["a"])])
        // Busy again: the timer is armed again, and this time the retry goes through.
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { committer.phase == .idle }
        XCTAssertEqual(commits.count, 3)
    }

    func testSyncFinishedStartsFollowUpOnceAndStalesTheRetryTimer() async {
        let committer = makeCommitter()
        outcomes = [.busy]
        await tick(committer, ["a"])
        committer.syncFinished()
        await waitUntil { committer.phase == .idle }
        gate.releaseAll()
        try? await Task.sleep(nanoseconds: 30_000_000)
        XCTAssertEqual(commits.count, 2)
    }

    // MARK: Quitting (a tick that adds notebooks is never saved by PUT: the core has baselined their pages,
    // so only `sync/start` uploads them. The adds are handed back to be synced at the next launch.)

    func testFlushForQuitFromFailedKeepsTheAddsForTheNextLaunch() async {
        let committer = makeCommitter()
        outcomes = [.failed(.coreUnreachable)]
        await tick(committer, ["a", "b"])
        let adds = await committer.flushForQuit()
        XCTAssertEqual(adds, ["a", "b"])
        XCTAssertEqual(commits, [.sync(["a", "b"])], "nothing saved: there is nothing to remove")
    }

    func testFlushForQuitWhileCommittingWaitsThenKeepsOnlyTheLaterAdd() async {
        let release = AsyncGate(), recorder = Recorder()
        let committer = slowCommitter(first: .done, release: release, recorder: recorder)
        committer.change(to: ["a"], saved: [])
        await waitUntil { self.gate.sleepers == 1 }
        gate.releaseAll()
        await waitUntil { committer.phase == .committing }
        committer.change(to: ["a", "b"], saved: [])
        let flush = Task { await committer.flushForQuit() }
        release.open()
        let adds = await flush.value
        XCTAssertEqual(adds, ["b"], "\"a\" was synced by the request in flight")
        XCTAssertEqual(recorder.kinds, [.sync(["a"])])
    }

    func testFlushForQuitKeepsAQueuedAdd() async {
        let committer = makeCommitter()
        outcomes = [.busy]
        await tick(committer, ["a"])
        committer.change(to: ["a", "b"], saved: [])
        let adds = await committer.flushForQuit()
        XCTAssertEqual(adds, ["a", "b"])
        XCTAssertEqual(commits, [.sync(["a"])])
    }

    func testFlushForQuitSavesRemovalsAndKeepsAddsApart() async {
        let committer = makeCommitter()
        outcomes = [.busy]
        await tick(committer, ["a", "c"], saved: ["a", "b"])
        let adds = await committer.flushForQuit()
        XCTAssertEqual(adds, ["c"])
        XCTAssertEqual(commits, [.sync(["a", "c"]), .save(["a"])], "only the removal of \"b\" is saved")
    }

    func testFlushForQuitSavesAnUntickOnly() async {
        let committer = makeCommitter()
        committer.change(to: ["a"], saved: ["a", "b"])
        let adds = await committer.flushForQuit()
        XCTAssertEqual(adds, [])
        XCTAssertEqual(commits, [.save(["a"])])
    }

    func testFlushForQuitKeepsAnAddStillWaitingForTheDebounce() async {
        let committer = makeCommitter()
        committer.change(to: ["a"], saved: [])
        let adds = await committer.flushForQuit()
        XCTAssertEqual(adds, ["a"])
        XCTAssertTrue(commits.isEmpty)
        gate.releaseAll()
        try? await Task.sleep(nanoseconds: 30_000_000)
        XCTAssertTrue(commits.isEmpty, "the stale debounce must not commit")
    }

    func testNothingStartsByItselfOnceQuitting() async {
        let committer = makeCommitter()
        outcomes = [.failed(.cloudUnavailable)]
        await tick(committer, ["a"])
        await waitUntil { self.gate.sleepers == 1 }
        let adds = await committer.flushForQuit()
        XCTAssertEqual(adds, ["a"])
        gate.releaseAll()
        committer.syncFinished()
        try? await Task.sleep(nanoseconds: 30_000_000)
        XCTAssertEqual(commits, [.sync(["a"])], "no retry while quitting: the sync could not finish")
    }

    func testFlushForQuitWhenIdleCommitsNothing() async {
        let committer = makeCommitter()
        let none = await committer.flushForQuit()
        XCTAssertEqual(none, [])
        XCTAssertTrue(commits.isEmpty)
        await tick(committer, ["a"])
        let after = await committer.flushForQuit()
        XCTAssertEqual(after, [])
        XCTAssertEqual(commits.count, 1)
    }
}

@MainActor
private final class Recorder { var kinds: [CommitKind] = [] }

@MainActor
private final class AsyncGate {
    private var isOpen = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    func wait() async {
        if isOpen { return }
        await withCheckedContinuation { waiting.append($0) }
    }
    func open() {
        isOpen = true
        waiting.forEach { $0.resume() }
        waiting = []
    }
}
