import RMirrorKit
import SwiftUI

/// The guided first sync is running: live progress and the reassurance that closing is fine.
struct FirstSyncProgressView: View {
    @EnvironmentObject private var store: AppStore

    private var counts: SyncCounts { store.state?.sync.counts ?? SyncCounts() }

    var body: some View {
        OnboardingLayout(step: Stage.firstSyncProgress.onboardingStep, title: OnboardingCopy.progressTitle) {
            VStack(alignment: .leading, spacing: Theme.Space.m) {
                progressBar
                HStack(alignment: .firstTextBaseline) {
                    Text(SharedCopy.progressLine(counts))
                        .font(.body.weight(.medium))
                        .monospacedDigit()
                    Spacer(minLength: Theme.Space.m)
                    if let notebookLine = SharedCopy.notebookProgressLine(counts) {
                        Text(notebookLine)
                            .font(.body)
                            .foregroundStyle(Theme.textSecondary)
                            .monospacedDigit()
                    }
                }
                Text(OnboardingCopy.progressReassurance)
                    .font(.body)
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Theme.Space.xs)
            }
        }
    }

    /// Determinate once the total is known, otherwise the system's indeterminate bar.
    @ViewBuilder
    private var progressBar: some View {
        if let fraction = SharedCopy.progressFraction(counts) {
            ProgressView(value: fraction)
                .progressViewStyle(.linear)
                .accessibilityLabel(SharedCopy.progressLine(counts))
        } else {
            ProgressView()
                .progressViewStyle(.linear)
                .accessibilityLabel(SharedCopy.progressLine(counts))
        }
    }
}
