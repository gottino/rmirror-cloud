import XCTest
@testable import RMirrorKit

final class PageMarkdownTests: XCTestCase {
    func testHeadingBulletsAndBlankLines() {
        let lines = PageMarkdown.lines("# Plan\n\n- one\n* two **bold**\nplain")
        XCTAssertEqual(lines.map(\.kind), [.heading(level: 1), .blank, .body, .body, .body])
        XCTAssertEqual(String(lines[0].text.characters), "Plan")
        XCTAssertEqual(String(lines[2].text.characters), "\u{2022} one")
        XCTAssertEqual(String(lines[3].text.characters), "\u{2022} two bold")
    }

    func testHashWithoutSpaceIsPlainText() {
        let lines = PageMarkdown.lines("#tag and #7")
        XCTAssertEqual(lines.first?.kind, .body)
        XCTAssertEqual(String(lines[0].text.characters), "#tag and #7")
    }

    func testMalformedMarkdownNeverDropsALine() {
        let input = "**unclosed\n[link](\n`tick\n\u{0}weird\n######## too deep\n_ _ _"
        let lines = PageMarkdown.lines(input)
        XCTAssertEqual(lines.count, 6)
        XCTAssertTrue(lines.allSatisfy { $0.kind != .blank })
        XCTAssertTrue(String(lines[0].text.characters).contains("unclosed"))
    }

    func testEmptyText() {
        XCTAssertEqual(PageMarkdown.lines("").count, 1)
    }

    func testCandidateIsFirstSelectedNotebookWithSyncedPages() {
        func nb(_ id: String, selected: Bool, synced: Int) -> NotebookEntry {
            NotebookEntry(uuid: id, name: id, pageCount: 5, selected: selected, syncedPages: synced)
        }
        let list = [nb("a", selected: false, synced: 5), nb("b", selected: true, synced: 0), nb("c", selected: true, synced: 3), nb("d", selected: true, synced: 4)]
        XCTAssertEqual(FirstPageLoader.candidate(in: list)?.uuid, "c")
        XCTAssertNil(FirstPageLoader.candidate(in: [nb("a", selected: false, synced: 5)]))
    }

    func testResultShowsOnlyOnceTheSyncHasFinished() {
        XCTAssertFalse(SyncProgress(state: .running).hasFinishedResult)
        XCTAssertFalse(SyncProgress(state: .idle).hasFinishedResult)
        XCTAssertTrue(Fixtures.readyState.sync.hasFinishedResult)
        XCTAssertTrue(Fixtures.syncDonePartialState.sync.hasFinishedResult)
    }
}
