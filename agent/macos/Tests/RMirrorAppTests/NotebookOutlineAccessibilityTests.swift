import AppKit
import SwiftUI
import XCTest
@testable import RMirrorApp
@testable import RMirrorKit

/// Stands in for an Accessibility Inspector check: the outline's rows expose system checkboxes with
/// a label, a help text and a 0/1/2 value. A button's accessibility element is its cell (the button
/// view reports AXUnknown and is not an element), so the checks read the cell.
@MainActor
final class NotebookOutlineAccessibilityTests: XCTestCase {
    /// AppKit answers accessibility questions only inside an app, for views in a window.
    private var window: NSWindow?

    private func element(_ cell: NotebookOutlineCell) -> NSCell {
        XCTAssertFalse(cell.checkbox.isAccessibilityElement(), "the button defers to its cell")
        let element = cell.checkbox.cell!
        XCTAssertTrue(element.isAccessibilityElement())
        return element
    }

    override func setUp() async throws {
        _ = NSApplication.shared
    }

    override func tearDown() async throws {
        window?.close()
        window = nil
    }

    private func hosted(_ cell: NotebookOutlineCell) -> NotebookOutlineCell {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 28), styleMask: [.borderless],
                              backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        cell.frame = window.contentView!.bounds
        window.contentView!.addSubview(cell)
        cell.layoutSubtreeIfNeeded()
        self.window = window
        return cell
    }
    private func coordinator(state: @escaping (TreeItem) -> NSControl.StateValue) -> NotebookOutlineView.Coordinator {
        let view = NotebookOutlineView(
            tree: NotebookOutline(roots: [.folder("f"), .notebook("n")], children: ["f": [.notebook("m")]]),
            title: { item in if case .folder = item { return "Work" } else { return "Meeting Notes" } },
            detail: { _ in nil },
            checkState: state,
            status: { _ in ("3 of 5 syncing", nil) },
            accessibility: { item in
                if case .folder = item {
                    return (MainCopy.folderAccessibilityLabel(name: "Work", syncing: 3, total: 5), MainCopy.tickFolder)
                }
                return (MainCopy.rowAccessibilityLabel(name: "Meeting Notes", pages: 12, syncing: true),
                        MainCopy.rowAccessibilityHint)
            },
            onToggle: { _ in },
            expanded: .constant([]),
            selection: .constant(nil))
        return NotebookOutlineView.Coordinator(view)
    }

    func testFolderRowIsAMixedCheckbox() {
        let cell = hosted(coordinator { _ in .mixed }.makeCell(for: .folder("f")))
        let box = element(cell)
        XCTAssertEqual(box.accessibilityRole(), .checkBox)
        XCTAssertEqual(box.accessibilityLabel(), "Work, folder, 3 of 5 syncing")
        XCTAssertEqual(box.accessibilityHelp(), MainCopy.tickFolder)
        XCTAssertEqual(cell.checkbox.accessibilityLabel(), "Work, folder, 3 of 5 syncing")
        XCTAssertTrue(cell.checkbox.allowsMixedState)
        XCTAssertEqual((box.accessibilityValue() as? NSNumber)?.intValue, 2, "mixed reads as 2")
    }

    func testNotebookRowIsAnOnOffCheckbox() {
        let on = hosted(coordinator { _ in .on }.makeCell(for: .notebook("n")))
        let box = element(on)
        XCTAssertEqual(box.accessibilityRole(), .checkBox)
        XCTAssertEqual(box.accessibilityLabel(), "Meeting Notes, 12 pages, syncing")
        XCTAssertEqual(box.accessibilityHelp(), MainCopy.rowAccessibilityHint)
        XCTAssertFalse(on.checkbox.allowsMixedState)
        XCTAssertEqual((box.accessibilityValue() as? NSNumber)?.intValue, 1)
        let off = hosted(coordinator { _ in .off }.makeCell(for: .notebook("n")))
        XCTAssertEqual((element(off).accessibilityValue() as? NSNumber)?.intValue, 0)
    }

    func testAClickedCheckboxGoesBackToTheModelState() {
        let cell = NotebookOutlineCell()
        let content = NotebookOutlineCell.Content(isFolder: false, title: "Meeting Notes", detail: nil, state: .on,
                                                  status: "", statusKind: nil, accessibilityLabel: "", accessibilityHelp: "")
        cell.show(content)
        cell.checkbox.state = .off  // what a click does before the model answers
        cell.show(content)
        XCTAssertEqual(cell.checkbox.state, .on)
    }

    func testDecorationsAreHiddenFromVoiceOver() {
        let cell = hosted(coordinator { _ in .off }.makeCell(for: .notebook("n")))
        XCTAssertFalse(cell.icon.isAccessibilityElement())
        XCTAssertFalse(cell.dot.isAccessibilityElement())
    }
}

/// Space flips a checkbox, except while type-select is under way ("meeting n").
final class NotebookOutlineSpaceKeyTests: XCTestCase {
    private let start = Date(timeIntervalSinceReferenceDate: 0)

    func testSpaceTogglesWhenNothingWasTyped() {
        XCTAssertTrue(NotebookOutlineTable.shouldToggleOnSpace(lastCharacterKeyAt: nil, now: start, window: 1))
    }

    func testSpaceRightAfterALetterBelongsToTypeSelect() {
        XCTAssertFalse(NotebookOutlineTable.shouldToggleOnSpace(lastCharacterKeyAt: start,
                                                                now: start.addingTimeInterval(0.3), window: 1))
    }

    func testSpaceAfterThePauseToggles() {
        XCTAssertTrue(NotebookOutlineTable.shouldToggleOnSpace(lastCharacterKeyAt: start,
                                                               now: start.addingTimeInterval(1), window: 1))
        XCTAssertTrue(NotebookOutlineTable.shouldToggleOnSpace(lastCharacterKeyAt: start,
                                                               now: start.addingTimeInterval(5), window: 1))
    }

    func testPrintableCharactersCountAsTypingWithOrWithoutOption() {
        XCTAssertTrue(NotebookOutlineTable.typesText(modifiers: [], characters: "m"))
        XCTAssertTrue(NotebookOutlineTable.typesText(modifiers: [.shift], characters: "M"))
        // Swiss German and Italian layouts type these with Option.
        XCTAssertTrue(NotebookOutlineTable.typesText(modifiers: [.option], characters: "@"))
        XCTAssertTrue(NotebookOutlineTable.typesText(modifiers: [.option, .shift], characters: "\u{00E9}"))
        XCTAssertTrue(NotebookOutlineTable.typesText(modifiers: [.option], characters: "["))
    }

    func testShortcutsAndControlKeysDoNotCountAsTyping() {
        XCTAssertFalse(NotebookOutlineTable.typesText(modifiers: [.command], characters: "a"))
        XCTAssertFalse(NotebookOutlineTable.typesText(modifiers: [.control], characters: "a"))
        XCTAssertFalse(NotebookOutlineTable.typesText(modifiers: [.option], characters: "\u{F700}"), "an arrow key")
        XCTAssertFalse(NotebookOutlineTable.typesText(modifiers: [], characters: "\t"))
        XCTAssertFalse(NotebookOutlineTable.typesText(modifiers: [], characters: nil))
    }
}
