import XCTest
@testable import RMirrorApp
@testable import RMirrorKit

/// The main window's list model is rebuilt every time the stage comes back to `.ready` (sign-in expired,
/// sign-out and sign-in, a core restart). A tick the core does not have yet must survive that: the new
/// list shows it, and the next tick sends the whole selection, not just the one notebook.
@MainActor
final class SelectionRoundTripTests: XCTestCase {
    private let connection = CoreConnection(port: 5555, appToken: "t")
    private let savedSix: Set<String> = ["nb-meeting-notes", "nb-kickoff", "nb-acme-interviews", "nb-budget",
                                         "nb-book-club", "nb-travel-journal"]

    private func waitUntil(_ condition: @MainActor () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        let deadline = Date().addingTimeInterval(3)
        while !condition() {
            if Date() > deadline { XCTFail("timed out", file: file, line: line); return }
            try? await Task.sleep(nanoseconds: 2_000_000)
        }
    }

    private func startSyncs(_ api: MockLocalAPI) -> [[String]?] {
        api.calls.compactMap { if case .startSync(let uuids, _) = $0 { return uuids } else { return nil } }
    }

    /// A store on a library with six notebooks saved, a committer that sends at once and never retries
    /// by itself during the test, and the first list model.
    private func makeApp(preferences: UserDefaults? = nil) async -> (MockLocalAPI, AppStore, MainCommands) {
        let api = MockLocalAPI(notebooks: Fixtures.libraryNotebooks)
        let store = AppStore(dependencies: .init(makeAPI: { _ in api }, openURL: { _ in }, restartCore: {},
                                                 preferences: preferences))
        store.coreStatusChanged(.running(connection))
        await waitUntil { store.stage == .ready && store.notebooksLoaded }
        let committer = SelectionCommitter(debounce: .zero, queuedRetryInterval: .seconds(3600),
                                           failedRetryInterval: .seconds(3600)) { [weak store] kind in
            guard let store else { return .failed(.coreUnreachable) }
            return await store.commit(kind)
        }
        let commands = MainCommands(store: store, open: { _ in }, committer: committer)
        return (api, store, commands)
    }

    private func makeModel(_ store: AppStore, _ commands: MainCommands) -> MainBrowserModel {
        let model = MainBrowserModel(defaults: nil, now: { Fixtures.now })
        model.committer = commands.committer
        model.update(store.notebooks, folders: store.folders)
        return model
    }

    func testFailedTickSurvivesACoreRestartAndTheNextTickSendsEverything() async {
        let (api, store, commands) = await makeApp()
        let first = makeModel(store, commands)
        XCTAssertEqual(first.selection, savedSix)

        // Sign-in expired before the poll noticed: the tick fails.
        api.actionResult = .failure(.api(code: .notSignedIn, status: 401, detail: nil))
        first.toggle(.notebook("nb-ideas"))
        await waitUntil { if case .failed = commands.committer.phase { return true } else { return false } }

        // The core restarts: the stage leaves `.ready` and comes back, and the window builds a new list.
        store.coreStatusChanged(.stopped)
        api.actionResult = .success(())
        store.coreStatusChanged(.running(connection))
        await waitUntil { store.stage == .ready }
        let second = makeModel(store, commands)
        XCTAssertEqual(second.selection, savedSix.union(["nb-ideas"]), "the list shows what the user left")

        second.toggle(.notebook("nb-garden"))
        await waitUntil { commands.committer.phase == .idle }
        let sent = startSyncs(api).last ?? nil
        XCTAssertEqual(Set(sent ?? []), savedSix.union(["nb-ideas", "nb-garden"]), "the whole selection is sent")
    }

    func testQueuedTickSurvivesSignOutAndSignIn() async {
        let (api, store, commands) = await makeApp()
        let first = makeModel(store, commands)

        // A sync is running: the tick is queued behind it.
        api.actionResult = .failure(.api(code: .syncAlreadyRunning, status: 409, detail: nil))
        first.toggle(.notebook("nb-ideas"))
        await waitUntil { commands.committer.phase == .queued }

        // Sign out and in again: the stage goes to sign-in and back.
        var signedOut = Fixtures.readyState
        signedOut.auth.signedIn = false
        signedOut.auth.email = nil
        api.stateResult = .success(signedOut)
        await store.refresh()
        XCTAssertNotEqual(store.stage, .ready)
        api.stateResult = .success(Fixtures.readyState)
        await store.refresh()
        XCTAssertEqual(store.stage, .ready)

        let second = makeModel(store, commands)
        XCTAssertEqual(second.selection, savedSix.union(["nb-ideas"]))

        // The running sync finishes: the queued change goes out whole.
        api.actionResult = .success(())
        commands.committer.syncFinished()
        await waitUntil { commands.committer.phase == .idle }
        XCTAssertEqual(Set(startSyncs(api).last.flatMap { $0 } ?? []), savedSix.union(["nb-ideas"]))
    }

    func testWithNothingUnsentANewListShowsTheCoreSelection() async {
        let (_, store, commands) = await makeApp()
        let first = makeModel(store, commands)
        first.toggle(.notebook("nb-ideas"))
        await waitUntil { commands.committer.phase == .idle }
        let second = makeModel(store, commands)
        XCTAssertEqual(second.selection, NotebookList.savedSelection(store.notebooks))
    }

