import Combine
import Foundation

/// Something went wrong with an action the user took. The app turns these into words (`Copy`).
public enum ActionProblem: Equatable, Sendable {
    case coreUnreachable
    case notSignedIn
    case syncAlreadyRunning
    case cloudUnavailable
    case other
    public init(_ error: Error) {
        guard let apiError = error as? LocalAPIError else { self = .other; return }
        switch apiError {
        case .coreUnreachable: self = .coreUnreachable
        case .api(let code, _, _):
            switch code {
            case .notSignedIn: self = .notSignedIn
            case .syncAlreadyRunning: self = .syncAlreadyRunning
            case .cloudTimeout, .cloudError: self = .cloudUnavailable
            case .coreNotReady: self = .coreUnreachable
            default: self = .other
            }
        case .decoding: self = .other
        }
    }
}

/// The outcome of the fallback update check.
public enum UpdateCheckResult: Equatable, Sendable {
    case checked(UpdateCheck)
    /// rMirror's own core is not running (or not reachable), so the internet is not to blame.
    case coreNotRunning
    /// The core answered with an error (usually the cloud could not be reached).
    case failed
}

/// The app's single source of truth. Owns polling of the core and every action a view can take.
/// Views read the published properties and call the methods; they never talk to the API directly.
@MainActor
public final class AppStore: ObservableObject {
    // MARK: Published state

    @Published public private(set) var coreStatus: CoreStatus = .stopped
    @Published public private(set) var state: AppState?
    @Published public private(set) var stage: Stage = .starting
    @Published public private(set) var notebooks: [NotebookEntry] = []
    /// The reMarkable's folders, from the same request as `notebooks`. Empty from a core that does not send them.
    @Published public private(set) var folders: [FolderEntry] = []
    @Published public private(set) var notebooksLoaded = false
    @Published public private(set) var suggestion: FirstRunSuggestion?
    @Published public private(set) var settings: AppSettings?
    @Published public private(set) var deletedNotebooks: [DeletedNotebook] = []
    /// True between "Sign in" and the core reporting a signed-in account.
    @Published public private(set) var isWaitingForSignIn = false
    /// True while a start-sync request is in flight.
    @Published public private(set) var isStartingSync = false
    /// The most recent failed action in the main window, until `dismissProblem()` or the next successful action there.
    @Published public private(set) var problem: ActionProblem?
    /// The same for the settings window, kept apart so each window shows only its own problems.
    @Published public private(set) var settingsProblem: ActionProblem?
    /// The first-run suggestion could not be fetched the last time it was asked for. With no
    /// suggestion yet, the first-sync screen says so calmly instead of spinning forever.
    @Published public private(set) var suggestionUnreachable = false
    /// The reMarkable desktop app is running in this login session. True until a source says otherwise,
    /// so nothing is shown without one.
    @Published public private(set) var remarkableAppRunning = true
    /// The reMarkable desktop app is installed, so "Open reMarkable" can work.
    @Published public private(set) var remarkableAppInstalled = true
    /// "Open the reMarkable app when rMirror starts". Off by default.
    @Published public private(set) var opensRemarkableAppAtStart = false
    /// The last time the reMarkable app was seen running (now, while it runs). Remembered between launches
    /// for the "no new pages for 3 days" notification. nil: never seen.
    public private(set) var lastSeenRemarkableRunning: Date?
    private var lastPersistedRemarkableSeen: Date?
    static let lastSeenRemarkableKey = "remarkableApp.lastSeenRunning"
    /// The user answered the "already online but not ticked" notice in this window. It stays hidden
    /// until the core reports no such notebooks (the dismissal reached it), or until the next poll after
    /// the dismissal failed (then it may come back).
    @Published public private(set) var selectionNoticeHidden = false

    private let syncFinishedSubject = PassthroughSubject<Void, Never>()
    /// Fires when the core's sync goes from running to done or idle.
    public var syncFinished: AnyPublisher<Void, Never> { syncFinishedSubject.eraseToAnyPublisher() }

