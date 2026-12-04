import XCTest
@testable import RMirrorKit

final class FirstPageLoaderTests: XCTestCase {
    private let notebook = Fixtures.readyNotebooks.notebooks[0]

    private func listing(_ status: String, text: String?, total: Int = 12) -> NotebookPages {
        NotebookPages(pages: [PageSummary(id: 77, pageNumber: total, ocrStatus: status, ocrText: text)],
                      total: total, hasMore: total > 1)
    }

    /// A clock the tests move by hand. `sleep` is the loader's poll sleep: it moves the clock by the pause.
    /// The loader's budget race also sleeps; that only fires (moving the clock to the deadline) once `raceFires` is set,
    /// otherwise it waits until the operation wins and cancels it.
    private final class FakeTime: @unchecked Sendable {
        private let lock = NSLock()
        private var offset: Duration = .zero
        private var _raceFires = false
        let origin = ContinuousClock().now
        var raceFires: Bool {
            get { lock.lock(); defer { lock.unlock() }; return _raceFires }
            set { lock.lock(); defer { lock.unlock() }; _raceFires = newValue }
        }
        func advance(_ d: Duration) { lock.lock(); offset += d; lock.unlock() }
        func now() -> ContinuousClock.Instant { lock.lock(); defer { lock.unlock() }; return origin.advanced(by: offset) }
        func sleep(_ d: Duration, poll: Duration) async throws {
            if d <= poll { advance(d); return }
            // A budget race waits here until the test says the budget runs out (or the race is cancelled).
            // The wait only decides when the race may fire, never whether the operation got to run first.
            while !raceFires {
                try Task.checkCancellation()
                try await Task.sleep(nanoseconds: 1_000_000)
            }
            advance(d)
        }
    }

    private func loader(_ api: LocalAPI, timeout: Duration = .seconds(30), time: FakeTime = FakeTime()) -> FirstPageLoader {
        FirstPageLoader(api: api, timeout: timeout, poll: .seconds(3),
                        sleep: { try await time.sleep($0, poll: .seconds(3)) }, now: { time.now() })
    }

