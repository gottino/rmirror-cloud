import RMirrorKit
import SwiftUI

/// macOS blocks rMirror from reading the reMarkable app's folder (Full Disk Access).
/// The store keeps polling, so if access appears without a relaunch the screen moves on.
struct PermissionView: View {
    static let settingsURL: StaticString = "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles"

    var body: some View {
        OnboardingLayout(
            step: Stage.permission.onboardingStep,
            title: OnboardingCopy.permissionTitle,
            message: OnboardingCopy.permissionWhy
        ) {
            VStack(alignment: .leading, spacing: Theme.Space.m) {
                OnboardingStep(number: 1, text: OnboardingCopy.permissionStepOpen)
                OnboardingStep(number: 2, text: OnboardingCopy.permissionStepTurnOn)
                OnboardingStep(number: 3, text: OnboardingSystem.canRelaunch
                    ? OnboardingCopy.permissionStepReopen : OnboardingCopy.permissionStepReopenManually)
                OnboardingWaitingLine(text: OnboardingCopy.checksByItself)
                    .padding(.top, Theme.Space.xs)
            }
        } actions: {
            if OnboardingSystem.canRelaunch {
                Button(OnboardingCopy.reopen) { OnboardingSystem.relaunch() }
            }
            Button(OnboardingCopy.openSystemSettings) { OnboardingSystem.openSystemSettings(Self.settingsURL) }
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(.defaultAction)
        }
    }
}
