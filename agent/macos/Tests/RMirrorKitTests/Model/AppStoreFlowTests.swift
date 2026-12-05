import XCTest
@testable import RMirrorKit

/// A `LocalAPI` whose `state()` and `startSync` answers the test releases by hand, in any order.
/// Everything else goes straight to a `MockLocalAPI`.
final class GatedLocalAPI: LocalAPI, @unchecked Sendable {
    let base: MockLocalAPI
    private let lock = NSLock()
    private var _gateState = false
    private var _gateStartSync = false
    private var _gateNotebooks = false
    private var pendingNotebooks: [CheckedContinuation<NotebooksResponse, Error>] = []
    private var pendingStates: [CheckedContinuation<AppState, Error>] = []
    private var pendingStarts: [CheckedContinuation<Void, Error>] = []

    init(_ base: MockLocalAPI) { self.base = base }

    private func locked<T>(_ body: () -> T) -> T { lock.lock(); defer { lock.unlock() }; return body() }

    var gateState: Bool {
        get { locked { _gateState } }
        set { locked { _gateState = newValue } }
    }
    var gateStartSync: Bool {
        get { locked { _gateStartSync } }
        set { locked { _gateStartSync = newValue } }
    }
    var gateNotebooks: Bool {
        get { locked { _gateNotebooks } }
        set { locked { _gateNotebooks = newValue } }
    }
    var pendingNotebooksCount: Int { locked { pendingNotebooks.count } }

    /// Answers the `index`-th waiting notebooks request with `response`.
    func releaseNotebooks(_ index: Int, with response: NotebooksResponse) {
        let continuation = locked { pendingNotebooks.remove(at: index) }
        continuation.resume(returning: response)
    }

    var pendingStateCount: Int { locked { pendingStates.count } }
    var pendingStartCount: Int { locked { pendingStarts.count } }

    /// Answers the `index`-th waiting state request (in the order they were sent) with `state`.
    func releaseState(_ index: Int, with state: AppState) {
        let continuation = locked { pendingStates.remove(at: index) }
        continuation.resume(returning: state)
    }

    func releaseStart() {
        let continuation = locked { pendingStarts.removeFirst() }
        continuation.resume(returning: ())
    }

    func state() async throws -> AppState {
        guard gateState else { return try await base.state() }
        return try await withCheckedThrowingContinuation { continuation in
            locked { pendingStates.append(continuation) }
        }
    }

    func startSync(notebookUUIDs: [String]?, pageLimit: Int?) async throws {
        if gateStartSync {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                locked { pendingStarts.append(continuation) }
            }
        }
        try await base.startSync(notebookUUIDs: notebookUUIDs, pageLimit: pageLimit)
    }

    func notebooks() async throws -> NotebooksResponse {
        guard gateNotebooks else { return try await base.notebooks() }
        return try await withCheckedThrowingContinuation { continuation in
            locked { pendingNotebooks.append(continuation) }
        }
    }
    func setSelection(syncAll: Bool, selectedNotebooks: [String]) async throws {
        try await base.setSelection(syncAll: syncAll, selectedNotebooks: selectedNotebooks)
    }
    func notebookPages(uuid: String, offset: Int, limit: Int, order: PageOrder) async throws -> NotebookPages {
        try await base.notebookPages(uuid: uuid, offset: offset, limit: limit, order: order)
    }
    func pagePDF(id: Int) async throws -> Data { try await base.pagePDF(id: id) }
    func dismissCatchUp() async throws { try await base.dismissCatchUp() }
    func firstRunSuggestion(max: Int) async throws -> FirstRunSuggestion { try await base.firstRunSuggestion(max: max) }
    func syncProgress() async throws -> SyncProgress { try await base.syncProgress() }
    func resumeSync() async throws { try await base.resumeSync() }
    func settings() async throws -> AppSettings { try await base.settings() }
    func updateSettings(_ update: SettingsUpdate) async throws -> SettingsUpdateResult { try await base.updateSettings(update) }
    func beginSignIn() async throws -> URL { try await base.beginSignIn() }
    func signOut() async throws { try await base.signOut() }
    func deletedNotebooks() async throws -> [DeletedNotebook] { try await base.deletedNotebooks() }
    func resolveDeletedNotebook(uuid: String, action: DeletedNotebookAction) async throws {
        try await base.resolveDeletedNotebook(uuid: uuid, action: action)
    }
    func updateCheck() async throws -> UpdateCheck { try await base.updateCheck() }
    func health() async throws -> Bool { try await base.health() }
}