    func testDismissedNoticesOutliveTheListAndACoreRestart() {
        let commands = MainCommands(store: AppStore(dependencies: .init(makeAPI: { _ in MockLocalAPI() },
                                                                       openURL: { _ in }, restartCore: {})),
                                    open: { _ in })
        let account = MainBrowserModel.accountKey(Fixtures.readyState)
        let first = MainBrowserModel(defaults: nil, now: { Fixtures.now })
        first.dismissals = commands.noticeDismissals
        first.accountChanged(to: account)
        first.dismissNotice(.remarkableNotRunning)

        // The core restarts: no state, so no account to compare. Nothing is forgotten.
        let second = MainBrowserModel(defaults: nil, now: { Fixtures.now })
        second.dismissals = commands.noticeDismissals
        second.accountChanged(to: nil)
        XCTAssertEqual(second.dismissedNotices, [MainNoticeKind.remarkableNotRunning.dismissalKey])
        second.accountChanged(to: account)
        XCTAssertEqual(second.dismissedNotices, [MainNoticeKind.remarkableNotRunning.dismissalKey])
    }

    /// Quitting while a change waits behind a running sync: the untick is saved, the tick is not (a saved
    /// tick would never upload its pages); the next launch sends it through sync/start.
    func testQuitSavesTheUntickAndTheNextLaunchSyncsTheTick() async {
        let name = "rmirror-tests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defer { defaults.removePersistentDomain(forName: name) }

        let (api, store, commands) = await makeApp(preferences: defaults)
        let model = makeModel(store, commands)
        api.actionResult = .failure(.api(code: .syncAlreadyRunning, status: 409, detail: nil))
        model.toggle(.notebook("nb-ideas"))
        await waitUntil { commands.committer.phase == .queued }
        model.toggle(.notebook("nb-budget"))
        api.actionResult = .success(())

        await commands.flushForQuit()
        let saves = api.calls.compactMap { if case .setSelection(_, let uuids) = $0 { return uuids } else { return nil } }
        XCTAssertEqual(saves.map(Set.init), [savedSix.subtracting(["nb-budget"])], "only the untick is saved")
        XCTAssertEqual(store.unsyncedAdds, ["nb-ideas"])

        // The next launch: once ready with its notebooks, the tick goes out through sync/start.
        let (nextAPI, nextStore, nextCommands) = await makeApp(preferences: defaults)
        await waitUntil { nextCommands.committer.phase == .idle && !self.startSyncs(nextAPI).isEmpty }
        XCTAssertTrue(Set(startSyncs(nextAPI).last.flatMap { $0 } ?? []).contains("nb-ideas"))
        XCTAssertTrue(nextStore.unsyncedAdds.isEmpty)
    }

    /// Quitting while the core reports a sync running: the next launch owes a sync (its unreached pages
    /// were baselined and would never upload).
    func testQuitDuringARunningSyncOwesASyncAtTheNextLaunch() async {
        let name = "rmirror-tests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defer { defaults.removePersistentDomain(forName: name) }

        let (api, store, commands) = await makeApp(preferences: defaults)
        var running = Fixtures.readyState
        running.sync.state = .running
        api.stateResult = .success(running)
        await store.refresh()
        await commands.flushForQuit()
        XCTAssertTrue(store.syncOwedAtQuit)

        let (nextAPI, _, nextCommands) = await makeApp(preferences: defaults)
        await waitUntil { !self.startSyncs(nextAPI).isEmpty }
        XCTAssertEqual(startSyncs(nextAPI).count, 1)
        XCTAssertNil(startSyncs(nextAPI).first ?? ["x"], "Sync Now, nothing changed")
        XCTAssertEqual(nextCommands.committer.phase, .idle)
    }

    /// A change that could not be saved keeps its footer line until a commit succeeds: Sync Now, which
    /// clears the store's own problem, must not take it away.
    func testFooterKeepsTheUnsavedChangeLineThroughSyncNow() async {
        let (api, store, commands) = await makeApp()
        let model = makeModel(store, commands)
        api.actionResult = .failure(.api(code: .cloudError, status: 502, detail: nil))
        model.toggle(.notebook("nb-ideas"))
        await waitUntil { if case .failed = commands.committer.phase { return true } else { return false } }
        let line = SharedCopy.problem(.cloudUnavailable)
        XCTAssertEqual(MainView.problemLine(unsaved: commands.committer.unsavedProblem, problem: store.problem,
                                            finishedSync: nil), line)

        api.actionResult = .success(())
        await store.syncNow()
        XCTAssertNil(store.problem)
        XCTAssertEqual(MainView.problemLine(unsaved: commands.committer.unsavedProblem, problem: store.problem,
                                            finishedSync: nil), line, "Sync Now did not save the change")

        // The next change goes through: the line goes.
        model.toggle(.notebook("nb-garden"))
        await waitUntil { commands.committer.phase == .idle }
        XCTAssertNil(MainView.problemLine(unsaved: commands.committer.unsavedProblem, problem: store.problem,
                                          finishedSync: nil))
    }
}
