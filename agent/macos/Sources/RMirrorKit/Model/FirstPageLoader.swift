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
public struct FirstPageLoader: Sendable {
    private let api: LocalAPI
    private let timeout: Duration
    private let poll: Duration
    private let sleep: @Sendable (Duration) async throws -> Void

    /// `sleep` is injectable so tests run instantly. Time spent waiting is the sum of the pauses the loader asked for.
    public init(api: LocalAPI, timeout: Duration = .seconds(30), poll: Duration = .seconds(3),
                sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) {
        self.api = api
        self.timeout = timeout
        self.poll = poll
        self.sleep = sleep
    }

    public func load(notebook: NotebookEntry) async -> FirstPage {
        var waited: Duration = .zero
        while true {
            if Task.isCancelled { return .fallback }
            let listing: NotebookPages
            do {
                listing = try await api.notebookPages(uuid: notebook.uuid, offset: 0, limit: 1, order: .desc)
            } catch {
                return .fallback
            }
            if let page = listing.pages.first {
                switch page.ocrStatus {
                case "completed":
                    if let text = page.ocrText, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        guard let pdf = try? await api.pagePDF(id: page.id), !Task.isCancelled else { return .fallback }
                        return .ready(notebookName: notebook.name, page: page, pageCount: listing.total, pdf: pdf)
                    }
                case "pending_quota", "failed", "skipped":
                    return .fallback
                default:
                    break // not yet: still being read
                }
            }
            if waited >= timeout { return .fallback }
            do { try await sleep(poll) } catch { return .fallback }
            waited += poll
        }
    }
}
