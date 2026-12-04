import Combine
import Foundation

/// What the main window sends to the core for a change to the ticked notebooks.
public enum CommitKind: Equatable, Sendable {
    /// Ticks that add notebooks: save the selection and start syncing it (`POST /api/v2/sync/start`).
    case sync([String])
    /// Unticks only: save the selection without syncing (`PUT /api/v2/selection`).
    case save([String])
}

public enum CommitOutcome: Equatable, Sendable {
    case done
    /// A sync is already running: the change waits for it to finish.
    case busy
    case failed(ActionProblem)
}

/// Turns each change to the ticked notebooks into one request, at once and without ever running two
/// at a time. Quick successive ticks wait for a short pause (the debounce); a change that meets a
/// running sync is queued and sent once as a follow-up when that sync finishes.
@MainActor
public final class SelectionCommitter: ObservableObject {
    public enum Phase: Equatable {
        /// Nothing unsent.
        case idle
        /// A change was made; waiting for the pause before sending it.
        case waiting
        /// A request is in flight.
        case committing
        /// A sync was already running; the latest selection goes out when it finishes.
        case queued
        /// The last request failed. The selection stays as the user left it; it is tried again after
        /// `failedRetryInterval`, or at once with the next change.
        case failed(ActionProblem)
    }

    @Published public private(set) var phase: Phase = .idle
    /// Why the user's last change could not be saved. Set when a request fails and kept, through retries
    /// and a queued follow-up, until a request succeeds: the footer shows it.
    @Published public private(set) var unsavedProblem: ActionProblem?

    private let debounce: Duration
    private let queuedRetryInterval: Duration
    private let failedRetryInterval: Duration
    private let sleep: (Duration) async throws -> Void
    private let canRetry: @MainActor () -> Bool
    private let commit: (CommitKind) async -> CommitOutcome

    /// The selection the user wants, as last changed. While `phase` is not `.idle` the core does not have
    /// it yet: a list built afresh (after a stage round trip) shows this, not the core's selection.
    public private(set) var latest: [String] = []
    private var saved: Set<String> = []
    /// Bumped by every change and every flush; a debounce that wakes up with an older number is stale.
    private var generation = 0
    private var inFlight: Task<Void, Never>?
    /// What the request in flight sends; once it is done, that is the core's selection.
    private var sending: CommitKind?
    /// A change arrived while a request was in flight.
    private var changedWhileCommitting = false
    /// The running sync finished while the request that found it running was still in flight.
    private var syncFinishedWhileCommitting = false
    /// Numbers each stay in `.queued` or `.failed`; a retry timer from an older stay (or a started
    /// request) is stale.
    private var retryToken = 0
    /// Set by `flushForQuit`: no retry or follow-up starts a request any more.
    private var quitting = false

    public init(
        debounce: Duration = .milliseconds(500),
        queuedRetryInterval: Duration = .seconds(10),
        failedRetryInterval: Duration = .seconds(30),
        sleep: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        canRetry: @escaping @MainActor () -> Bool = { true },
        commit: @escaping (CommitKind) async -> CommitOutcome
    ) {
        self.debounce = debounce
        self.queuedRetryInterval = queuedRetryInterval
        self.failedRetryInterval = failedRetryInterval
        self.sleep = sleep
        self.canRetry = canRetry
        self.commit = commit
    }

    /// The user changed the ticks. `saved` is the selection the core has now (kept up to date by every
    /// request that succeeds).
    public func change(to selection: [String], saved: Set<String>) {
        latest = selection
        self.saved = saved
        generation += 1
        if case .failed = phase, Set(selection) == saved {
            // Reverted to what the core has: nothing is unsaved, nothing to retry.
            retryToken += 1
            unsavedProblem = nil
            phase = .idle
            return
        }
        switch phase {
        case .committing:
            changedWhileCommitting = true
        case .queued:
            break // Goes out with the follow-up once the running sync finishes.
        case .idle, .waiting, .failed:
            armDebounce()
        }
    }

