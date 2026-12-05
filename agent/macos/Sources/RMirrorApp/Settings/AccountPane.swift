import AppKit
import RMirrorKit
import SwiftUI

/// Settings › Account: who is signed in, the month's pages, the web account, and signing out.
struct AccountPane: View {
    @EnvironmentObject private var store: AppStore
    @State private var confirmingSignOut = false

    /// Brings the main window forward (where the sign-in page and its waiting state live).
    var openMain: () -> Void = {}

    var body: some View {
        Form {
            SettingsProblemRow()
            switch AccountStatus(store.state?.auth) {
            case .signedIn(let email):
                Section {
                    LabeledContent(SettingsCopy.signedInAs) {
                        Text(email).textSelection(.enabled)
                    }
                    if let allowance = SettingsCopy.allowanceLine(quota: store.state?.quota) {
                        LabeledContent(SettingsCopy.pagesThisMonth) {
                            Text(allowance).monospacedDigit()
                        }
                    }
                }
                accountActions
            case .offline(let email):
                Section {
                    if let email {
                        LabeledContent(SettingsCopy.signedInAs) {
                            Text(email).textSelection(.enabled)
                        }
                    }
                    Text(SettingsCopy.serverUnreachable).foregroundStyle(.secondary)
                }
                accountActions
            case .signedOut:
                Section {
                    Text(SettingsCopy.notSignedIn).foregroundStyle(.secondary)
                    Button(SettingsCopy.signIn) {
                        openMain()
                        Task { await store.beginSignIn() }
                    }
                }
            }
        }
        .formStyle(.grouped)
        .settingsPaneFrame()
        .alert(SettingsCopy.signOutConfirmTitle, isPresented: $confirmingSignOut) {
            Button(SettingsCopy.signOutConfirmAction, role: .destructive) {
                Task { await store.signOut() }
            }
            Button(SettingsCopy.cancel, role: .cancel) {}
        } message: {
            Text(SettingsCopy.signOutConfirmBody)
        }
    }

    @ViewBuilder
    private var accountActions: some View {
        Section {
            Button(SettingsCopy.openAccountOnWeb) { openAccountOnWeb() }
                .disabled(dashboardURL == nil)
            Button(SettingsCopy.signOut) { confirmingSignOut = true }
        }
    }

    private var dashboardURL: URL? { MainCommands.dashboardURL(store.state) }

    private func openAccountOnWeb() {
        if let url = dashboardURL { NSWorkspace.shared.open(url) }
    }
}
