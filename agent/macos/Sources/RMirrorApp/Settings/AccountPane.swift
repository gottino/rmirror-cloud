import AppKit
import RMirrorKit
import SwiftUI

/// Settings › Account: who is signed in, the month's pages, the web account, and signing out.
struct AccountPane: View {
    @EnvironmentObject private var store: AppStore
    @State private var confirmingSignOut = false

    var body: some View {
        Form {
            SettingsProblemRow()
            if let email = store.state?.auth.email, store.state?.auth.signedIn == true {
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
                Section {
                    Button(SettingsCopy.openAccountOnWeb) { openAccountOnWeb() }
                        .disabled(dashboardURL == nil)
                    Button(SettingsCopy.signOut) { confirmingSignOut = true }
                }
            } else {
                Section { Text(SettingsCopy.notSignedIn).foregroundStyle(.secondary) }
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

    private var dashboardURL: URL? { MainCommands.dashboardURL(store.state) }

    private func openAccountOnWeb() {
        if let url = dashboardURL { NSWorkspace.shared.open(url) }
    }
}
