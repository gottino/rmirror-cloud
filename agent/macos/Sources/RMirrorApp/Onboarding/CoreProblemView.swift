import AppKit
import RMirrorKit
import SwiftUI

/// rMirror's background part cannot run. Names the cause in words (never exit codes or paths) and
/// offers Show Log and Contact Support….
struct CoreProblemView: View {
    @EnvironmentObject private var store: AppStore
    let failure: CoreFailure

    var body: some View {
        OnboardingLayout(title: title, message: message) {
            Text(OnboardingCopy.coreProblemCause(failure))
                .font(.body)
                .fixedSize(horizontal: false, vertical: true)
        } actions: {
            if failure != .portInUse {
                Button(OnboardingCopy.quit) { NSApp.terminate(nil) }
                    .keyboardShortcut(.cancelAction)
            }
            Button(OnboardingCopy.contactSupport) { OnboardingSystem.contactSupport() }
            Button(OnboardingCopy.showLog) { OnboardingSystem.showLog() }
            Button(OnboardingCopy.tryAgain) { store.restartCore() }
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(.defaultAction)
        }
    }

    private var title: String {
        failure == .portInUse ? OnboardingCopy.otherCopyTitle : OnboardingCopy.cannotStartTitle
    }

    private var message: String {
        switch failure {
        case .portInUse: return OnboardingCopy.otherCopyMessage
        case .cannotLaunch: return OnboardingCopy.cannotStartMissingPart
        case .readyTimeout, .crashLoop: return OnboardingCopy.cannotStartMessage
        }
    }
}
