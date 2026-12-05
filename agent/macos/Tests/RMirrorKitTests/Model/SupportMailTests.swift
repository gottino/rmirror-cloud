import XCTest
@testable import RMirrorKit

final class SupportMailTests: XCTestCase {
    func testSubjectCarriesThePercentEncodedVersion() {
        XCTAssertEqual(SupportMail.url(version: "2.0.1").absoluteString,
                       "mailto:support@rmirror.io?subject=rMirror%20for%20Mac%202.0.1")
    }

    func testNoVersionNoSubject() {
        XCTAssertEqual(SupportMail.url(version: nil).absoluteString, "mailto:support@rmirror.io")
        XCTAssertEqual(SupportMail.url(version: "").absoluteString, "mailto:support@rmirror.io")
    }

    func testAwkwardVersionCannotInjectAnotherField() {
        let url = SupportMail.url(version: "1 &cc=x@y.z").absoluteString
        XCTAssertFalse(url.contains("&"), url)
    }

    func testLogsSitBesideTheCoreFailuresLog() {
        XCTAssertEqual(CoreDiagnostics.agentLogURL.deletingLastPathComponent(),
                       CoreDiagnostics.fileURL.deletingLastPathComponent())
        XCTAssertEqual(CoreDiagnostics.agentLogURL.lastPathComponent, "agent.log")
    }
}
