import RMirrorKit
import SwiftUI

/// The guided first sync finished. Shows what happened and where to go next.
struct FirstSyncResultView: View {
    @EnvironmentObject private var store: AppStore
    /// nil while the first page is being fetched. `.ready` shows the page beside its text, `.fallback` today's result.
    @State private var firstPage: FirstPage?
    /// Screenshots only: show this page and fetch nothing.
    var previewPage: FirstPage?

    private var page: FirstPage? { previewPage ?? firstPage }

    private var progress: SyncProgress { store.state?.sync ?? SyncProgress(state: .done) }

    /// The website's notebook list, if the core knows where the website is (and `SafeURL` allows it).
    private var dashboardURL: URL? { MainCommands.dashboardURL(store.state) }

    /// The notebooks the first sync used (the saved selection), for "Try again".
    private var selectedNotebookUUIDs: [String] {
        store.notebooks.filter(\.selected).map(\.uuid)
    }

    private var offersRetry: Bool {
        SharedCopy.resultOffersRetry(progress, quota: store.state?.quota) && !selectedNotebookUUIDs.isEmpty
    }

    var body: some View {
        Group {
            if case .ready(let name, let summary, let count, let pdf) = page {
                readyBody(name: name, page: summary, count: count, pdf: pdf)
            } else {
                resultBody
            }
        }
        .onChange(of: wantsWide) { wide in store.setWantsWideWindow(wide) }
        .onAppear { store.setWantsWideWindow(wantsWide) }
        .onDisappear { store.setWantsWideWindow(false) }
        // The list loaded before the sync started: `loadFirstPage` reloads it, so the saved selection is
        // current, then waits for the first page's text. Cancelled with the view.
        .task {
            if previewPage != nil { return }
            firstPage = await store.loadFirstPage()
        }
    }

    private var wantsWide: Bool {
        if case .ready = page { return true }
        return false
    }

    /// A finished sync that was not clean: its title and counts go beside the page. Nothing while it runs.
    private var showsResultDetails: Bool { progress.hasFinishedResult && progress.outcome != .success }

    /// Notebooks other than the one shown, for the footer.
    private var otherNotebooks: Int { max(selectedNotebookUUIDs.count - 1, 0) }

    private func readyBody(name: String, page: PageSummary, count: Int, pdf: Data) -> some View {
        VStack(alignment: .leading, spacing: Theme.Space.l) {
            VStack(alignment: .leading, spacing: Theme.Space.xs) {
                Text(OnboardingCopy.firstPageTitle)
                    .font(.title2)
                    .accessibilityAddTraits(.isHeader)
                Text(OnboardingCopy.firstPageSubtitle(notebook: name, page: page.pageNumber, of: count))
                    .font(.body)
                    .foregroundStyle(Theme.textSecondary)
            }
            PageBesideText(pdf: pdf, text: page.ocrText ?? "", pageLabel: OnboardingCopy.pageAccessibility,
                           textLabel: OnboardingCopy.pageTextAccessibility)
            if showsResultDetails {
                // A partial, stopped or failed sync keeps its explanation next to the page.
                VStack(alignment: .leading, spacing: Theme.Space.xs) {
                    Text(SharedCopy.resultTitle(progress)).font(.headline)
                    ForEach(SharedCopy.resultDetails(progress, quota: store.state?.quota), id: \.self) { line in
                        Text(line).font(.body).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            OnboardingProblemLine(problem: store.problem)
            if otherNotebooks > 0, progress.state == .running {
                Text(OnboardingCopy.moreSyncing(notebooks: otherNotebooks))
                    .font(.body)
                    .foregroundStyle(Theme.textSecondary)
            }
            Divider()
            HStack(spacing: Theme.Space.s) {
                Button(OnboardingCopy.done) { store.finishGuidedSync() }
                    .keyboardShortcut(.cancelAction)
                if offersRetry { retryButton }
                if let dashboardURL {
                    Button(OnboardingCopy.seeItOnWeb) { OnboardingSystem.openInBrowser(dashboardURL) }
                }
                Button(OnboardingCopy.openRMirror) { store.finishGuidedSync() }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .padding(.horizontal, Theme.Space.xl)
        .padding(.vertical, Theme.Space.l)
        // A fixed width, as `OnboardingLayout` has: the window measures at the ideal size.
        .frame(width: WindowCoordinator.MainWindowSize.firstPageWidth, alignment: .topLeading)
        .tint(Theme.accent)
    }

    private var resultBody: some View {
        OnboardingLayout(title: SharedCopy.resultTitle(progress)) {
            VStack(alignment: .leading, spacing: Theme.Space.s) {
                ForEach(SharedCopy.resultDetails(progress, quota: store.state?.quota), id: \.self) { line in
                    Text(line)
                        .font(.body)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Text(OnboardingCopy.whatHappensNext)
                    .font(.body)
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                OnboardingProblemLine(problem: store.problem)
                if page == nil { OnboardingWaitingLine(text: OnboardingCopy.loadingFirstPage) }
            }
        } actions: {
            buttons
        }
    }

    /// Secondary buttons first, the default last (the system's order at the right of a bar).
    @ViewBuilder
    private var buttons: some View {
        if let dashboardURL {
            Button(OnboardingCopy.done) { store.finishGuidedSync() }
                .keyboardShortcut(.cancelAction)
            if offersRetry { retryButton }
            Button(OnboardingCopy.openOnWeb) { OnboardingSystem.openInBrowser(dashboardURL) }
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(.defaultAction)
        } else {
            if offersRetry { retryButton }
            Button(OnboardingCopy.done) { store.finishGuidedSync() }
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(.defaultAction)
        }
    }

    private var retryButton: some View {
        Button {
            let uuids = selectedNotebookUUIDs
            Task { await store.startGuidedSync(notebookUUIDs: uuids) }
        } label: {
            OnboardingBusyLabel(title: OnboardingCopy.tryAgain, busy: store.isStartingSync)
        }
        .disabled(store.isStartingSync)
    }
}
