import Combine
import RMirrorKit
import SwiftUI

/// The main window after onboarding: one notice at a time under the toolbar, the notebook list, and a
/// small status footer. Ticking a notebook takes effect at once (no Save bar). The toolbar and the
/// title-bar subtitle belong to the window (`MainToolbar`).
struct MainView: View {
    @EnvironmentObject private var store: AppStore
    @StateObject private var browser: MainBrowserModel
    @Environment(\.mainCommands) private var commands
    @Environment(\.undoManager) private var undoManager
    /// Screenshot renderer only: a footer change line to show.
    private let previewChangeMessage: String?

    /// A sync that finished with problems while this window was showing; cleared by the next sync.
    @State private var finishedSync: SyncProgress?
    @State private var lastSyncState: SyncState?
    @State private var resolvingDeleted: Set<String> = []
    /// Which of the notices that apply is on screen (0-based; kept in range when the queue changes).
    @State private var noticeIndex = 0
    /// What the last change that started a sync means, for a few seconds.
    @State private var changeMessage: String?
    @State private var changeMessageID = 0
    /// Why the last tick change could not be saved (`SelectionCommitter.unsavedProblem`).
    @State private var unsavedProblem: ActionProblem?

    /// How long the footer says what a change means.
    static let changeMessageDuration: Duration = .seconds(4)

    /// - Parameters:
    ///   - previewList: screenshot renderer only, how the list starts; nothing is remembered then.
    ///   - previewChangeMessage: screenshot renderer only, a footer change line to show.
    init(previewList: MainListPreview? = nil, previewChangeMessage: String? = nil) {
        self.previewChangeMessage = previewChangeMessage
        _browser = StateObject(wrappedValue: ScreenRenderer.isRendering
            ? MainBrowserModel(defaults: nil, preview: previewList ?? MainListPreview(), now: { Fixtures.now })
            : MainBrowserModel())
    }

    var body: some View {
        VStack(spacing: 0) {
            notice
            MainNotebookSection(
                browser: browser,
                loaded: store.notebooksLoaded,
                deleted: store.deletedNotebooks,
                resolvingDeleted: resolvingDeleted,
                onResolveDeleted: resolveDeleted
            )
            .frame(maxHeight: .infinity)
            StatusFooter(
                notebooksSyncing: browser.selection.count,
                pagesLeft: NotebookList.remainingPages(store.state?.quota),
                limit: store.state?.quota?.limit,
                resetDay: store.state?.quota.flatMap { SharedCopy.resetDay($0) },
                changeMessage: changeMessage ?? previewChangeMessage,
                problem: problemLine
            )
        }
        .sheet(item: $browser.folderSyncRequest) { request in
            FolderSyncSheet(request: request,
                            onConfirm: { browser.confirmFolderSync() },
                            onCancel: { browser.cancelFolderSync() })
        }
        .onAppear {
            browser.committer = commands?.committer
            if let commands { browser.dismissals = commands.noticeDismissals }
            if browser.undoManager == nil { browser.undoManager = undoManager }
            browser.quota = store.state?.quota
            browser.accountChanged(to: MainBrowserModel.accountKey(store.state))
            commands?.browser = browser
        }
        .onDisappear {
            browser.undoManager?.removeAllActions(withTarget: browser)
            if commands?.browser === browser { commands?.browser = nil }
        }
        .task {
            browser.update(store.notebooks, folders: store.folders)
            lastSyncState = store.state?.sync.state
            await store.reloadNotebooks()
            await store.loadDeletedNotebooks()
        }
        .task(id: changeMessageID) {
            guard changeMessage != nil else { return }
            try? await Task.sleep(for: Self.changeMessageDuration)
            if !Task.isCancelled { changeMessage = nil }
        }
        .onReceive(commands?.committer.$unsavedProblem.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) {
            unsavedProblem = $0
        }
        .onReceive(commands?.committedChanges.eraseToAnyPublisher() ?? Empty().eraseToAnyPublisher()) { message in
            changeMessage = message
            changeMessageID += 1
        }
        .onChange(of: undoManager) { if browser.undoManager == nil { browser.undoManager = $0 } }
        .onChange(of: store.notebooks) { browser.update($0, folders: store.folders) }
        .onChange(of: store.folders) { browser.update(store.notebooks, folders: $0) }
        .onChange(of: store.state) { state in
            browser.quota = state?.quota
            browser.accountChanged(to: MainBrowserModel.accountKey(state))
        }
        .onChange(of: store.state?.sync.state) { syncStateChanged(to: $0) }
    }

