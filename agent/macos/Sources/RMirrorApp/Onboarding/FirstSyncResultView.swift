import RMirrorKit
import SwiftUI

/// The guided first sync finished. Shows what happened and where to go next.
struct FirstSyncResultView: View {
    @EnvironmentObject private var store: AppStore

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
            }
        } actions: {
            buttons
        }
        // The list loaded before the sync started; reload so the saved selection is current.
        .task { await store.reloadNotebooks() }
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
