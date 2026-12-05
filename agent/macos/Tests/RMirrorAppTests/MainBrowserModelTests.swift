import AppKit
import XCTest
@testable import RMirrorApp
@testable import RMirrorKit

/// Ticking takes effect at once: the model changes the selection, registers undo and hands the change
/// to the committer; a folder over the pages left asks first; dismissed notices reset per account.
@MainActor
final class MainBrowserModelTests: XCTestCase {
    private var sent: [CommitKind] = []
    private var undo: UndoManager!
    private var model: MainBrowserModel!

    override func setUp() async throws {
        sent = []
        undo = UndoManager()
        undo.groupsByEvent = false
        let committer = SelectionCommitter(debounce: .zero, queuedRetryInterval: .seconds(3600), sleep: { _ in }) {
            [weak self] kind in
            await MainActor.run { self?.sent.append(kind) }
            return .done
        }
        model = MainBrowserModel(defaults: nil, now: { Fixtures.now })
        model.committer = committer
        model.undoManager = undo
        model.quota = QuotaInfo(used: 24, limit: 200, remaining: 176)
        let library = Fixtures.libraryNotebooks
        model.update(library.notebooks, folders: library.folders)
    }

    /// Lets the committer's debounce task run.
    private func settle(until done: () -> Bool) async {
        for _ in 0..<200 where !done() { await Task.yield() }
    }

    /// One user action, as the event loop would group it.
    private func userAction(_ body: () -> Void) {
        undo.beginUndoGrouping()
        body()
        undo.endUndoGrouping()
    }

    func testTickChangesAtOnceRegistersUndoAndSyncs() async {
        XCTAssertFalse(model.isSelected("nb-ideas"))
        userAction { model.toggle(.notebook("nb-ideas")) }

        XCTAssertTrue(model.isSelected("nb-ideas"))
        XCTAssertTrue(undo.canUndo)
        XCTAssertEqual(undo.undoActionName, MainCopy.tickActionName)
        XCTAssertEqual(undo.undoMenuItemTitle, MainCopy.undoTick)

        await settle { !sent.isEmpty }
        guard case .sync(let uuids)? = sent.first else { return XCTFail("expected a sync, got \(sent)") }
        XCTAssertTrue(uuids.contains("nb-ideas"))
        XCTAssertTrue(uuids.contains("nb-meeting-notes"), "the whole selection is sent")
    }

    func testUntickSavesWithoutSyncAndIsNamedStopSyncing() async {
        userAction { model.toggle(.notebook("nb-meeting-notes")) }

        XCTAssertFalse(model.isSelected("nb-meeting-notes"))
        XCTAssertEqual(undo.undoMenuItemTitle, MainCopy.undoUntick)
        await settle { !sent.isEmpty }
        guard case .save(let uuids)? = sent.first else { return XCTFail("expected a save, got \(sent)") }
        XCTAssertFalse(uuids.contains("nb-meeting-notes"))
    }

    func testUndoRevertsAndCommitsAgainAndRedoKeepsTheName() async {
        let before = model.selection
        userAction { model.toggle(.notebook("nb-ideas")) }
        await settle { sent.count == 1 }

        undo.undo()
        XCTAssertEqual(model.selection, before)
        XCTAssertEqual(undo.redoMenuItemTitle, "Redo " + MainCopy.tickActionName)
        await settle { sent.count == 2 }
        guard case .save(let uuids)? = sent.last else { return XCTFail("undo should save, got \(sent)") }
        XCTAssertEqual(Set(uuids), before)

        undo.redo()
        XCTAssertTrue(model.isSelected("nb-ideas"))
        XCTAssertEqual(undo.undoMenuItemTitle, MainCopy.undoTick)
    }

    func testFolderOverThePagesLeftAsksFirst() async {
        model.quota = QuotaInfo(used: 196, limit: 200, remaining: 4)
        userAction { model.toggle(.folder("f-home-finance")) }

        let request = try? XCTUnwrap(model.folderSyncRequest)
        XCTAssertEqual(request?.folderName, "Finance")
        XCTAssertEqual(request?.pages, 11, "only the newly ticked notebook's pages count")
        XCTAssertEqual(request?.remaining, 4)
        XCTAssertFalse(model.isSelected("nb-taxes"), "nothing changes before the answer")
        await settle { false }
        XCTAssertTrue(sent.isEmpty)

        model.cancelFolderSync()
        XCTAssertNil(model.folderSyncRequest)
        XCTAssertFalse(model.isSelected("nb-taxes"))

        userAction { model.toggle(.folder("f-home-finance")) }
        userAction { model.confirmFolderSync() }
        XCTAssertNil(model.folderSyncRequest)
        XCTAssertTrue(model.isSelected("nb-taxes"))
        await settle { !sent.isEmpty }
        guard case .sync(let uuids)? = sent.first else { return XCTFail("expected a sync, got \(sent)") }
        XCTAssertTrue(uuids.contains("nb-taxes"))
    }

