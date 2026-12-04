import XCTest
@testable import RMirrorKit

final class FirstPageLoaderTests: XCTestCase {
    private let notebook = Fixtures.readyNotebooks.notebooks[0]

    private func listing(_ status: String, text: String?, total: Int = 12) -> NotebookPages {
        NotebookPages(pages: [PageSummary(id: 77, pageNumber: total, ocrStatus: status, ocrText: text)],
                      total: total, hasMore: total > 1)
    }

    private func loader(_ api: LocalAPI, timeout: Duration = .seconds(30)) -> FirstPageLoader {
        FirstPageLoader(api: api, timeout: timeout, poll: .seconds(3), sleep: { _ in })
    }

    func testReadyWhenTextArrivesOnSecondPoll() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("pending", text: nil))
        // The text turns up while the loader waits after its first look.
        let loader = FirstPageLoader(api: mock, sleep: { _ in
            mock.notebookPagesResult = .success(self.listing("completed", text: "Hello"))
        })
        let result = await loader.load(notebook: notebook)
        XCTAssertEqual(result, .ready(notebookName: notebook.name,
                                      page: PageSummary(id: 77, pageNumber: 12, ocrStatus: "completed", ocrText: "Hello"),
                                      pageCount: 12, pdf: Data("%PDF-1.4 mock".utf8)))
        XCTAssertEqual(mock.calls.filter { if case .notebookPages = $0 { return true } else { return false } }.count, 2)
    }

    func testAsksForTheNewestPage() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("completed", text: "Hi"))
        _ = await loader(mock).load(notebook: notebook)
        XCTAssertEqual(mock.calls, [.notebookPages(uuid: notebook.uuid, offset: 0, limit: 1, order: .desc), .pagePDF(id: 77)])
    }

    func testFallbackAfterTimeout() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("processing", text: nil))
        let result = await loader(mock, timeout: .seconds(9)).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        // 0s, 3s, 6s, 9s: four looks, then it gives up.
        XCTAssertEqual(mock.calls.count, 4)
    }

    func testCompletedWithBlankTextCountsAsNotYetThenFallback() async {
        let mock = MockLocalAPI()
        mock.notebookPagesResult = .success(listing("completed", text: "  \n "))
        let result = await loader(mock, timeout: .seconds(6)).load(notebook: notebook)
        XCTAssertEqual(result, .fallback)
        XCTAssertFalse(mock.calls.contains(.pagePDF(id: 77)))
        XCTAssertEqual(mock.calls.count, 3)
    }

    func testFallbackOnTerminalStatusesWithoutWaiting() async {
        for status in ["pending_quota", "failed", "skipped"] {
            let mock = MockLocalAPI()
            mock.notebookPagesResult = .success(listing(status, text: nil))
            let result = await loader(mock).load(notebook: notebook)
            XCTAssertEqual(result, .fallback, status)
            XCTAssertEqual(mock.calls.count, 1, status)
        }
    }

    func testFallbackOnNotFoundAndOtherErrors() async {
        for error in [LocalAPIError.api(code: .notFound, status: 404, detail: nil), .coreUnreachable] {
            let mock = MockLocalAPI()
            mock.notebookPagesResult = .failure(error)
            let result = await loader(mock).load(notebook: notebook)
            XCTAssertEqual(result, .fallback)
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
        XCTAssertEqual(mock.calls.count, 2)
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
}
