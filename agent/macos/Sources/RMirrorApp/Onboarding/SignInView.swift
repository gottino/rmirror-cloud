import RMirrorKit
import SwiftUI

/// Sign-in happens in the browser. This screen starts it and waits for it to finish.
struct SignInView: View {
    @EnvironmentObject private var store: AppStore
    let reason: Stage.SignInReason

    var body: some View {
        if store.isWaitingForSignIn {
            waiting
        } else {
            start
        }
    }

    private var start: some View {
        OnboardingLayout(
            step: Stage.signIn(reason: reason).onboardingStep,
            title: reason == .expired ? OnboardingCopy.signInRenewTitle : OnboardingCopy.signInTitle,
            message: reason == .expired ? OnboardingCopy.signInRenewMessage : OnboardingCopy.signInIntro
        ) {
            VStack(alignment: .leading, spacing: Theme.Space.s) {
                Text(OnboardingCopy.signInHint)
                    .font(.callout)
                    .foregroundStyle(Theme.textSecondary)
                OnboardingProblemLine(problem: store.problem)
            }
        } actions: {
            Button(OnboardingCopy.signIn) { Task { await store.beginSignIn() } }
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(.defaultAction)
        }
    }

    private var waiting: some View {
        OnboardingLayout(step: Stage.signIn(reason: reason).onboardingStep, title: OnboardingCopy.connectingTitle) {
            OnboardingWaitingLine(text: OnboardingCopy.connectingMessage)
        } actions: {
            Button(OnboardingCopy.cancel) { store.cancelSignIn() }
                .keyboardShortcut(.cancelAction)
            Button(OnboardingCopy.openSignInAgain) { Task { await store.beginSignIn() } }
                .buttonStyle(.borderedProminent)
                .keyboardShortcut(.defaultAction)
        }
    }
}