    func testRedoOfAFolderOverThePagesLeftAsksFirst() async {
        model.quota = QuotaInfo(used: 196, limit: 200, remaining: 4)
        userAction { model.toggle(.folder("f-home-finance")) }
        userAction { model.confirmFolderSync() }
        await settle { sent.count == 1 }
        undo.undo()
        XCTAssertFalse(model.isSelected("nb-taxes"), "undo only removes: no question")
        await settle { sent.count == 2 }

        undo.redo()
        XCTAssertFalse(model.isSelected("nb-taxes"), "nothing changes before the answer")
        XCTAssertEqual(model.folderSyncRequest?.pages, 11)
        XCTAssertEqual(model.folderSyncRequest?.folderName, "Finance")
        model.cancelFolderSync()
        XCTAssertFalse(model.isSelected("nb-taxes"))

        // Asked again and confirmed: the redo goes through.
        userAction { model.toggle(.folder("f-home-finance")) }
        userAction { model.confirmFolderSync() }
        XCTAssertTrue(model.isSelected("nb-taxes"))
    }

    func testUndoOfAFolderUntickOverThePagesLeftAsksFirstAndConfirmApplies() async {
        // Budget and Taxes are both ticked, then the folder is unticked; undoing that would add 20 pages.
        model.quota = QuotaInfo(used: 24, limit: 200, remaining: 176)
        userAction { model.toggle(.folder("f-home-finance")) }
        userAction { model.toggle(.folder("f-home-finance")) }
        XCTAssertFalse(model.isSelected("nb-taxes"))
        model.quota = QuotaInfo(used: 196, limit: 200, remaining: 4)

        undo.undo()
        XCTAssertNotNil(model.folderSyncRequest)
        XCTAssertFalse(model.isSelected("nb-taxes"))
        userAction { model.confirmFolderSync() }
        XCTAssertTrue(model.isSelected("nb-taxes"), "the undone selection is applied, not a fresh folder toggle")
        XCTAssertTrue(model.isSelected("nb-budget"))
    }

    func testFolderWithinThePagesLeftAppliesAtOnce() {
        userAction { model.toggle(.folder("f-home-finance")) }
        XCTAssertNil(model.folderSyncRequest)
        XCTAssertTrue(model.isSelected("nb-taxes"))
    }

    func testReloadKeepsAChangeTheCoreDoesNotHaveYet() {
        let slow = SelectionCommitter(debounce: .seconds(3600)) { _ in .done }
        model.committer = slow
        userAction { model.toggle(.notebook("nb-ideas")) }
        XCTAssertEqual(slow.phase, .waiting)

        // A poll brings the core's selection, which does not have the tick yet.
        var library = Fixtures.libraryNotebooks
        library.notebooks[0].pageCount += 1
        model.update(library.notebooks, folders: library.folders)
        XCTAssertTrue(model.isSelected("nb-ideas"))
    }

    func testDismissedNoticesComeBackWhenTheAccountChanges() {
        let account = MainBrowserModel.accountKey(Fixtures.selectionNoticeState)
        model.accountChanged(to: account)
        model.dismissNotice(.alreadyOnline(count: 3))
        XCTAssertEqual(model.dismissedNotices, ["alreadyOnline"])

        model.accountChanged(to: account)
        XCTAssertEqual(model.dismissedNotices, ["alreadyOnline"], "same account: stays dismissed")

        var other = Fixtures.selectionNoticeState
        other.auth.email = "someone.else@example.com"
        model.accountChanged(to: MainBrowserModel.accountKey(other))
        XCTAssertTrue(model.dismissedNotices.isEmpty)

        model.dismissNotice(.alreadyOnline(count: 3))
        var otherServer = other
        otherServer.environment.apiURL = "https://staging.example.com"
        model.accountChanged(to: MainBrowserModel.accountKey(otherServer))
        XCTAssertTrue(model.dismissedNotices.isEmpty, "another server")

        model.dismissNotice(.remarkableNotRunning)
        var signedOut = otherServer
        signedOut.auth.email = nil
        model.accountChanged(to: MainBrowserModel.accountKey(signedOut))
        XCTAssertTrue(model.dismissedNotices.isEmpty, "signed out")
    }
}

/// Quitting with an unsent change waits for it, but never longer than the timeout.
@MainActor
final class QuitFlushTests: XCTestCase {
    func testRepliesOnceWhenTheFlushFinishes() async throws {
        var replies = 0
        AppDelegate.flushThenReply(timeout: .milliseconds(200), flush: {}, reply: { replies += 1 })
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(replies, 1)
    }

    func testRepliesAtTheTimeoutWhenTheFlushHangs() async throws {
        var replies = 0
        AppDelegate.flushThenReply(timeout: .milliseconds(50),
                                   flush: { try? await Task.sleep(for: .seconds(3600)) },
                                   reply: { replies += 1 })
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(replies, 1)
    }
}