@MainActor
final class AppStoreFlowTests: XCTestCase {
    private let connection = CoreConnection(port: 5555, appToken: "t")
    private var clock = Date(timeIntervalSince1970: 1_795_507_200)

    private func makeStore(_ api: LocalAPI) -> AppStore {
        AppStore(dependencies: .init(makeAPI: { _ in api }, openURL: { _ in }, restartCore: {},
                                     now: { [unowned self] in self.clock }))
    }

    private func waitUntil(_ condition: @MainActor () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        let deadline = Date().addingTimeInterval(3)
        while !condition() {
            if Date() > deadline { XCTFail("timed out", file: file, line: line); return }
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
    }

    /// Lets the store's own first poll (started by `coreStatusChanged`) finish, so it cannot mix
    /// with what a test drives by hand. That poll then sleeps for the slow interval (15 s).
    private func settle() async { try? await Task.sleep(nanoseconds: 50_000_000) }

    /// A state like `firstSyncRunningState` but with the sync finished, as after a later sync from the main window.
    private var laterSyncDoneState: AppState {
        var state = Fixtures.readyState
        state.sync = Fixtures.partialProgress
        return state
    }

    // MARK: S8 guided first sync does not survive

    func testGuidedSyncDoesNotSurviveACoreRestart() async {
        let api = MockLocalAPI(state: Fixtures.firstSyncPendingState, suggestion: Fixtures.threeNotebookSuggestion)
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()
        api.stateResult = .success(Fixtures.firstSyncRunningState)
        await store.startGuidedSync(notebookUUIDs: ["nb-meeting-notes"])
        XCTAssertEqual(store.stage, .firstSyncProgress)

        // The core restarts in the middle; afterwards a sync started from the main window finishes.
        store.coreStatusChanged(.restarting(attempt: 1))
        store.coreStatusChanged(.running(CoreConnection(port: 5555, appToken: "new")))
        api.stateResult = .success(laterSyncDoneState)
        await store.refresh()
        XCTAssertEqual(store.stage, .ready, "the first-sync result must not take over the main window")
    }

    func testIdleSyncEndsTheGuidedSync() async {
        let api = MockLocalAPI(state: Fixtures.firstSyncPendingState, suggestion: Fixtures.threeNotebookSuggestion)
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()
        api.stateResult = .success(Fixtures.firstSyncRunningState)
        await store.startGuidedSync(notebookUUIDs: ["nb-meeting-notes"])
        XCTAssertEqual(store.stage, .firstSyncProgress)

        var idle = Fixtures.readyState
        idle.sync = SyncProgress(state: .idle)
        api.stateResult = .success(idle)
        await store.refresh()
        XCTAssertEqual(store.stage, .ready)
        api.stateResult = .success(laterSyncDoneState)
        await store.refresh()
        XCTAssertEqual(store.stage, .ready)
    }

    // MARK: S11 stale answers

    func testAPollSentBeforeTheSyncStartsCannotDragTheStageBack() async {
        let base = MockLocalAPI(state: Fixtures.firstSyncPendingState, suggestion: Fixtures.threeNotebookSuggestion)
        let api = GatedLocalAPI(base)
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()
        await settle()
        XCTAssertEqual(store.stage, .firstSync)

        // A poll goes out and is slow to come back.
        api.gateState = true
        let slowPoll = Task { await store.refresh() }
        await waitUntil { api.pendingStateCount == 1 }

        // Meanwhile the user starts the first sync; the core answers at once.
        api.gateState = false
        base.stateResult = .success(Fixtures.firstSyncRunningState)
        await store.startGuidedSync(notebookUUIDs: ["nb-meeting-notes"])
        XCTAssertEqual(store.stage, .firstSyncProgress)

        // Now the old poll answers with the state from before the start.
        api.releaseState(0, with: Fixtures.firstSyncPendingState)
        await slowPoll.value
        XCTAssertEqual(store.stage, .firstSyncProgress)
        XCTAssertEqual(store.state?.sync.state, .running)
    }

    func testAnswersArrivingOutOfOrderKeepTheNewest() async {
        let base = MockLocalAPI(state: Fixtures.readyState)
        let api = GatedLocalAPI(base)
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()
        await settle()

        api.gateState = true
        let first = Task { await store.refresh() }
        await waitUntil { api.pendingStateCount == 1 }
        let second = Task { await store.refresh() }
        await waitUntil { api.pendingStateCount == 2 }

        api.releaseState(1, with: Fixtures.quotaExhaustedState)  // newer answers first
        await second.value
        api.releaseState(0, with: Fixtures.readyState)
        await first.value
        XCTAssertEqual(store.state, Fixtures.quotaExhaustedState)
    }

    func testStartingTwiceSendsOneRequest() async {
        let base = MockLocalAPI(state: Fixtures.firstSyncPendingState, suggestion: Fixtures.threeNotebookSuggestion)
        let api = GatedLocalAPI(base)
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()
        await settle()

        api.gateStartSync = true
        let first = Task { await store.startGuidedSync(notebookUUIDs: ["a"]) }
        await waitUntil { api.pendingStartCount == 1 }
        XCTAssertTrue(store.isStartingSync)
        await store.startGuidedSync(notebookUUIDs: ["a"])
        let accepted = await store.syncSelection(notebookUUIDs: ["a"])
        XCTAssertFalse(accepted)
        XCTAssertEqual(api.pendingStartCount, 1)
        api.releaseStart()
        await first.value
        let starts = base.calls.filter { if case .startSync = $0 { return true } else { return false } }
        XCTAssertEqual(starts.count, 1)
        XCTAssertFalse(store.isStartingSync)
    }

    func testSyncNowStartsTheCurrentSelectionWithoutChangingIt() async {
        let api = MockLocalAPI(state: Fixtures.firstSyncPendingState, suggestion: Fixtures.emptySuggestion)
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()
        await settle()
        let accepted = await store.syncNow()
        XCTAssertTrue(accepted)
        let starts = api.calls.filter { if case .startSync = $0 { return true } else { return false } }
        XCTAssertEqual(starts.count, 1)
        XCTAssertFalse(store.isStartingSync)
    }

    // MARK: S12 suggestion

    private func suggestionFetches(_ api: MockLocalAPI) -> Int {
        api.calls.filter { if case .firstRunSuggestion = $0 { return true } else { return false } }.count
    }

    func testSuggestionKeepsTheLastGoodOneAndIsRetriedEveryTenSeconds() async {
        let api = MockLocalAPI(state: Fixtures.firstSyncPendingState, suggestion: Fixtures.emptySuggestion)
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()
        await settle()
        XCTAssertEqual(store.suggestion, Fixtures.emptySuggestion)
        let initial = suggestionFetches(api)
        XCTAssertGreaterThanOrEqual(initial, 1)

        api.suggestionResult = .failure(.coreUnreachable)
        clock += 2
        await store.refresh()
        XCTAssertEqual(suggestionFetches(api), initial, "not on every 2 s poll")
        clock += 9
        await store.refresh()
        XCTAssertEqual(suggestionFetches(api), initial + 1)
        XCTAssertEqual(store.suggestion, Fixtures.emptySuggestion, "a failed fetch keeps the last good suggestion")
        XCTAssertTrue(store.suggestionUnreachable)

        api.suggestionResult = .success(Fixtures.threeNotebookSuggestion)
        clock += 10
        await store.refresh()
        XCTAssertEqual(store.suggestion, Fixtures.threeNotebookSuggestion)
        XCTAssertFalse(store.suggestionUnreachable)
        clock += 30
        await store.refresh()
        XCTAssertEqual(suggestionFetches(api), initial + 2, "a usable suggestion is not fetched again")
    }

    func testUnreachableSuggestionIsReportedWhenThereIsNone() async {
        let api = MockLocalAPI(state: Fixtures.firstSyncPendingState)
        api.suggestionResult = .failure(.api(code: .cloudTimeout, status: 504, detail: nil))
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()
        XCTAssertNil(store.suggestion)
        XCTAssertTrue(store.suggestionUnreachable)
    }

    // MARK: S14a, S14b

    func testClosingEveryWindowEndsAnAbandonedSignIn() async {
        let store = makeStore(MockLocalAPI(state: Fixtures.signedOutState))
        store.coreStatusChanged(.running(connection))
        store.setWindowVisible(true)
        await store.refresh()
        await store.beginSignIn()
        XCTAssertTrue(store.isWaitingForSignIn)
        store.setWindowVisible(false)
        XCTAssertFalse(store.isWaitingForSignIn)
    }

    func testSettingsAndMainWindowKeepTheirOwnProblems() async {
        let api = MockLocalAPI(state: Fixtures.readyState)
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await store.refresh()

        api.updateSettingsResult = .failure(.api(code: .syncAlreadyRunning, status: 409, detail: nil))
        await store.updateSettings(SettingsUpdate(pageLimit: .some(10)))
        XCTAssertEqual(store.settingsProblem, .syncAlreadyRunning)
        XCTAssertNil(store.problem)

        api.actionResult = .failure(.api(code: .cloudError, status: 502, detail: nil))
        await store.syncSelection(notebookUUIDs: ["a"])
        XCTAssertEqual(store.problem, .cloudUnavailable)
        XCTAssertEqual(store.settingsProblem, .syncAlreadyRunning)

        api.actionResult = .success(())
        await store.signOut()
        XCTAssertNil(store.settingsProblem)
        XCTAssertEqual(store.problem, .cloudUnavailable, "signing out in Settings leaves the main window's problem alone")
    }

    // MARK: S14d

    func testUpdateCheckTellsCoreNotRunningApartFromOtherFailures() async {
        let store = makeStore(MockLocalAPI())
        let notRunning = await store.checkForUpdate()
        XCTAssertEqual(notRunning, .coreNotRunning)

        let api = MockLocalAPI(state: Fixtures.readyState)
        let running = makeStore(api)
        running.coreStatusChanged(.running(connection))
        api.updateCheckResult = .failure(.api(code: .cloudTimeout, status: 504, detail: nil))
        let failed = await running.checkForUpdate()
        XCTAssertEqual(failed, .failed)
        api.updateCheckResult = .failure(.coreUnreachable)
        let unreachable = await running.checkForUpdate()
        XCTAssertEqual(unreachable, .coreNotRunning)
    }

    // MARK: Committing ticks

    func testCommitSyncAnswersBusyWhenASyncIsAlreadyRunning() async {
        let api = MockLocalAPI()
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await settle()
        api.actionResult = .failure(.api(code: .syncAlreadyRunning, status: 409, detail: nil))
        let outcome = await store.commit(.sync(["nb-meeting-notes"]))
        XCTAssertEqual(outcome, .busy)
        XCTAssertNil(store.problem, "a queued change is not a problem to show")
    }

    func testCommitMapsOtherFailuresAndSuccess() async {
        let api = MockLocalAPI()
        let store = makeStore(api)
        store.coreStatusChanged(.running(connection))
        await settle()
        api.actionResult = .failure(.api(code: .notSignedIn, status: 401, detail: nil))
        let failed = await store.commit(.save(["nb-meeting-notes"]))
        XCTAssertEqual(failed, .failed(.notSignedIn))
        api.actionResult = .success(())
        let saved = await store.commit(.save(["nb-meeting-notes"]))
        XCTAssertEqual(saved, .done)
        XCTAssertTrue(api.calls.contains(.setSelection(syncAll: false, selectedNotebooks: ["nb-meeting-notes"])))
    }

    func testNotebookListsArrivingOutOfOrderKeepTheNewest() async {
        let gated = GatedLocalAPI(MockLocalAPI())
        let store = makeStore(gated)
        store.coreStatusChanged(.running(connection))
        await waitUntil { store.stage == .ready && store.notebooksLoaded }
        gated.gateNotebooks = true

        var older = Fixtures.readyNotebooks
        older.notebooks[0].selected = false
        let newer = Fixtures.readyNotebooks
        let slow = Task { await store.reloadNotebooks() }
        await waitUntil { gated.pendingNotebooksCount == 1 }
        let fast = Task { await store.reloadNotebooks() }
        await waitUntil { gated.pendingNotebooksCount == 2 }

        gated.releaseNotebooks(1, with: newer)
        await fast.value
        gated.releaseNotebooks(0, with: older)
        await slow.value
        XCTAssertTrue(store.notebooks == newer.notebooks, "a list asked for earlier must not overwrite a newer one")
    }

    // MARK: Ticks that add notebooks, cut short by quitting (synced at the next launch)

    private func makeStore(_ api: LocalAPI, preferences: UserDefaults) -> AppStore {
        AppStore(dependencies: .init(makeAPI: { _ in api }, openURL: { _ in }, restartCore: {},
                                     now: { [unowned self] in self.clock }, preferences: preferences))
    }

    private func freshDefaults() -> UserDefaults {
        let name = "rmirror-tests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        return defaults
    }

    func testAddsLeftAtQuitAreSyncedThroughSyncStartAtTheNextReady() async {
        let defaults = freshDefaults()
        // Quitting: the committer handed back two notebooks the core never synced.
        let quitting = makeStore(MockLocalAPI(notebooks: Fixtures.libraryNotebooks), preferences: defaults)
        quitting.rememberUnsyncedAdds(["nb-ideas", "nb-gone"])

        // The next launch.
        let api = MockLocalAPI(notebooks: Fixtures.libraryNotebooks)
        let store = makeStore(api, preferences: defaults)
        let idle = SelectionCommitter(debounce: .zero, sleep: { _ in }) { [weak store] kind in
            await store?.commit(kind) ?? .failed(.coreUnreachable)
        }
        store.replayUnsyncedAdds(through: idle)
        XCTAssertEqual(idle.phase, .idle, "not before the core is ready with its notebooks")
        XCTAssertEqual(store.unsyncedAdds, ["nb-ideas", "nb-gone"])

        store.coreStatusChanged(.running(connection))
        await waitUntil { store.stage == .ready && store.notebooksLoaded }
        store.replayUnsyncedAdds(through: idle)
        XCTAssertTrue(store.unsyncedAdds.isEmpty, "handed over once")
        await waitUntil { idle.phase == .idle && api.calls.contains { if case .startSync = $0 { return true } else { return false } } }

        let saved = NotebookList.savedSelection(Fixtures.libraryNotebooks.notebooks)
        let started = api.calls.compactMap { call -> [String]? in
            if case .startSync(let uuids?, _) = call { return uuids } else { return nil }
        }
        XCTAssertEqual(started.count, 1)
        XCTAssertEqual(Set(started.first ?? []), saved.union(["nb-ideas"]),
                       "the saved selection plus the add, through sync/start; a notebook no longer there is dropped")
        XCTAssertFalse(api.calls.contains { if case .setSelection = $0 { return true } else { return false } })
    }

    // MARK: A sync cut short by quitting is owed at the next launch

    private func startSyncCalls(_ api: MockLocalAPI) -> [[String]?] {
        api.calls.compactMap { if case .startSync(let uuids, _) = $0 { return uuids } else { return nil } }
    }

    private func idleCommitter(_ store: AppStore) -> SelectionCommitter {
        SelectionCommitter(debounce: .zero, sleep: { _ in }) { [weak store] kind in
            await store?.commit(kind) ?? .failed(.coreUnreachable)
        }
    }

    func testQuitDuringARunningSyncOwesASyncAndNextReadyStartsOne() async {
        let defaults = freshDefaults()
        let runningAPI = MockLocalAPI(state: Fixtures.firstSyncRunningState, notebooks: Fixtures.libraryNotebooks)
        let quitting = makeStore(runningAPI, preferences: defaults)
        quitting.coreStatusChanged(.running(connection))
        await waitUntil { quitting.state != nil }
        quitting.rememberSyncOwedIfRunning()
        XCTAssertTrue(quitting.syncOwedAtQuit)

        let api = MockLocalAPI(notebooks: Fixtures.libraryNotebooks)
        let store = makeStore(api, preferences: defaults)
        let committer = idleCommitter(store)
        store.coreStatusChanged(.running(connection))
        await waitUntil { store.stage == .ready && store.notebooksLoaded }
        store.replayUnsyncedAdds(through: committer)
        await waitUntil { !self.startSyncCalls(api).isEmpty }
        XCTAssertEqual(startSyncCalls(api).count, 1)
        XCTAssertNil(startSyncCalls(api).first ?? ["x"], "Sync Now: the selection as the core has it")
        XCTAssertFalse(store.syncOwedAtQuit, "cleared")
        store.replayUnsyncedAdds(through: committer)
        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(startSyncCalls(api).count, 1, "once")
    }

    func testQuitWithNoSyncRunningOwesNothing() async {
        let defaults = freshDefaults()
        let api = MockLocalAPI(notebooks: Fixtures.libraryNotebooks)
        let store = makeStore(api, preferences: defaults)
        store.coreStatusChanged(.running(connection))
        await waitUntil { store.stage == .ready && store.notebooksLoaded }
        store.rememberSyncOwedIfRunning()
        XCTAssertFalse(store.syncOwedAtQuit)
    }

    func testOwedSyncAndReplayedAddsStartOnlyOneSync() async {
        let defaults = freshDefaults()
        defaults.set(true, forKey: AppStore.syncOwedKey)
        defaults.set(["nb-ideas"], forKey: AppStore.unsyncedAddsKey)
        let api = MockLocalAPI(notebooks: Fixtures.libraryNotebooks)
        let store = makeStore(api, preferences: defaults)
        let committer = idleCommitter(store)
        store.coreStatusChanged(.running(connection))
        await waitUntil { store.stage == .ready && store.notebooksLoaded }
        store.replayUnsyncedAdds(through: committer)
        await waitUntil { committer.phase == .idle && !self.startSyncCalls(api).isEmpty }
        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(startSyncCalls(api).count, 1, "the replay's sync covers the owed one")
        XCTAssertNotNil(startSyncCalls(api).first ?? nil)
        XCTAssertFalse(store.syncOwedAtQuit)
    }

    func testRememberedAddsAccumulateUntilReplayed() {
        let defaults = freshDefaults()
        let store = makeStore(MockLocalAPI(), preferences: defaults)
        store.rememberUnsyncedAdds([])
        XCTAssertTrue(store.unsyncedAdds.isEmpty)
        store.rememberUnsyncedAdds(["a"])
        store.rememberUnsyncedAdds(["b", "a"])
        XCTAssertEqual(store.unsyncedAdds, ["a", "b"], "a quit before the replay keeps the earlier adds")
    }

    func testSyncFinishedFiresWhenRunningBecomesDone() async {
        let api = MockLocalAPI(state: Fixtures.firstSyncRunningState)
        let store = makeStore(api)
        var fired = 0
        let subscription = store.syncFinished.sink { fired += 1 }
        store.coreStatusChanged(.running(connection))
        await settle()
        await store.refresh()
        XCTAssertEqual(store.state?.sync.state, .running)
        XCTAssertEqual(fired, 0)
        api.stateResult = .success(laterSyncDoneState)
        await store.refresh()
        XCTAssertEqual(fired, 1)
        await store.refresh()
        XCTAssertEqual(fired, 1, "done to done is not a finish")
        subscription.cancel()
    }
}
