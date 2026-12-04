import Foundation

/// What the first-page screen shows once a first notebook has synced.
public enum FirstPage: Equatable, Sendable {
    /// The newest page of the notebook, its recognised text and the page as a PDF.
    case ready(notebookName: String, page: PageSummary, pageCount: Int, pdf: Data)
    /// No page to show: the text did not arrive in time, was not made, or something went wrong.
    case fallback
}

/// Fetches the newest page with text of a freshly synced notebook, waits (politely) for one and then its PDF.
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

    /// How many of the newest pages are looked at. The newest page is often not one to show: a blank
    /// page at the end of the notebook has no `.rm` file (a `not_synced` stub forever) or no text.
    static let window = 10

    /// Statuses after which a page's text will not come (the allowance is used up, or it was not read).
    private static let finalStatuses: Set<String> = ["pending_quota", "failed", "skipped"]

    /// The newest page with recognised text, if any.
    static func pageToShow(in pages: [PageSummary]) -> PageSummary? {
        pages.first { $0.ocrStatus == "completed" && !($0.ocrText ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    /// True when nothing in the window can still bring a page to show: some page's text will never
    /// come, and none is still being read. Blank pages and `not_synced` stubs do not count either way.
    static func nothingToWaitFor(in pages: [PageSummary]) -> Bool {
        let real = pages.filter { $0.ocrStatus != "not_synced" && $0.ocrStatus != "completed" }
        return !real.isEmpty && real.allSatisfy { finalStatuses.contains($0.ocrStatus) }
    }

    /// Looks at the newest pages (`window`, newest first) and shows the newest one with text. Keeps
    /// looking every `poll` while none has any, within `timeout`; a listing that fails is tried again.
    public func load(notebook: NotebookEntry) async -> FirstPage {
        let start = now()
        let uuid = notebook.uuid
        let api = self.api
        let limit = Self.window
        while true {
            if Task.isCancelled || now() - start >= timeout { return .fallback }
            if let listing = await bounded(since: start, { try await api.notebookPages(uuid: uuid, offset: 0, limit: limit, order: .desc) }) {
                if let page = Self.pageToShow(in: listing.pages) {
                    let id = page.id
                    guard let pdf = await bounded(since: start, { try await api.pagePDF(id: id) }), !Task.isCancelled
                    else { return .fallback }
                    return .ready(notebookName: notebook.name, page: page, pageCount: listing.total, pdf: pdf)
                }
                if Self.nothingToWaitFor(in: listing.pages) { return .fallback }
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
                await Self.wait(until: deadline, sleep: sleep, now: now)
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }

    /// Returns once `deadline` has passed or the task is cancelled. Kept out of the generic task-group
    /// closure in `bounded` on purpose: Swift 6.2 and 6.3 debug builds miscompiled this loop inline
    /// there, and a cancelled sleep aborted the process ("freed pointer was not the last allocation").
    private static func wait(until deadline: ContinuousClock.Instant,
                             sleep: @Sendable (Duration) async throws -> Void,
                             now: @Sendable () -> ContinuousClock.Instant) async {
        while !Task.isCancelled {
            do { try await sleep(max(deadline - now(), .zero)) } catch { return }
            if now() >= deadline { return }
            await Task.yield()
        }
    }
}

extension SyncProgress {
    /// True once the sync has ended with an outcome. While it runs (or before it has one) the first-page
    /// screen shows no result title or counts: they would say "Sync finished" mid-sync.
    public var hasFinishedResult: Bool { state != .running && outcome != nil }
}