    // MARK: Notice

    private var notices: NoticeQueue {
        NoticeQueue(state: store.state, remarkableRunning: !store.showsRemarkableAppWarning,
                    selectionNoticeCount: store.selectionNoticeCount, dismissed: browser.dismissedNotices)
    }

    @ViewBuilder
    private var notice: some View {
        let items = notices.items
        if !items.isEmpty {
            let index = min(noticeIndex, items.count - 1)
            let kind = items[index]
            NoticeStrip(
                kind: kind, index: index, count: items.count,
                onAction: action(for: kind),
                onDismiss: { dismiss(kind) },
                onPrevious: { noticeIndex = max(0, index - 1) },
                onNext: { noticeIndex = min(items.count - 1, index + 1) },
                resetDay: store.state?.quota.flatMap { SharedCopy.resetDay($0) },
                uploadsPaused: store.state?.queue.pausedReason == .quota
            )
            Divider()
        }
    }

    private func action(for kind: MainNoticeKind) -> (() -> Void)? {
        switch kind {
        case .signInProblem: return { Task { await store.beginSignIn() } }
        case .serverUnreachable: return { Task { await store.refresh() } }
        case .allowanceUsed: return nil
        case .uploadsPaused: return { Task { await store.resumeSync() } }
        case .remarkableNotRunning:
            return store.remarkableAppInstalled ? { store.openRemarkableApp() } : nil
        case .alreadyOnline: return { syncNotebooksOnServer() }
        }
    }

    private func dismiss(_ kind: MainNoticeKind) {
        browser.dismissNotice(kind)
        // "Already online" is the core's notice too: tell it not to raise it again ("Not Now").
        if case .alreadyOnline = kind { store.dismissSelectionNotice() }
    }

    /// "Sync Them": ticks every notebook already online that is not ticked, at once (one sync, which only
    /// uploads what is new), and makes sure the notice does not come back.
    private func syncNotebooksOnServer() {
        browser.tick(store.notebooksToTickFromNotice(draft: browser.selection))
        store.dismissSelectionNotice()
    }

    // MARK: Footer

    private var problemLine: String? {
        Self.problemLine(unsaved: unsavedProblem, problem: store.problem, finishedSync: finishedSync)
    }

    /// A tick change that could not be saved (kept until a commit succeeds, whatever else the user does),
    /// another action that failed, or a sync that finished with problems. Stays until resolved.
    static func problemLine(unsaved: ActionProblem?, problem: ActionProblem?, finishedSync: SyncProgress?) -> String? {
        if let problem = unsaved ?? problem { return SharedCopy.problem(problem) }
        if let finishedSync { return SharedCopy.resultTitle(finishedSync) }
        return nil
    }

    // MARK: Actions

    private func resolveDeleted(_ uuid: String, _ action: DeletedNotebookAction) {
        resolvingDeleted.insert(uuid)
        Task {
            await store.resolveDeletedNotebook(uuid: uuid, action: action)
            resolvingDeleted.remove(uuid)
            if action == .resync { await store.reloadNotebooks() }
        }
    }

    private func syncStateChanged(to newState: SyncState?) {
        let previous = lastSyncState
        lastSyncState = newState
        if newState == .running {
            finishedSync = nil
            return
        }
        guard previous == .running else { return }
        // A sync just finished: say what went wrong, if anything, and pick up the new page counts.
        if let progress = store.state?.sync, progress.state == .done, Self.showsResult(progress) {
            finishedSync = progress
        }
        Task { await store.reloadNotebooks() }
    }

    /// Whether a finished sync's result is worth a line in the footer.
    static func showsResult(_ progress: SyncProgress) -> Bool {
        progress.outcome == .partial || progress.outcome == .failed || progress.outcome == .stoppedQuota
    }
}
