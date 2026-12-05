import XCTest
@testable import RMirrorKit

final class OnboardingSelectionTests: XCTestCase {
    private func entry(_ id: String, parent: String? = nil) -> NotebookEntry {
        NotebookEntry(uuid: id, name: id, parentUUID: parent, pageCount: 3)
    }

    private var tree: NotebookTree {
        NotebookTree(
            folders: [FolderEntry(uuid: "f", name: "Work")],
            notebooks: [entry("a", parent: "f"), entry("b", parent: "f"), entry("c")]
        )
    }

    func testNotebookFlips() {
        let all = Set(tree.notebookOrder)
        XCTAssertEqual(OnboardingSelection.toggled(.notebook("c"), selection: [], tree: tree, visible: all), ["c"])
        XCTAssertEqual(OnboardingSelection.toggled(.notebook("c"), selection: ["c", "a"], tree: tree, visible: all), ["a"])
    }

    func testFolderTurnsEverythingOnThenOff() {
        let all = Set(tree.notebookOrder)
        let on = OnboardingSelection.toggled(.folder("f"), selection: ["a"], tree: tree, visible: all)
        XCTAssertEqual(on, ["a", "b"])
        XCTAssertEqual(OnboardingSelection.toggled(.folder("f"), selection: on, tree: tree, visible: all), [])
    }

    func testFolderOnlyTouchesWhatASearchShows() {
        let off = OnboardingSelection.toggled(.folder("f"), selection: ["b"], tree: tree, visible: ["a"])
        XCTAssertEqual(off, ["a", "b"], "b is hidden by the search and keeps its state")
    }
}
