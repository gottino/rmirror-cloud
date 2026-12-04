import RMirrorKit
import SwiftUI

/// The main window after onboarding: account and status, the month's pages, any sync in progress,
/// and the notebook list with one place to save a changed choice.
struct MainView: View {
    @EnvironmentObject private var store: AppStore
    @StateObject private var browser: MainBrowserModel
    @Environment(\.mainCommands) private var commands
    /// Screenshot renderer only: ticks to show as an unsaved change.
    var previewDraft: Set<String>?

    /// A sync that finished with problems while this window was showing; cleared on dismiss or the next sync.
    @State private var finishedSync: SyncProgress?
    @State private var lastSyncState: SyncState?
    @State private var isSaving = false
    @State private var resolvingDeleted: Set<String> = []
    /// The notebook search field has keyboard focus: Return and Esc then belong to it, not to the footer.
    @FocusState private var searchFocused: Bool

    /// - Parameters:
    ///   - previewDraft: screenshot renderer only, ticks to show as an unsaved change.
    ///   - previewList: screenshot renderer only, how the list starts; nothing is remembered then.
    init(previewDraft: Set<String>? = nil, previewList: MainListPreview? = nil) {
        self.previewDraft = previewDraft
        _browser = StateObject(wrappedValue: ScreenRenderer.isRendering
            ? MainBrowserModel(defaults: nil, preview: previewList ?? MainListPreview(), now: { Fixtures.now })
            : MainBrowserModel())
    }

    var body: some View {
        VStack(spacing: 0) {
            top
                .padding(.horizontal, Theme.Space.l)
                .padding(.top, Theme.Space.l)
                .padding(.bottom, Theme.Space.m)
            Rectangle().fill(Theme.border).frame(height: 1)
            MainNotebookSection(
                browser: browser,
                searchFocused: $searchFocused,
                loaded: store.notebooksLoaded,
                deleted: store.deletedNotebooks,
                resolvingDeleted: resolvingDeleted,
                onResolveDeleted: resolveDeleted
            )
            .frame(maxHeight: .infinity)
            if !browser.diff.isEmpty {
                MainFooter(
                    diff: browser.diff,
                    quota: store.state?.quota,
                    isSaving: isSaving,
                    isSyncRunning: isSyncRunning,
                    takesReturn: WindowRules.defaultButtonTakesReturn(searchFieldFocused: searchFocused,
                                                                      listHasKeyboard: browser.listHasKeyboard),
                    takesEscape: WindowRules.defaultButtonsTakeKeys(searchFieldFocused: searchFocused),
                    onCancel: { browser.cancel() },
                    onSave: { Task { await save() } }
                )
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.15), value: browser.diff.isEmpty)
        .onAppear {
            // Edit › Find (Cmd-F) lives in the menu bar; it reaches the search field through here.
            browser.focusSearch = { searchFocused = true }
            commands?.browser = browser
        }
        .onDisappear {
            if commands?.browser === browser { commands?.browser = nil }
        }
        .task {
            browser.update(store.notebooks, folders: store.folders)
            if let previewDraft { browser.replaceDraft(previewDraft) }
            lastSyncState = store.state?.sync.state
            await store.reloadNotebooks()
            await store.loadDeletedNotebooks()
        }
        .onChange(of: store.notebooks) { browser.update($0, folders: store.folders) }
        .onChange(of: store.folders) { browser.update(store.notebooks, folders: $0) }
        .onChange(of: store.state?.sync.state) { syncStateChanged(to: $0) }
    }

    // MARK: Top block

    private var top: some View {
        VStack(alignment: .leading, spacing: Theme.Space.m) {
            MainHeader(
                email: store.state?.auth.email,
                status: SharedCopy.statusLine(stage: store.stage, state: store.state),
                tone: MainStatus.tone(stage: store.stage, state: store.state),
                webURL: MainStatus.dashboardURL(store.state)
            )
            if let quota = store.state?.quota {
                MainAllowance(quota: quota, uploadsPaused: store.state?.queue.pausedReason == .quota)
            }
            notices
        }
    }