    func testReadyWhenTextArrivesOnSecondPoll() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("pending", text: nil))
        // The text turns up with the second look.
        mock.onNotebookPages = {
            if mock.calls.count >= 2 { mock.notebookPagesResult = .success(self.listing("completed", text: "Hello")) }
        }
        let result = await loader(mock).load(notebook: notebook)
        XCTAssertEqual(result, .ready(notebookName: notebook.name,
                                      page: PageSummary(id: 77, pageNumber: 12, ocrStatus: "completed", ocrText: "Hello"),
                                      pageCount: 12, pdf: Data("%PDF-1.4 mock".utf8)))
        XCTAssertEqual(mock.calls.filter { if case .notebookPages = $0 { return true } else { return false } }.count, 2)
    }

    func testAsksForTheNewestPage() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("completed", text: "Hi"))
        _ = await loader(mock).load(notebook: notebook)
        XCTAssertEqual(mock.calls, [.notebookPages(uuid: notebook.uuid, offset: 0, limit: 10, order: .desc), .pagePDF(id: 77)])
    }

    /// The newest pages, newest first: (page number, status, text).
    private func window(_ pages: [(Int, String, String?)], total: Int = 12) -> NotebookPages {
        NotebookPages(pages: pages.map { PageSummary(id: 100 + $0.0, pageNumber: $0.0, ocrStatus: $0.1, ocrText: $0.2) },
                      total: total, hasMore: true)
    }

    func testTrailingBlankPageIsSkipped() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(window([(12, "completed", "   "), (11, "completed", "Agenda"), (10, "completed", "Older")]))
        let result = await loader(mock).load(notebook: notebook)
        XCTAssertEqual(result, .ready(notebookName: notebook.name,
                                      page: PageSummary(id: 111, pageNumber: 11, ocrStatus: "completed", ocrText: "Agenda"),
                                      pageCount: 12, pdf: Data("%PDF-1.4 mock".utf8)))
    }

    func testTrailingNotSyncedStubIsSkipped() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(window([(12, "not_synced", nil), (11, "completed", "Agenda")]))
        let result = await loader(mock).load(notebook: notebook)
        guard case .ready(_, let page, _, _) = result else { return XCTFail("expected a page, got \(result)") }
        XCTAssertEqual(page.pageNumber, 11)
        XCTAssertEqual(mock.calls.count, 2, "one look, one PDF")
    }

    func testPicksTheNewestPageWithTextEvenWhileANewerOneIsBeingRead() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(window([(12, "not_synced", nil), (11, "processing", nil), (10, "completed", "Old")]))
        let result = await loader(mock).load(notebook: notebook)
        guard case .ready(_, let page, _, _) = result else { return XCTFail("expected a page, got \(result)") }
        XCTAssertEqual(page.pageNumber, 10, "the newest page with text is shown at once; nothing waits for 11")
    }

    func testAllPendingUntilTimeout() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(window([(12, "pending", nil), (11, "pending", nil), (10, "processing", nil)]))
        let result = await loader(mock, timeout: .seconds(9)).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        XCTAssertEqual(mock.calls.count, 3, "looks at 0, 3 and 6 s")
    }

    func testOnlyBlankAndStubPagesKeepPollingUntilTimeout() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(window([(12, "not_synced", nil), (11, "completed", "")]))
        let result = await loader(mock, timeout: .seconds(6)).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        XCTAssertEqual(mock.calls.count, 2)
    }

    func testATransientListingErrorIsRetriedWithinTheBudget() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .failure(.coreUnreachable)
        mock.onNotebookPages = {
            if mock.calls.count >= 2 { mock.notebookPagesResult = .success(self.listing("completed", text: "Hi")) }
        }
        let result = await loader(mock).load(notebook: notebook)
        guard case .ready = result else { return XCTFail("expected a page, got \(result)") }
    }

    func testFallbackAfterTimeout() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("processing", text: nil))
        let result = await loader(mock, timeout: .seconds(9)).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        // Looks at 0s, 3s and 6s; at 9s the budget is spent.
        XCTAssertEqual(mock.calls.count, 3)
    }

    func testCompletedWithBlankTextCountsAsNotYetThenFallback() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("completed", text: "  \n "))
        let result = await loader(mock, timeout: .seconds(6)).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        XCTAssertFalse(mock.calls.contains(.pagePDF(id: 77)))
        XCTAssertEqual(mock.calls.count, 2)
    }

    func testFallbackOnTerminalStatusesWithoutWaiting() async {
        for status in ["pending_quota", "failed", "skipped"] {
            let mock = MockLocalAPI()
            mock.notebookPagesResult = .success(window([(12, "not_synced", nil), (11, status, nil), (10, "completed", " ")]))
            let result = await loader(mock).load(notebook: notebook)
            XCTAssertEqual(result, .fallback, status)
            XCTAssertEqual(mock.calls.count, 1, status)
        }
    }

    func testFallbackOnNotFoundAndOtherErrorsOnceTheBudgetRunsOut() async {
        for error in [LocalAPIError.api(code: .notFound, status: 404, detail: nil), .coreUnreachable] {
            let mock = MockLocalAPI()
            mock.notebookPagesResult = .failure(error)
            let result = await loader(mock, timeout: .seconds(9)).load(notebook: notebook)
            XCTAssertEqual(result, .fallback)
            XCTAssertEqual(mock.calls.count, 3, "an error is tried again at the next poll")
        }
    }

    func testFallbackWhenPDFFails() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("completed", text: "Hi"))
        mock.pagePDFResult = .failure(.api(code: .notFound, status: 404, detail: nil))
        let result = await loader(mock).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
    }

    func testFallbackWhenNotebookHasNoPagesYetUntilTimeout() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(NotebookPages(pages: [], total: 0, hasMore: false))
        let result = await loader(mock, timeout: .seconds(3)).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        XCTAssertEqual(mock.calls.count, 1)
    }

    func testCancellationReturnsFallbackInsteadOfHanging() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("pending", text: nil))
        // Real sleep with a long poll: only cancellation can end it.
        let loader = FirstPageLoader(api: mock, timeout: .seconds(3_600), poll: .seconds(3_600))
        let notebook = self.notebook
        let task = Task { await loader.load(notebook: notebook) }
        while mock.calls.isEmpty { try? await Task.sleep(nanoseconds: 1_000_000) }
        task.cancel()
        let result = await task.value
        XCTAssertEqual(result, .fallback)
    }

    func testSlowListCallsEatTheBudget() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("pending", text: nil))
        let time = FakeTime()
        mock.onNotebookPages = { time.advance(.seconds(20)) }
        let result = await loader(mock, timeout: .seconds(30), time: time).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        XCTAssertLessThanOrEqual(mock.calls.count, 2)
    }

    func testPDFThatNeverAnswersFallsBackWhenTheBudgetRunsOut() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("completed", text: "Hi"))
        mock.hangPagePDF = true
        let time = FakeTime()
        // The budget runs out only once the PDF request is under way, so the list call can never lose its race.
        mock.onPagePDF = { time.raceFires = true }
        let result = await loader(mock, time: time).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        XCTAssertTrue(mock.calls.contains(.pagePDF(id: 77)))
    }
}
