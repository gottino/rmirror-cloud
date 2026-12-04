import AppKit
import XCTest
@testable import RMirrorApp
@testable import RMirrorKit

/// The Settings window's title is the selected pane's, as in System apps.
@MainActor
final class SettingsWindowTitleTests: XCTestCase {
    func testTitleFollowsTheSelectedPane() throws {
        _ = NSApplication.shared
        let controller = SettingsWindowController(store: AppStore.preview(state: Fixtures.readyState, settings: Fixtures.settings))
        let window = try XCTUnwrap(controller.window)
        XCTAssertEqual(window.title, SettingsCopy.generalHeading)

        controller.tabs.selectedTabViewItemIndex = 1
        XCTAssertEqual(window.title, SettingsCopy.accountHeading)
        controller.tabs.selectedTabViewItemIndex = 2
        XCTAssertEqual(window.title, SettingsCopy.syncingHeading)
        controller.tabs.selectedTabViewItemIndex = 0
        XCTAssertEqual(window.title, SettingsCopy.generalHeading)
    }
}
