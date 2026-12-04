import Foundation

/// What the first-page screen shows once a first notebook has synced.
public enum FirstPage: Equatable, Sendable {
    /// The newest page of the notebook, its recognised text and the page as a PDF.
    case ready(notebookName: String, page: PageSummary, pageCount: Int, pdf: Data)
    /// No page to show: the text did not arrive in time, was not made, or something went wrong.
    case fallback
}

/// Fetches the newest page of a freshly synced notebook, waits (politely) for its text and then its PDF.
/// Never throws and never hangs: every failure, the timeout and a cancelled task all end in `.fallback`.
/// `timeout` bounds the real waiting, API calls included: each call is raced against what is left of it.
public struct FirstPageLoader: Sendable {
    private let api: LocalAPI
    private let timeout: Duration
    private let poll: Duration
    private let sleep: @Sendable (Duration) async throws -> Void
    private let now: @Sendable () -> ContinuousClock.Instant

    /// `sleep` and `now` are injectable so tests run instantly.
    public init(api: LocalAPI, timeout: Duration = .seconds(30), poll: Duration = .seconds(3),
                sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
                now: @escaping @Sendable () -> ContinuousClock.Instant = { ContinuousClock().now }) {
        self.api = api
        self.timeout = timeout
        self.poll = poll
        self.sleep = sleep
        self.now = now
    }

    /// The notebook the first-page screen shows: the first one in the first-sync selection (the saved
    /// selection, in list order) that has pages on the server. `syncedPages` rather than `pageCount`, so a
    /// notebook whose upload did not happen is not waited for. Nil when there is none (the fallback screen).
    public static func candidate(in notebooks: [NotebookEntry]) -> NotebookEntry? {
        notebooks.first { $0.selected && $0.syncedPages > 0 }
    }

    public func load(notebook: NotebookEntry) async -> FirstPage {
        let start = now()
        let uuid = notebook.uuid
        let api = self.api
        while true {
            if Task.isCancelled || now() - start >= timeout { return .fallback }
            guard let listing = await bounded(since: start, { try await api.notebookPages(uuid: uuid, offset: 0, limit: 1, order: .desc) })
            else { return .fallback }
            if let page = listing.pages.first {
                switch page.ocrStatus {
                case "completed":
                    if let text = page.ocrText, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        let id = page.id
                        guard let pdf = await bounded(since: start, { try await api.pagePDF(id: id) }), !Task.isCancelled
                        else { return .fallback }
                        return .ready(notebookName: notebook.name, page: page, pageCount: listing.total, pdf: pdf)
                    }
                case "pending_quota", "failed", "skipped":
                    return .fallback
                default:
                    break // not yet: still being read
                }
            }
            let left = timeout - (now() - start)
            if left <= .zero { return .fallback }
            do { try await sleep(min(poll, left)) } catch { return .fallback }
        }
    }

    /// Runs `operation` against what is left of the budget; nil if it fails, is cancelled or runs out of time.
    private func bounded<T: Sendable>(since start: ContinuousClock.Instant,
                                      _ operation: @escaping @Sendable () async throws -> T) async -> T? {
        let deadline = start.advanced(by: timeout)
        let sleep = self.sleep, now = self.now
        return await withTaskGroup(of: T?.self) { group in
            group.addTask { try? await operation() }
            group.addTask {
                while !Task.isCancelled {
                    guard (try? await sleep(max(deadline - now(), .zero))) != nil else { return nil }
                    if now() >= deadline { return nil }
                    await Task.yield()
                }
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }
}

extension SyncProgress {
    /// True once the sync has ended with an outcome. While it runs (or before it has one) the first-page
    /// screen shows no result title or counts: they would say "Sync finished" mid-sync.
    public var hasFinishedResult: Bool { state != .running && outcome != nil }
}
