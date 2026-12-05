import XCTest
@testable import RMirrorKit

final class SettingsPanesTests: XCTestCase {
    func testEveryonePanesAreGeneralAccountSync() {
        XCTAssertEqual(SettingsPane.visible(optionHeld: false, showDeveloperOptions: false, developerAlreadyShowing: false),
                       [.general, .account, .sync])
    }

    func testOptionAddsDeveloperLast() {
        XCTAssertEqual(SettingsPane.visible(optionHeld: true, showDeveloperOptions: false, developerAlreadyShowing: false),
                       [.general, .account, .sync, .developer])
    }

    func testDefaultsFlagAddsDeveloperWithoutOption() {
        XCTAssertTrue(SettingsPane.includesDeveloper(optionHeld: false, showDeveloperOptions: true, developerAlreadyShowing: false))
    }

    func testOpenWindowKeepsItsDeveloperPaneWithoutOption() {
        XCTAssertTrue(SettingsPane.includesDeveloper(optionHeld: false, showDeveloperOptions: false, developerAlreadyShowing: true))
    }

    /// A window that was closed has no "already showing": the next open decides afresh.
    func testNextOpenDecidesAgain() {
        let first = SettingsPane.includesDeveloper(optionHeld: true, showDeveloperOptions: false, developerAlreadyShowing: false)
        let second = SettingsPane.includesDeveloper(optionHeld: false, showDeveloperOptions: false, developerAlreadyShowing: false)
        XCTAssertTrue(first)
        XCTAssertFalse(second)
    }

    func testNotifyProblemsKeyAndDefault() {
        XCTAssertEqual(SettingsKeys.notifyProblems, "notifyProblems")
        let suite = "SettingsPanesTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        XCTAssertTrue(SettingsKeys.notifyProblemsEnabled(defaults))
        defaults.set(false, forKey: SettingsKeys.notifyProblems)
        XCTAssertFalse(SettingsKeys.notifyProblemsEnabled(defaults))
        defaults.set(true, forKey: SettingsKeys.notifyProblems)
        XCTAssertTrue(SettingsKeys.notifyProblemsEnabled(defaults))
    }

    /// The Account pane says what the main window's footer says, from the same numbers.
    func testAccountAllowanceMatchesFooterWording() {
        let quota = Fixtures.readyState.quota
        let line = SettingsCopy.allowanceLine(quota: quota)
        let limit = quota!.limit
        XCTAssertEqual(line, MainCopy.footerAllowance(left: NotebookList.remainingPages(quota), limit: limit,
                                                      resetDay: SharedCopy.resetDay(quota!)))
        XCTAssertEqual(line.map { $0.hasPrefix("176 of 200 pages left this month") }, true)
        XCTAssertNil(SettingsCopy.allowanceLine(quota: nil))
    }
}

final class AccountStatusTests: XCTestCase {
    func testSignedIn() {
        XCTAssertEqual(AccountStatus(Fixtures.readyState.auth), .signedIn(email: Fixtures.email))
    }

    func testOfflineKeepsTheStoredSignInAndItsEmail() {
        XCTAssertEqual(AccountStatus(Fixtures.offlineState.auth), .offline(email: Fixtures.email))
        let noEmail = AuthInfo(signedIn: false, email: nil, state: .offline)
        XCTAssertEqual(AccountStatus(noEmail), .offline(email: nil))
    }

    func testSignedOutAndRejectedSignInOfferSignIn() {
        XCTAssertEqual(AccountStatus(Fixtures.signedOutState.auth), .signedOut)
        XCTAssertEqual(AccountStatus(Fixtures.signInRequiredState.auth), .signedOut)
        XCTAssertEqual(AccountStatus(nil), .signedOut)
    }
}