    // MARK: Dependencies

    public struct Dependencies {
        /// Builds the API client for a running core.
        public var makeAPI: @MainActor (CoreConnection) -> LocalAPI
        public var openURL: @MainActor (URL) -> Void
        public var restartCore: @MainActor () -> Void
        /// The clock, replaceable in tests.
        public var now: @MainActor () -> Date
        /// Whether the reMarkable desktop app runs, and how to open it. nil: never warn, never open it.
        public var remarkableApp: RemarkableAppSource?
        /// Where rMirror's own preferences are remembered. nil remembers nothing.
        public var preferences: UserDefaults?
        public init(
            makeAPI: @escaping @MainActor (CoreConnection) -> LocalAPI,
            openURL: @escaping @MainActor (URL) -> Void,
            restartCore: @escaping @MainActor () -> Void,
            now: @escaping @MainActor () -> Date = { Date() },
            remarkableApp: RemarkableAppSource? = nil,
            preferences: UserDefaults? = nil
        ) {
            self.makeAPI = makeAPI
            self.openURL = openURL
            self.restartCore = restartCore
            self.now = now
            self.remarkableApp = remarkableApp
            self.preferences = preferences
        }
    }

    private let dependencies: Dependencies
    private var api: LocalAPI?
    private var connection: CoreConnection?
    private var pollTask: Task<Void, Never>?
    private var guidedSyncActive = false
    private var windowVisible = false
    /// Every state request is numbered. An answer older than one already applied is dropped, and so
    /// is any answer to a request sent before the last action changed the core (`discardBefore`).
    private var lastRequestedRefresh = 0
    private var lastAppliedRefresh = 0
    private var discardRefreshesBefore = 0
    private var lastSuggestionFetch: Date?
    /// The "open the reMarkable app at start" decision was made in this run.
    private var decidedRemarkableAppAtStart = false
    /// The last dismissal of the selection notice failed: show it again from the next poll on.
    private var reshowSelectionNotice = false

    public static let fastPollInterval: TimeInterval = 2
    public static let slowPollInterval: TimeInterval = 15
    /// While the suggestion is not usable yet, ask for it again at most this often.
    public static let suggestionRetryInterval: TimeInterval = 10

    public init(dependencies: Dependencies) {
        self.dependencies = dependencies
        if let preferences = dependencies.preferences {
            opensRemarkableAppAtStart = RemarkableAppPreferences.load(from: preferences).opensAtStart
            lastSeenRemarkableRunning = preferences.object(forKey: Self.lastSeenRemarkableKey) as? Date
            lastPersistedRemarkableSeen = lastSeenRemarkableRunning
        }
        if let source = dependencies.remarkableApp {
            remarkableAppRunning = source.isRunning
            remarkableAppInstalled = source.isInstalled
            source.startObserving { [weak self] running in self?.remarkableAppRunningChanged(running) }
            if source.isRunning { noteRemarkableAppSeen() }
        }
    }

    /// Whether any notebook is ticked in the saved selection.
    public var hasTickedNotebooks: Bool { !NotebookList.savedSelection(notebooks).isEmpty }

    /// Remembers that the reMarkable app runs now. Written to the preferences at most every 5 minutes.
    private func noteRemarkableAppSeen() {
        let now = dependencies.now()
        lastSeenRemarkableRunning = now
        guard let preferences = dependencies.preferences else { return }
        if let persisted = lastPersistedRemarkableSeen, now.timeIntervalSince(persisted) < 300 { return }
        preferences.set(now, forKey: Self.lastSeenRemarkableKey)
        lastPersistedRemarkableSeen = now
    }

