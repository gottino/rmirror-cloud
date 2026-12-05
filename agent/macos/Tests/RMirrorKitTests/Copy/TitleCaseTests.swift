import XCTest
@testable import RMirrorKit

/// The wording rules that span every copy file: title case for controls, "Sync" as the one verb,
/// an ellipsis on anything that opens a window, app or sheet.
final class TitleCaseTests: XCTestCase {
    private let minorWords: Set<String> = ["a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "the", "to", "via"]
    private let brandWords: Set<String> = ["reMarkable", "rMirror"]

    private var controls: [String] {
        AppCopy.controlStrings + MainCopy.controlStrings + OnboardingCopy.controlStrings
            + SettingsCopy.controlStrings + SharedCopy.controlStrings
    }

    func testControlStringsAreTitleCase() {
        XCTAssertFalse(controls.isEmpty)
        for control in controls {
            let words = control.split(separator: " ").map(String.init)
            for (index, word) in words.enumerated() {
                let bare = word.trimmingCharacters(in: CharacterSet.letters.inverted)
                guard !bare.isEmpty, !brandWords.contains(bare) else { continue }
                if index > 0, minorWords.contains(bare) { continue }
                XCTAssertTrue(bare.first?.isUppercase == true, "\"\(control)\": \"\(word)\" should start with a capital")
            }
        }
    }

    func testNoTickOrSelectInUI() {
        // Accessibility strings are part of the interface, so they are in `allStrings` too.
        let strings = AppCopy.allStrings + MainCopy.allStrings + OnboardingCopy.allStrings + SettingsCopy.allStrings
        for string in strings {
            for word in ["tick", "select"] {
                XCTAssertNil(string.range(of: "\\b\(word)", options: [.regularExpression, .caseInsensitive]),
                             "\"\(string)\" says \(word)")
            }
        }
    }

    func testOpenersEndWithEllipsis() {
        let openers = [
            OnboardingCopy.signIn, SettingsCopy.chooseFolder, SettingsCopy.signOut, OnboardingCopy.contactSupport,
            AppCopy.settingsMenu, AppCopy.checkForUpdates,
        ]
        for opener in openers { XCTAssertTrue(opener.hasSuffix("\u{2026}"), opener) }
        // Opens System Settings and asks nothing more there: no ellipsis (like "Open System Settings").
        XCTAssertEqual(SettingsCopy.openLoginItems, "Open Login Items Settings")
    }

    /// Notification text is sentence case (HIG), like the window's notice for the same problem.
    func testNotificationTitlesAreSentenceCase() {
        XCTAssertEqual(AppCopy.Notification.titles,
                       ["Sign in again to keep syncing", "No new pages for 3 days", "This month's pages are used up"])
        XCTAssertFalse(AppCopy.controlStrings.contains(AppCopy.Notification.signInExpiredTitle))
    }

    func testStepAccessibilityLabelIsCopy() {
        XCTAssertEqual(OnboardingCopy.stepAccessibility(number: 2, text: "Open the reMarkable app"),
                       "Step 2: Open the reMarkable app")
        XCTAssertTrue(OnboardingCopy.allStrings.contains(OnboardingCopy.stepAccessibility(number: 1, text: "Sign in")))
    }

    func testSystemMenuTitles() {
        XCTAssertEqual(AppCopy.minimize, "Minimize")
        XCTAssertEqual(AppCopy.zoom, "Zoom")
        XCTAssertEqual(AppCopy.help, "rMirror Help")
        XCTAssertEqual(AppCopy.MainMenu.minimize, "Minimize")
    }

    func testSyncIsTheOneVerb() {
        XCTAssertEqual(MainCopy.syncThem(count: 1), "Sync It")
        XCTAssertEqual(MainCopy.syncThem(count: 12), "Sync Them")
        XCTAssertEqual(MainCopy.undoTick, "Undo Sync Notebook")
        XCTAssertEqual(MainCopy.undoUntick, "Undo Stop Syncing")
        XCTAssertEqual(OnboardingCopy.steps, ["Sign In", "Folder Access", "Notebooks", "First Sync"])
        XCTAssertEqual([SettingsCopy.generalHeading, SettingsCopy.accountHeading, SettingsCopy.syncingHeading],
                       ["General", "Account", "Sync"])
    }
}
