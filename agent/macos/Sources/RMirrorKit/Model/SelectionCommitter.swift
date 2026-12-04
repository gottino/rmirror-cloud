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
        /// The last request failed. The selection stays as the user left it; the next change tries again.
        case failed(ActionProblem)
    }

    @Published public private(set) var phase: Phase = .idle

    private let debounce: Duration
    private let sleep: (Duration) async throws -> Void
    private let commit: (CommitKind) async -> CommitOutcome

    private var latest: [String] = []
    private var saved: Set<String> = []
    /// Bumped by every change and every flush; a debounce that wakes up with an older number is stale.
    private var generation = 0
    private var inFlight: Task<Void, Never>?
    /// A change arrived while a request was in flight.
    private var changedWhileCommitting = false

    public init(
        debounce: Duration = .milliseconds(500),
        sleep: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        commit: @escaping (CommitKind) async -> CommitOutcome
    ) {
        self.debounce = debounce
        self.sleep = sleep
        self.commit = commit
    }

    /// The user changed the ticks. `saved` is the selection the core has now.
    public func change(to selection: [String], saved: Set<String>) {
        latest = selection
        self.saved = saved
        generation += 1
        switch phase {
        case .committing:
            changedWhileCommitting = true
        case .queued:
            break // Goes out with the follow-up once the running sync finishes.
        case .idle, .waiting, .failed:
            armDebounce()
        }
    }

    /// The running sync finished: sends the queued change, if any.
    public func syncFinished() {
        guard phase == .queued else { return }
        start(kind: kind(for: latest))
    }

    /// Quitting: sends whatever is still unsent as a plain save (a sync cannot outlive the app).
    public func flushForQuit() async {
        generation += 1
        await inFlight?.value
        switch phase {
        case .waiting, .queued, .failed:
            start(kind: .save(latest))
            await inFlight?.value
        case .idle, .committing:
            break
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

    private func start(kind: CommitKind) {
        phase = .committing
        changedWhileCommitting = false
        let commit = self.commit
        inFlight = Task { [weak self] in
            let outcome = await commit(kind)
            self?.finish(outcome)
        }
    }

    private func finish(_ outcome: CommitOutcome) {
        let again = changedWhileCommitting
        changedWhileCommitting = false
        switch outcome {
        case .done: phase = .idle
        case .busy: phase = .queued
        case .failed(let problem): phase = .failed(problem)
        }
        // Changes made during the request: a failure or "done" is followed by a fresh debounce;
        // after "busy" they simply replace the queued selection.
        if again, phase != .queued { armDebounce() }
    }
}