    /// A store with fixed content and no core, for screenshots and tests.
    public static func preview(
        state: AppState?,
        core: CoreStatus = .running(CoreConnection(port: 5555, appToken: "preview")),
        api: LocalAPI = MockLocalAPI(),
        notebooks: [NotebookEntry] = [],
        folders: [FolderEntry] = [],
        suggestion: FirstRunSuggestion? = nil,
        settings: AppSettings? = nil,
        guidedSyncActive: Bool = false,
        problem: ActionProblem? = nil,
        isWaitingForSignIn: Bool = false,
        suggestionUnreachable: Bool = false,
        deletedNotebooks: [DeletedNotebook] = [],
        remarkableAppRunning: Bool = true
    ) -> AppStore {
        let store = AppStore(dependencies: Dependencies(makeAPI: { _ in api }, openURL: { _ in }, restartCore: {}))
        store.coreStatus = core
        store.api = api
        store.state = state
        store.notebooks = notebooks
        store.folders = folders
        store.notebooksLoaded = true
        store.suggestion = suggestion
        store.settings = settings
        store.guidedSyncActive = guidedSyncActive
        store.problem = problem
        store.isWaitingForSignIn = isWaitingForSignIn
        store.suggestionUnreachable = suggestionUnreachable
        store.deletedNotebooks = deletedNotebooks
        store.remarkableAppRunning = remarkableAppRunning
        store.recomputeStage()
        return store
    }

    // MARK: Core lifecycle

    /// Call whenever the supervisor reports a new status.
    public func coreStatusChanged(_ status: CoreStatus) {
        coreStatus = status
        if case .running(let newConnection) = status {
            if newConnection != connection {
                connection = newConnection
                api = dependencies.makeAPI(newConnection)
            }
            startPolling()
        } else {
            connection = nil
            api = nil
            pollTask?.cancel()
            pollTask = nil
            state = nil
            // The guided first sync belongs to the core that ran it; never let its screens come back later.
            guidedSyncActive = false
        }
        recomputeStage()
    }

    /// Polls quickly while a window is open, slowly otherwise.
    public func setWindowVisible(_ visible: Bool) {
        guard visible != windowVisible else { return }
        windowVisible = visible
        // A sign-in abandoned with every window closed must not keep the fast polling going.
        if !visible { isWaitingForSignIn = false }
        if api != nil { startPolling() }
        // The list may have gone stale while no window was open.
        if visible, stage == .ready { Task { await self.reloadNotebooks() } }
    }

    public func restartCore() { dependencies.restartCore() }