    @ViewBuilder
    private var notices: some View {
        if let state = store.state, state.sync.state == .running {
            MainSyncProgressStrip(counts: state.sync.counts)
        } else if let finishedSync {
            MainNotice(kind: .attention, systemImage: "exclamationmark.circle",
                       title: SharedCopy.resultTitle(finishedSync),
                       lines: SharedCopy.resultDetails(finishedSync, quota: store.state?.quota),
                       onDismiss: { self.finishedSync = nil }) {
                if SharedCopy.resultOffersRetry(finishedSync, quota: store.state?.quota) {
                    Button(MainCopy.tryAgain) { Task { await retrySync() } }
                        .buttonStyle(.rmSecondary)
                        .disabled(store.isStartingSync)
                }
            }
        }
        if let state = store.state, MainStatus.offersResume(state) {
            MainNotice(kind: .info, systemImage: "pause.circle", title: MainCopy.pausedTitle,
                       lines: [MainCopy.pausedBody]) {
                Button(MainCopy.tryAgain) { Task { await store.resumeSync() } }
                    .buttonStyle(.rmSecondary)
            }
        }
        if store.showsRemarkableAppWarning {
            MainNotice(kind: .attention, systemImage: "exclamationmark.circle",
                       title: MainCopy.remarkableNotRunningTitle,
                       lines: [MainCopy.remarkableNotRunningBody]) {
                if store.remarkableAppInstalled {
                    Button(MainCopy.openRemarkable) { store.openRemarkableApp() }
                        .buttonStyle(.rmSecondary)
                }
            }
        }
        if store.selectionNoticeCount > 0 {
            // After the remarkable-app notice when both apply. Main window only: no menu bar line,
            // no attention dot, never opens the window.
            let count = store.selectionNoticeCount
            MainNotice(kind: .info, systemImage: "icloud",
                       title: MainCopy.selectionNoticeTitle(count: count),
                       lines: [MainCopy.selectionNoticeBody(count: count)]) {
                Button(MainCopy.notNow) { store.dismissSelectionNotice() }
                    .buttonStyle(.rmSecondary)
                Button(MainCopy.syncThem(count: count)) { tickNotebooksOnServer() }
                    .buttonStyle(.rmSecondary)
            }
        }
        if let problem = store.problem {
            MainNotice(kind: .problem, systemImage: "exclamationmark.triangle",
                       lines: [SharedCopy.problem(problem)],
                       onDismiss: { store.dismissProblem() })
        }
    }

    // MARK: Actions

    private var isSyncRunning: Bool { store.state?.sync.state == .running }

    private func save() async {
        guard !isSaving else { return }
        isSaving = true
        defer { isSaving = false }
        let selection = browser.selectionToSave
        let saved: Bool
        if browser.diff.onlyRemoves {
            saved = await store.saveSelection(notebookUUIDs: selection)
        } else {
            finishedSync = nil
            saved = await store.syncSelection(notebookUUIDs: selection)
        }
        if saved { browser.markSaved() }
    }

    /// "Tick them": ticks every notebook already online in the list, exactly as if ticked by hand (the
    /// footer then offers "Save and sync"), and makes sure the notice does not come back.
    private func tickNotebooksOnServer() {
        browser.tick(store.notebooksToTickFromNotice(draft: browser.draft))
        store.dismissSelectionNotice()
    }

    /// "Try again" after a sync with failed pages: sync the saved choice again.
    private func retrySync() async {
        finishedSync = nil
        await store.syncSelection(notebookUUIDs: NotebookList.orderedSelection(browser.notebooks, draft: browser.saved))
    }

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
        // A sync just finished: show what went wrong, if anything, and pick up the new page counts.
        if let progress = store.state?.sync, progress.state == .done, MainStatus.showsResult(progress) {
            finishedSync = progress
        }
        Task { await store.reloadNotebooks() }
    }
}
