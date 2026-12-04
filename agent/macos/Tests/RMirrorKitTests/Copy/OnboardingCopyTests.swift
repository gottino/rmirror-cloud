import XCTest
@testable import RMirrorKit

final class OnboardingCopyTests: XCTestCase {
    func testSyncButtonLabel() {
        XCTAssertEqual(OnboardingCopy.syncButton(notebooks: 1, pages: 1), "Sync 1 Notebook (1 Page)")
        XCTAssertEqual(OnboardingCopy.syncButton(notebooks: 3, pages: 23), "Sync 3 Notebooks (23 Pages)")
    }

    func testNoPagesLeftButtonShowsThePages() {
        XCTAssertEqual(OnboardingCopy.uploadNowButton(notebooks: 3, pages: 23), "Upload 3 Notebooks (23 Pages)")
        XCTAssertEqual(OnboardingCopy.noPagesLeftUploadNote(resetDay: "1 December"),
                       "These pages are turned into text after your pages reset on 1 December, and they count against next month's pages.")
    }

    func testOverAllowanceMessage() {
        XCTAssertEqual(OnboardingCopy.overAllowance(remaining: 12),
                       "That's more than the 12 pages you have left this month. Choose fewer notebooks.")
        XCTAssertEqual(OnboardingCopy.overAllowance(remaining: 1),
                       "That's more than the 1 page you have left this month. Choose fewer notebooks.")
    }

    func testNoneFitMessage() {
        XCTAssertEqual(OnboardingCopy.noneFitMessage(remaining: 12),
                       "Your most recent notebooks are larger than the 12 pages you have left this month. Choose smaller ones to start.")
        XCTAssertEqual(OnboardingCopy.noneFitMessage(remaining: 1),
                       "Your most recent notebooks are larger than the 1 page you have left this month. Choose smaller ones to start.")
    }

    func testSuggestionTitleAdaptsToCount() {
        XCTAssertEqual(OnboardingCopy.suggestionTitle(count: 3), "Start with your 3 most recent notebooks")
        XCTAssertEqual(OnboardingCopy.suggestionTitle(count: 1), "Start with your most recent notebook")
    }

    func testStepMarkerAndProblemCauses() {
        XCTAssertEqual(OnboardingCopy.stepAccessibility(step: 1), "Step 2 of 4: Folder Access")
        XCTAssertEqual(OnboardingCopy.stepAccessibility(step: 9), "")
        let failures: [CoreFailure] = [.portInUse, .cannotLaunch("/private/path"), .readyTimeout, .crashLoop(lastExitCode: 139)]
        let causes = failures.map(OnboardingCopy.coreProblemCause)
        XCTAssertEqual(Set(causes).count, causes.count, "each cause reads differently")
        for cause in causes {
            XCTAssertFalse(cause.contains("/"), cause)
            XCTAssertNil(cause.range(of: "\\d{3}", options: .regularExpression), "no exit codes: \(cause)")
            XCTAssertTrue(OnboardingCopy.allStrings.contains(cause), "unregistered: \(cause)")
        }
        XCTAssertEqual(OnboardingCopy.folderRow(name: "Work", notebooks: 1), "Work, folder, 1 notebook")
    }

    func testNoTechnicalWords() throws {
        let banned = ["token", "rate limit", "callback", "log", "queue", "quota", "OCR", "API", "Web UI", "agent"]
        // "Show Log" reveals the log file in Finder: the spec's one use of the word.
        let pattern = "\\b(" + banned.map(NSRegularExpression.escapedPattern(for:)).joined(separator: "|") + ")\\b"
        let regex = try NSRegularExpression(pattern: pattern, options: [.caseInsensitive])
        for string in OnboardingCopy.allStrings where string != OnboardingCopy.showLog {
            let range = NSRange(string.startIndex..., in: string)
            XCTAssertNil(regex.firstMatch(in: string, range: range), "Technical word in: \(string)")
        }
    }

    func testWritingRules() {
        for string in OnboardingCopy.allStrings {
            XCTAssertFalse(string.isEmpty)
            XCTAssertFalse(string.contains("!"), "Exclamation mark in: \(string)")
            XCTAssertFalse(string.contains("\u{2014}"), "Em dash in: \(string)")
        }
    }
}
