import AppKit
import RMirrorKit
import SwiftUI

/// Settings › Sync: the reMarkable folder and the page limit.
struct SyncPane: View {
    @EnvironmentObject private var store: AppStore

    @State private var limitEnabled = false
    @State private var limitText = ""
    @State private var limitError = false
    @State private var loadedFromSettings: AppSettings?

    var body: some View {
        Form {
            SettingsProblemRow()
            if let settings = store.settings {
                Section {
                    LabeledContent(SettingsCopy.folderLabel) {
                        Text(settings.sourceDirectory ?? SettingsCopy.folderNotSet)
                            .lineLimit(3)
                            .truncationMode(.middle)
                            .multilineTextAlignment(.trailing)
                            .textSelection(.enabled)
                    }
                    Button(SettingsCopy.chooseFolder) { chooseFolder() }
                } footer: {
                    Text(SettingsCopy.folderExplanation)
                }
                Section {
                    Toggle(SettingsCopy.limitPages, isOn: Binding(
                        get: { limitEnabled },
                        set: { on in
                            limitEnabled = on
                            limitError = false
                            if on {
                                if limitText.isEmpty { limitText = "100" }
                                saveLimit()
                            } else {
                                Task { await store.updateSettings(SettingsUpdate(pageLimit: .some(nil))) }
                            }
                        }
                    ))
                    if limitEnabled {
                        LabeledContent(SettingsCopy.pageLimitField) {
                            HStack {
                                TextField(SettingsCopy.pageLimitField, text: $limitText)
                                    .labelsHidden()
                                    .multilineTextAlignment(.trailing)
                                    .frame(width: 70)
                                    .onSubmit { saveLimit() }
                                Button(SettingsCopy.save) { saveLimit() }
                            }
                        }
                    }
                } footer: {
                    VStack(alignment: .leading, spacing: Theme.Space.xs) {
                        Text(SettingsCopy.limitPagesExplanation)
                        if limitError {
                            Text(SettingsCopy.pageLimitInvalid).foregroundStyle(Theme.danger)
                        }
                    }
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
        if let limit = settings.pageLimit {
            limitEnabled = true
            limitText = String(limit)
        } else {
            limitEnabled = false
        }
    }

    private func saveLimit() {
        let trimmed = limitText.trimmingCharacters(in: .whitespaces)
        guard let value = Int(trimmed), SettingsCopy.pageLimitRange.contains(value) else {
            limitError = true
            return
        }
        limitError = false
        Task { await store.updateSettings(SettingsUpdate(pageLimit: .some(value))) }
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = SettingsCopy.chooseFolderPrompt
        panel.message = SettingsCopy.chooseFolderMessage
        guard panel.runModal() == .OK, let url = panel.url else { return }
        Task { await store.updateSettings(SettingsUpdate(sourceDirectory: url.path)) }
    }
}