    private func startPolling() {
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.refresh()
                let interval = self.pollInterval
                try? await Task.sleep(nanoseconds: UInt64(interval * 1_000_000_000))
            }
        }
    }

    private var pollInterval: TimeInterval {
        let syncing = state?.sync.state == .running
        return (windowVisible || syncing || isWaitingForSignIn) ? Self.fastPollInterval : Self.slowPollInterval
    }

    /// Fetches the core's state once and whatever the current screen needs alongside it.
    public func refresh() async {
        guard let api else { return }
        lastRequestedRefresh += 1
        let number = lastRequestedRefresh
        do {
            let newState = try await api.state()
            // Answers can arrive out of order (a slow poll sent before an action): never go back.
            guard number > lastAppliedRefresh, number >= discardRefreshesBefore else { return }
            lastAppliedRefresh = number
            let previousStage = stage
            let previousState = state
            state = newState
            if previousState?.sync.state == .running, newState.sync.state != .running {
                syncFinishedSubject.send()
            }
            if newState.auth.signedIn { isWaitingForSignIn = false }
            if remarkableAppRunning { noteRemarkableAppSeen() }
            if selectionNoticeHidden, newState.catchUp.unselectedOnServer == 0 || reshowSelectionNotice {
                selectionNoticeHidden = false
            }
            reshowSelectionNotice = false
            // No sync running or finished in this core: a guided first sync is over.
            if newState.sync.state == .idle { guidedSyncActive = false }
            recomputeStage()
            if stage != previousStage {
                await loadForStage()
            } else if stage == .ready, Self.libraryMayHaveChanged(from: previousState, to: newState) {
                // Pages uploaded in the background (a page added on the tablet): page counts and
                // "synced" figures in the list are now out of date.
                await reloadNotebooks()
            } else if stage == .firstSync, suggestion?.reason != .ok, suggestionDue {
                // Still waiting for notebooks or for the allowance to be known: look again now and then.
                await loadSuggestion()
                if suggestion?.reason == .ok { await reloadNotebooks() }
            }
        } catch {
            // A missed poll is not worth showing; the supervisor reports a dead core.
        }
    }

    /// True when background syncing did something since the last poll: a newer upload time, or the
    /// upload queue just emptied.
    static func libraryMayHaveChanged(from old: AppState?, to new: AppState) -> Bool {
        guard let old else { return false }
        if old.lastUploadAt != new.lastUploadAt { return true }
        return old.queue.pending > 0 && new.queue.pending == 0
    }

    private var suggestionDue: Bool {
        guard let last = lastSuggestionFetch else { return true }
        return dependencies.now().timeIntervalSince(last) >= Self.suggestionRetryInterval
    }

    /// Call after an action changed the core: answers to state requests already in flight are stale.
    private func discardRefreshesInFlight() {
        discardRefreshesBefore = lastRequestedRefresh + 1
    }

    private func recomputeStage() {
        let newStage = Stage.derive(core: coreStatus, state: state, guidedSyncActive: guidedSyncActive)
        if newStage != stage { stage = newStage }
    }

    private func loadForStage() async {
        switch stage {
        case .firstSync:
            await loadSuggestion()
            await reloadNotebooks()
        case .ready:
            await reloadNotebooks()
            await loadSettings()
            await loadDeletedNotebooks()
        default:
            break
        }
    }

    // MARK: Actions

    public func dismissProblem() { problem = nil }

    /// Opens the browser for sign-in. The core hands out a one-time link, finishes the exchange
    /// itself, and polling notices the result.
    public func beginSignIn() async {
        guard let api else { problem = .coreUnreachable; return }
        do {
            let url = try await api.beginSignIn()
            problem = nil
            isWaitingForSignIn = true
            dependencies.openURL(url)
            startPolling()
        } catch {
            problem = ActionProblem(error)
        }
    }

    public func cancelSignIn() { isWaitingForSignIn = false }

    public func signOut() async {
        await perform(from: .settings) { try await $0.signOut() }
        guidedSyncActive = false
        discardRefreshesInFlight()
        await refresh()
    }

    /// Keeps the last good suggestion when a fetch fails; never resets it to nil on an error.
    public func loadSuggestion() async {
        guard let api else { return }
        lastSuggestionFetch = dependencies.now()
        do {
            suggestion = try await api.firstRunSuggestion(max: 3)
            suggestionUnreachable = false
        } catch {
            suggestionUnreachable = true
        }
    }

    /// Notebook list requests are numbered like state requests: an answer older than one already
    /// applied is dropped (a slow reload sent before a commit must not bring back the old ticks).
    private var lastRequestedNotebooks = 0
    private var lastAppliedNotebooks = 0

    public func reloadNotebooks() async {
        guard let api else { return }
        lastRequestedNotebooks += 1
        let number = lastRequestedNotebooks
        if let response = try? await api.notebooks() {
            guard number > lastAppliedNotebooks else { return }
            lastAppliedNotebooks = number
            if response.folders != folders { folders = response.folders }
            notebooks = response.notebooks
            notebooksLoaded = true
        }
    }

    public func loadSettings() async {
        guard let api else { return }
        if let loaded = try? await api.settings() { settings = loaded }
    }

    public func loadDeletedNotebooks() async {
        guard let api else { return }
        if let loaded = try? await api.deletedNotebooks() { deletedNotebooks = loaded }
    }

    /// The guided first sync: saves the choice and starts syncing in one step.
    /// Does nothing while another start is in flight.
    public func startGuidedSync(notebookUUIDs: [String]) async {
        guard !notebookUUIDs.isEmpty, !isStartingSync else { return }
        isStartingSync = true
        defer { isStartingSync = false }
        let started = await perform { try await $0.startSync(notebookUUIDs: notebookUUIDs, pageLimit: nil) }
        if started {
            guidedSyncActive = true
            discardRefreshesInFlight()
            await refresh()
        }
    }

    /// Fetches the first page for the first-page screen. Re-reads the notebook list first (it was loaded before
    /// the sync), then waits for the newest page with text of the first synced notebook. Never throws; `.fallback`
    /// when there is nothing to show, no core, or the task is cancelled.
    public func loadFirstPage() async -> FirstPage {
        await reloadNotebooks()
        guard let api, !Task.isCancelled, let notebook = FirstPageLoader.candidate(in: notebooks) else { return .fallback }
        return await FirstPageLoader(api: api).load(notebook: notebook)
    }

    /// True while the first-page screen shows a page: the window is wide. The window coordinator watches it.
    @Published public private(set) var wantsWideWindow = false
    public func setWantsWideWindow(_ wide: Bool) { if wantsWideWindow != wide { wantsWideWindow = wide } }

    /// Leaves the first-sync result screen for the main window.
    public func finishGuidedSync() {
        guidedSyncActive = false
        problem = nil
        recomputeStage()
        Task { await self.loadForStage() }
    }

    /// Main window: saves the selection and syncs it. Selecting and syncing is one action.
    /// Does nothing while another start is in flight.
    /// - Returns: true if the core accepted the sync.
    @discardableResult
    public func syncSelection(notebookUUIDs: [String]) async -> Bool {
        guard !isStartingSync else { return false }
        isStartingSync = true
        defer { isStartingSync = false }
        let started = await perform { try await $0.startSync(notebookUUIDs: notebookUUIDs, pageLimit: nil) }
        if started {
            discardRefreshesInFlight()
            await refresh()
            await reloadNotebooks()
        }
        return started
    }

    /// File › Sync Now: syncs the current selection as the core has it, changing nothing.
    /// Does nothing while another start is in flight.
    /// - Returns: true if the core accepted the sync.
    @discardableResult
    public func syncNow() async -> Bool {
        guard !isStartingSync else { return false }
        isStartingSync = true
        defer { isStartingSync = false }
        let started = await perform { try await $0.startSync(notebookUUIDs: nil, pageLimit: nil) }
        if started {
            discardRefreshesInFlight()
            await refresh()
        }
        return started
    }

    /// Saves the selection without starting a sync (new pages in selected notebooks sync on their own).
    /// - Returns: true if the core saved it.
    @discardableResult
    public func saveSelection(notebookUUIDs: [String]) async -> Bool {
        let saved = await perform { try await $0.setSelection(syncAll: false, selectedNotebooks: notebookUUIDs) }
        if saved { await reloadNotebooks() }
        return saved
    }

    /// Sends one change to the ticked notebooks: a sync for ticks that add notebooks, a plain save
    /// otherwise. A sync already running is not a problem to show: the caller queues the change.
    public func commit(_ kind: CommitKind) async -> CommitOutcome {
        let ok: Bool
        switch kind {
        case .sync(let uuids):
            if isStartingSync { return .busy }
            ok = await syncSelection(notebookUUIDs: uuids)
        case .save(let uuids):
            ok = await saveSelection(notebookUUIDs: uuids)
        }
        if ok { return .done }
        if problem == .syncAlreadyRunning {
            problem = nil
            return .busy
        }
        return .failed(problem ?? .other)
    }

    public func resumeSync() async {
        if await perform(action: { try await $0.resumeSync() }) { discardRefreshesInFlight() }
        await refresh()
    }

    /// Settings window. Problems go to `settingsProblem`.
    /// - Returns: true if the change means the user has to sign in again.
    @discardableResult
    public func updateSettings(_ update: SettingsUpdate) async -> Bool {
        guard let api else { settingsProblem = .coreUnreachable; return false }
        do {
            let result = try await api.updateSettings(update)
            settingsProblem = nil
            discardRefreshesInFlight()
            await loadSettings()
            await refresh()
            return result.needsSignIn
        } catch {
            settingsProblem = ActionProblem(error)
            return false
        }
    }

    public func dismissSettingsProblem() { settingsProblem = nil }

    public func resolveDeletedNotebook(uuid: String, action: DeletedNotebookAction) async {
        await perform { try await $0.resolveDeletedNotebook(uuid: uuid, action: action) }
        await loadDeletedNotebooks()
    }

    /// The fallback update check (when automatic updates are not set up in this build).
    public func checkForUpdate() async -> UpdateCheckResult {
        guard let api else { return .coreNotRunning }
        do {
            return .checked(try await api.updateCheck())
        } catch {
            return ActionProblem(error) == .coreUnreachable ? .coreNotRunning : .failed
        }
    }

    // MARK: reMarkable desktop app

    /// The main window and the menu bar warn that new pages will not arrive (`RemarkableApp.showsNotRunningWarning`).
    public var showsRemarkableAppWarning: Bool {
        RemarkableApp.showsNotRunningWarning(stage: stage, appRunning: remarkableAppRunning)
    }

    private func remarkableAppRunningChanged(_ running: Bool) {
        if running != remarkableAppRunning { remarkableAppRunning = running }
        // Running now, or it was a moment ago (it just quit).
        noteRemarkableAppSeen()
        // It may have been installed or removed since rMirror started.
        if let installed = dependencies.remarkableApp?.isInstalled, installed != remarkableAppInstalled {
            remarkableAppInstalled = installed
        }
    }

    /// "Open reMarkable": opens the app normally (it may come to the front). The warning goes away
    /// once the system reports the app running. Does nothing harmful when it is not installed.
    public func openRemarkableApp() {
        guard let source = dependencies.remarkableApp else { return }
        if !source.open(inBackground: false) { remarkableAppInstalled = false }
    }

    /// Call once rMirror has finished launching. With the preference on and the reMarkable app not
    /// running, opens it hidden and without taking focus. Decides once per run of rMirror, so the app
    /// is not reopened every time the user quits it.
    public func openRemarkableAppAtStartIfWanted() {
        guard let source = dependencies.remarkableApp else { return }
        let opens = RemarkableApp.opensAtStart(preferenceOn: opensRemarkableAppAtStart, appRunning: source.isRunning,
                                               alreadyTried: decidedRemarkableAppAtStart)
        decidedRemarkableAppAtStart = true
        if opens { source.open(inBackground: true) }
    }

    /// Settings: "Open the reMarkable app when rMirror starts". Takes effect at the next start.
    public func setOpensRemarkableAppAtStart(_ on: Bool) {
        opensRemarkableAppAtStart = on
        if let preferences = dependencies.preferences {
            RemarkableAppPreferences(opensAtStart: on).save(to: preferences)
        }
    }

    // MARK: Notebooks already online (after a catch-up)

    /// How many notebooks the server already has that are not ticked on this Mac, for the notice in the
    /// main window. 0 when there is nothing to say, outside normal use, or once the user answered it.
    /// Shown in the main window only: never in the menu bar, never a reason to open the window.
    public var selectionNoticeCount: Int {
        guard stage == .ready, !selectionNoticeHidden else { return 0 }
        return state?.catchUp.unselectedOnServer ?? 0
    }

    /// "Tick them": the notebooks to tick in `draft`, the main window's unsaved selection: every notebook
    /// the server has pages of that is not ticked there. Nothing uploads until the user saves.
    /// The caller then calls `dismissSelectionNotice()`.
    public func notebooksToTickFromNotice(draft: Set<String>) -> [String] {
        NotebookList.onServerNotTicked(notebooks, draft: draft)
    }

    /// "Not now", and after "Tick them": hides the notice at once and tells the core not to raise it
    /// again. A failure is not shown; the notice may come back with the next poll.
    @discardableResult
    public func dismissSelectionNotice() -> Task<Void, Never> {
        selectionNoticeHidden = true
        reshowSelectionNotice = false
        let api = self.api
        return Task { [weak self] in
            guard let api else { self?.reshowSelectionNotice = true; return }
            do {
                try await api.dismissCatchUp()
            } catch {
                self?.reshowSelectionNotice = true
            }
        }
    }

    // MARK: Ticks left unsynced at quit

    static let unsyncedAddsKey = "selection.unsyncedAdds"

    /// Notebooks ticked but never synced when rMirror last quit (`SelectionCommitter.flushForQuit`).
    public var unsyncedAdds: [String] {
        dependencies.preferences?.stringArray(forKey: Self.unsyncedAddsKey) ?? []
    }

    /// Quitting: keeps ticks that add notebooks for the next launch. Adds to any not replayed yet.
    public func rememberUnsyncedAdds(_ uuids: [String]) {
        guard let preferences = dependencies.preferences, !uuids.isEmpty else { return }
        var all = unsyncedAdds
        for uuid in uuids where !all.contains(uuid) { all.append(uuid) }
        preferences.set(all, forKey: Self.unsyncedAddsKey)
    }

    static let syncOwedKey = "sync.owedAtQuit"

    /// A sync was running when rMirror last quit: the pages it had not reached were recorded as present
    /// (baseline) and would never upload, so the next launch owes one sync.
    public var syncOwedAtQuit: Bool {
        dependencies.preferences?.bool(forKey: Self.syncOwedKey) ?? false
    }

    /// Quitting: remembers that a sync is in flight (the core reports it running).
    public func rememberSyncOwedIfRunning() {
        guard state?.sync.state == .running else { return }
        dependencies.preferences?.set(true, forKey: Self.syncOwedKey)
    }

    /// Once the core is ready and the notebooks are loaded: hands the ticks left at the last quit to
    /// `committer` as a change, so they go out through `POST /api/v2/sync/start` (a plain save would not
    /// upload them) with the rest of the selection. Notebooks no longer in the folder are dropped. Once.
    /// A sync owed from a quit during a running sync (`rememberSyncOwedIfRunning`) is started with Sync Now,
    /// unless the replayed change already starts one or a sync is running.
    public func replayUnsyncedAdds(through committer: SelectionCommitter) {
        guard stage == .ready, notebooksLoaded, let preferences = dependencies.preferences else { return }
        let owed = syncOwedAtQuit
        var startedSync = false
        let adds = unsyncedAdds
        if !adds.isEmpty {
            preferences.removeObject(forKey: Self.unsyncedAddsKey)
            let known = Set(notebooks.map(\.uuid))
            let saved = NotebookList.savedSelection(notebooks)
            let base = committer.phase == .idle ? saved : Set(committer.latest)
            let draft = base.union(adds.filter(known.contains))
            if draft != base {
                committer.change(to: NotebookList.orderedSelection(notebooks, draft: draft), saved: saved)
                startedSync = true
            }
        }
        guard owed else { return }
        preferences.removeObject(forKey: Self.syncOwedKey)
        if !startedSync, state?.sync.state != .running { Task { await syncNow() } }
    }

    /// Which window an action came from, so its problem shows only there.
    private enum ProblemOrigin { case main, settings }

    @discardableResult
    private func perform(from origin: ProblemOrigin = .main, action: (LocalAPI) async throws -> Void) async -> Bool {
        guard let api else { report(.coreUnreachable, from: origin); return false }
        do {
            try await action(api)
            report(nil, from: origin)
            return true
        } catch {
            report(ActionProblem(error), from: origin)
            return false
        }
    }

    private func report(_ newProblem: ActionProblem?, from origin: ProblemOrigin) {
        switch origin {
        case .main: problem = newProblem
        case .settings: settingsProblem = newProblem
        }
    }
}