    /// The running sync finished: sends the queued change, if any. If the request that found the sync
    /// running is still in flight, the follow-up goes out as soon as it answers.
    public func syncFinished() {
        switch phase {
        case .queued: if !quitting { start(kind: kind(for: latest)) }
        case .committing: syncFinishedWhileCommitting = true
        case .idle, .waiting, .failed: break
        }
    }

    /// Quitting with a change unsent: saves its removals with a plain save and returns its adds, which
    /// are never saved that way. The core has already recorded the pages of unticked notebooks as present
    /// (baseline), so a saved tick alone would never upload them, and a sync cannot outlive the app. The
    /// caller keeps the adds and syncs them at the next launch (`AppStore.replayUnsyncedAdds`).
    /// - Returns: the notebooks the user ticked that the core has not synced, in selection order.
    @discardableResult
    public func flushForQuit() async -> [String] {
        quitting = true
        generation += 1
        retryToken += 1
        while phase == .committing, let running = inFlight { await running.value }
        switch phase {
        case .waiting, .queued, .failed:
            let adds = latest.filter { !saved.contains($0) }
            let kept = latest.filter { saved.contains($0) }
            if Set(kept) != saved {
                start(kind: .save(kept))
                await inFlight?.value
            }
            return adds
        case .idle, .committing:
            return []
        }
    }

    private func kind(for selection: [String]) -> CommitKind {
        selection.contains { !saved.contains($0) } ? .sync(selection) : .save(selection)
    }

    private func armDebounce() {
        phase = .waiting
        let token = generation
        let wait = debounce
        let sleep = self.sleep
        Task { [weak self] in
            do { try await sleep(wait) } catch { return }
            guard let self, self.generation == token, self.phase == .waiting else { return }
            self.start(kind: self.kind(for: self.latest))
        }
    }

    /// A sync that is never seen running (too short to poll, or its start failed) never reports
    /// finishing: look again now and then. A failed request is tried again too (the core may be back,
    /// the user signed in again, the cloud answering).
    private func armRetry(after wait: Duration, while expected: @escaping (Phase) -> Bool) {
        retryToken += 1
        let token = retryToken
        let sleep = self.sleep
        Task { [weak self] in
            do { try await sleep(wait) } catch { return }
            guard let self, !self.quitting, self.retryToken == token, expected(self.phase) else { return }
            // Off the main stage (sign-in page, core starting) a request would only write its problem
            // there: keep the change as it is and look again later.
            guard self.canRetry() else { self.armRetry(after: wait, while: expected); return }
            self.start(kind: self.kind(for: self.latest))
        }
    }

    private func start(kind: CommitKind) {
        phase = .committing
        changedWhileCommitting = false
        syncFinishedWhileCommitting = false
        retryToken += 1
        sending = kind
        let commit = self.commit
        inFlight = Task { [weak self] in
            let outcome = await commit(kind)
            self?.finish(outcome)
        }
    }

    private func finish(_ outcome: CommitOutcome) {
        let again = changedWhileCommitting
        changedWhileCommitting = false
        if outcome == .busy, syncFinishedWhileCommitting, !quitting {
            start(kind: kind(for: latest))
            return
        }
        switch outcome {
        case .done:
            switch sending {
            case .sync(let uuids)?, .save(let uuids)?: saved = Set(uuids)
            case nil: break
            }
            unsavedProblem = nil
            phase = .idle
        case .busy:
            phase = .queued
            armRetry(after: queuedRetryInterval) { $0 == .queued }
        case .failed(let problem):
            unsavedProblem = problem
            phase = .failed(problem)
            armRetry(after: failedRetryInterval) { if case .failed = $0 { return true } else { return false } }
        }
        // Changes made during the request: a failure or "done" is followed by a fresh debounce;
        // after "busy" they simply replace the queued selection.
        if again, phase != .queued { armDebounce() }
    }
}
