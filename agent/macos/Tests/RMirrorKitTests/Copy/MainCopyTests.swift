import XCTest
@testable import RMirrorKit

final class MainCopyTests: XCTestCase {
    func testNoStringUsesSystemTerms() {
        let banned = ["token", "rate limit", "callback", "log", "queue", "quota", "OCR", "API", "Web UI", "agent",
                      "Initial Sync", "Save Selection"]
        XCTAssertFalse(MainCopy.allStrings.isEmpty)
        for sample in MainCopy.allStrings {
            for word in banned {
                let pattern = "\\b\(NSRegularExpression.escapedPattern(for: word))\\b"
                XCTAssertNil(sample.range(of: pattern, options: [.regularExpression, .caseInsensitive]),
                             "\"\(sample)\" contains \"\(word)\"")
            }
        }
    }

    func testWritingRules() {
        for sample in MainCopy.allStrings {
            XCTAssertFalse(sample.contains("!"), "\"\(sample)\" has an exclamation mark")
            XCTAssertFalse(sample.contains("\u{2014}"), "\"\(sample)\" has an em dash")
            XCTAssertFalse(sample.isEmpty)
        }
    }

    func testSyncIndicator() {
        XCTAssertEqual(MainCopy.syncIndicator(.complete(total: 12)), "12 of 12 pages synced")
        XCTAssertEqual(MainCopy.syncIndicator(.partly(synced: 4, total: 12)), "4 of 12 pages synced")
        XCTAssertEqual(MainCopy.syncIndicator(.notSynced(total: 12)), "Not synced yet")
        XCTAssertEqual(MainCopy.syncIndicator(.complete(total: 1)), "1 of 1 page synced")
    }

    func testChangeSummary() {
        XCTAssertEqual(MainCopy.changeSummary(added: 2, removed: 0, pagesToUpload: 31), "2 notebooks added · 31 pages to upload")
        XCTAssertEqual(MainCopy.changeSummary(added: 0, removed: 1, pagesToUpload: 0), "1 notebook removed")
        XCTAssertEqual(MainCopy.changeSummary(added: 0, removed: 1, pagesToUpload: 9), "1 notebook removed")
        XCTAssertEqual(MainCopy.changeSummary(added: 1, removed: 2, pagesToUpload: 1), "1 notebook added · 2 removed · 1 page to upload")
        XCTAssertEqual(MainCopy.changeSummary(added: 1, removed: 0, pagesToUpload: 0), "1 notebook added")
    }

    func testSyncAgainSaysWhatItUploads() {
        XCTAssertEqual(MainCopy.syncAgainUploads(pages: 12), "Sync again uploads 12 pages.")
        XCTAssertEqual(MainCopy.syncAgainUploads(pages: nil), "Sync again uploads the whole notebook again.")
    }

    func testAllowanceBannerFollowsWhatTheCoreReports() {
        XCTAssertEqual(MainCopy.allowanceExhaustedLines(uploadsPaused: true, resetDay: "1 December"),
                       ["Uploads are paused until your pages reset on 1 December."])
        XCTAssertEqual(MainCopy.allowanceExhaustedLines(uploadsPaused: true, resetDay: nil),
                       ["Uploads are paused until your pages reset."])
        XCTAssertEqual(MainCopy.allowanceExhaustedLines(uploadsPaused: false, resetDay: "1 December"),
                       ["New pages still upload. They are turned into text after your pages reset.", "Resets 1 December"])
    }

    func testOverAllowanceAndRowLabel() {
        XCTAssertEqual(MainCopy.overAllowance(remaining: 12),
                       "That's more than the 12 pages you have left this month. The rest is turned into text after your pages reset.")
        XCTAssertEqual(MainCopy.overAllowance(remaining: 0),
                       "You have no pages left this month. These pages are turned into text after your pages reset.")
        XCTAssertEqual(MainCopy.rowAccessibilityLabel(name: "Meeting Notes", pages: 12, syncing: true),
                       "Meeting Notes, 12 pages, syncing")
        XCTAssertEqual(MainCopy.rowAccessibilityLabel(name: "Quick Notes", pages: 1, syncing: false),
                       "Quick Notes, 1 page, not syncing")
    }

    func testFolderWording() {
        XCTAssertEqual(MainCopy.folderSummary(syncing: 3, total: 5), "3 of 5 syncing")
        XCTAssertEqual(MainCopy.folderSummary(syncing: 4, total: 4), "All 4 syncing")
        XCTAssertEqual(MainCopy.folderSummary(syncing: 0, total: 4), "None syncing")
        XCTAssertEqual(MainCopy.folderAccessibilityLabel(name: "Work", syncing: 2, total: 5, expanded: true),
                       "Work, folder, 2 of 5 syncing, expanded")
        XCTAssertEqual(MainCopy.folderAccessibilityLabel(name: "Templates", syncing: 0, total: 0, expanded: false),
                       "Templates, folder, empty")
    }

    func testNewStrings() {
        XCTAssertEqual(MainCopy.openOnWeb, "Open on the Web")
        XCTAssertEqual(MainCopy.syncNow, "Sync Now")
        XCTAssertEqual(MainCopy.showSyncedOnly, "Show Synced Only")
        XCTAssertEqual(MainCopy.syncAllShown, "Sync All Shown")
        XCTAssertEqual(MainCopy.syncNoneShown, "Sync None Shown")
        XCTAssertEqual(MainCopy.queuedChange, "Will sync your changes when the current sync finishes")
        XCTAssertEqual(MainCopy.syncFolder, "Sync Folder")
        XCTAssertEqual(MainCopy.folderSheetTitle(name: "Work", pages: 31, remaining: 12),
                       "\u{201C}Work\u{201D} has 31 pages, and you have 12 pages left this month")
    }

    /// The save bar's words are only for `MainFooter`, which goes in a later change; the wording rules
    /// do not cover them.
    func testLegacySaveBarWordsAreNotChecked() {
        XCTAssertFalse(MainCopy.allStrings.contains(MainCopy.Legacy.removalNote))
        XCTAssertFalse(MainCopy.controlStrings.contains(MainCopy.Legacy.saveAndSync))
    }
}
