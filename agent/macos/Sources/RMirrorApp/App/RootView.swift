import RMirrorKit
import SwiftUI

/// The main window's content: exactly one screen, chosen by the store's stage.
struct RootView: View {
    @EnvironmentObject private var store: AppStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The change from one screen to the next: a short cross-fade, or an instant swap with Reduce Motion on.
    static func stageAnimation(reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : .easeInOut(duration: 0.2)
    }

    var body: some View {
        Group {
            switch store.stage {
            case .starting: StartingView()
            case .coreProblem(let failure): CoreProblemView(failure: failure)
            case .signIn(let reason): SignInView(reason: reason)
            case .remarkableMissing: RemarkableMissingView()
            case .permission: PermissionView()
            case .firstSync: FirstSyncView()
            case .firstSyncProgress: FirstSyncProgressView()
            case .firstSyncResult: FirstSyncResultView()
            case .ready: MainView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.background).foregroundStyle(Theme.text)
        .animation(Self.stageAnimation(reduceMotion: reduceMotion), value: store.stage)
    }
}
