import RMirrorKit
import SwiftUI

/// Settings › Developer: which server rMirror talks to. Only offered when ⌥ is held as Settings opens (or
/// with the `showDeveloperOptions` default).
struct DeveloperPane: View {
    @EnvironmentObject private var store: AppStore

    enum ServerChoice: Hashable { case production, staging, custom }

    @State private var server: ServerChoice = .production
    @State private var customURL = ""
    @State private var urlError = false
    @State private var needsSignIn = false
    @State private var loadedFromSettings: AppSettings?

    var body: some View {
        Form {
            SettingsProblemRow()
            if let settings = store.settings {
                Section {
                    Picker(SettingsCopy.Developer.server, selection: $server) {
                        Text(SettingsCopy.Developer.production).tag(ServerChoice.production)
                        Text(SettingsCopy.Developer.staging).tag(ServerChoice.staging)
                        Text(SettingsCopy.Developer.custom).tag(ServerChoice.custom)
                    }
                    .onChange(of: server) { _ in urlError = false; needsSignIn = false }
                    if server == .custom {
                        TextField(SettingsCopy.Developer.urlLabel, text: $customURL,
                                  prompt: Text(SettingsCopy.Developer.urlPlaceholder))
                            .onSubmit { applyServer(settings) }
                        if urlError {
                            Text(SettingsCopy.Developer.urlInvalid).foregroundStyle(Theme.danger)
                        }
                    }
                    HStack {
                        Button(SettingsCopy.Developer.apply) { applyServer(settings) }
                            .disabled(!serverChanged(settings))
                        if needsSignIn {
                            Text(SettingsCopy.Developer.needsSignIn).foregroundStyle(Theme.warning)
                        }
                    }
                } footer: {
                    Text(SettingsCopy.Developer.note)
                }
            } else {
                SettingsLoadingRow()
            }
        }
        .formStyle(.grouped)
        .settingsPaneFrame()
        .task {
            await store.loadSettings()
            syncFields()
        }
        .onChange(of: store.settings) { _ in syncFields() }
    }

    private func syncFields() {
        guard let settings = store.settings, settings != loadedFromSettings else { return }
        loadedFromSettings = settings
        switch settings.environment.name {
        case .production: server = .production
        case .staging: server = .staging
        default:
            server = .custom
            customURL = settings.environment.apiURL
        }
    }

    private func environmentSetting(_ settings: AppSettings) -> EnvironmentSetting? {
        switch server {
        case .production:
            return EnvironmentSetting(name: .production, apiURL: settings.environmentPresets["production"] ?? "")
        case .staging:
            return EnvironmentSetting(name: .staging, apiURL: settings.environmentPresets["staging"] ?? "")
        case .custom:
            let trimmed = customURL.trimmingCharacters(in: .whitespacesAndNewlines)
            return SettingsCopy.isValidServerURL(trimmed) ? EnvironmentSetting(name: .custom, apiURL: trimmed) : nil
        }
    }

    private func serverChanged(_ settings: AppSettings) -> Bool {
        switch server {
        case .production: return settings.environment.name != .production
        case .staging: return settings.environment.name != .staging
        case .custom:
            return settings.environment.name != .custom
                || settings.environment.apiURL != customURL.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    private func applyServer(_ settings: AppSettings) {
        guard let setting = environmentSetting(settings) else { urlError = true; return }
        urlError = false
        Task {
            let signInNeeded = await store.updateSettings(SettingsUpdate(environment: setting))
            needsSignIn = signInNeeded
        }
    }
}
