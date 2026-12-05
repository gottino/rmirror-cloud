import AppKit
import RMirrorKit
import SwiftUI

/// Settings › General: starting with the Mac, the reMarkable app, and whether rMirror may notify.
struct GeneralPane: View {
    @EnvironmentObject private var store: AppStore

    @State private var loginEnabled = LoginItem.isEnabled
    @State private var loginNeedsApproval = LoginItem.needsApprovalInSystemSettings
    @AppStorage(SettingsKeys.notifyProblems) private var notifyProblems = true

    var body: some View {
        Form {
            Section {
                Toggle(SettingsCopy.openAtLogin, isOn: Binding(
                    get: { loginEnabled },
                    set: { newValue in
                        LoginItem.setEnabled(newValue)
                        refreshLoginItem()
                    }
                ))
                if loginNeedsApproval {
                    Text(SettingsCopy.loginItemOff).font(.callout).foregroundStyle(.secondary)
                    Button(SettingsCopy.openLoginItems) { LoginItem.openSystemSettings() }
                }
            }
            Section {
                Toggle(SettingsCopy.openRemarkableAtStart, isOn: Binding(
                    get: { store.opensRemarkableAppAtStart },
                    set: { store.setOpensRemarkableAppAtStart($0) }
                ))
            } footer: {
                Text(SettingsCopy.openRemarkableAtStartExplanation)
            }
            Section {
                Toggle(SettingsCopy.notifyProblems, isOn: $notifyProblems)
            } footer: {
                Text(SettingsCopy.notifyProblemsExplanation)
            }
            if let version {
                Section { Text(SettingsCopy.versionLine(version)).foregroundStyle(.secondary) }
            }
        }
        .formStyle(.grouped)
        .settingsPaneFrame()
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            refreshLoginItem()
        }
    }

    private var version: String? {
        (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? store.state?.coreVersion
    }

    private func refreshLoginItem() {
        loginEnabled = LoginItem.isEnabled
        loginNeedsApproval = LoginItem.needsApprovalInSystemSettings
    }
}
