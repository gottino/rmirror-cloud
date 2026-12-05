import RMirrorKit
import SwiftUI

/// What the settings panes share: one width, and the rows that report a problem or a load in progress.
enum SettingsLayout {
    /// Every pane is this wide; its height is what its form needs.
    static let paneWidth: CGFloat = 480
}

extension View {
    /// A pane's frame: fixed width, height from the content.
    func settingsPaneFrame() -> some View {
        frame(width: SettingsLayout.paneWidth).fixedSize(horizontal: false, vertical: true)
    }
}

/// A settings problem (a change that could not be saved, a sign-out that failed), as the form's first row.
struct SettingsProblemRow: View {
    @EnvironmentObject private var store: AppStore

    var body: some View {
        if let problem = store.settingsProblem {
            Section {
                Label(SharedCopy.problem(problem), systemImage: "exclamationmark.triangle")
                    .foregroundStyle(Theme.danger)
                    .accessibilityElement(children: .combine)
            }
        }
    }
}

/// Shown while the core's settings have not loaded yet.
struct SettingsLoadingRow: View {
    var body: some View {
        Section {
            HStack(spacing: Theme.Space.s) {
                ProgressView().controlSize(.small)
                Text(SettingsCopy.loading).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
        }
    }
}
