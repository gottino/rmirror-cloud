import AppKit
import RMirrorKit
import SwiftUI

/// The core of the window: the view switch, search, list actions and the notebook rows.
struct MainNotebookSection: View {
    @ObservedObject var browser: MainBrowserModel
    /// Owned by `MainView`, which also hands it to the footer (see `WindowRules.defaultButtonsTakeKeys`).
    var searchFocused: FocusState<Bool>.Binding
    let loaded: Bool
    let deleted: [DeletedNotebook]
    let resolvingDeleted: Set<String>
    let onResolveDeleted: (String, DeletedNotebookAction) -> Void

    var body: some View {
        VStack(spacing: 0) {
            if browser.hasNotebooks {
                toolbar
                    .padding(.horizontal, Theme.Space.l)
                    .padding(.top, Theme.Space.m)
                    .padding(.bottom, Theme.Space.s)
                Rectangle().fill(Theme.border).frame(height: 1)
            }
            content
        }
    }

    /// Three lines: title and search; the intro; the view switch with its own actions on the left and
    /// "Select all / Select none" on the right. The view's actions are either "Expand all / Collapse all"
    /// (Folders, not while searching) or "Synced only" (Recent), never both, so the line fits at the
    /// window's narrowest without a menu.
    private var toolbar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: Theme.Space.m) {
                Text(MainCopy.listTitle).font(.headline)
                Spacer(minLength: Theme.Space.m)
                MainSearchField(text: $browser.query, focused: searchFocused)
                    .frame(maxWidth: 260)
            }
            if browser.view == .folders {
                Text(MainCopy.listIntroFolders)
                    .font(.callout)
                    .foregroundStyle(Theme.textSecondary)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: Theme.Space.m) {
                Picker(MainCopy.viewPickerLabel, selection: Binding(get: { browser.view }, set: { browser.setView($0) })) {
                    Text(MainCopy.viewFolders).tag(NotebookListView.folders)
                    Text(MainCopy.viewRecent).tag(NotebookListView.recent)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .fixedSize()
                .accessibilityLabel(MainCopy.viewPickerLabel)
                if browser.view == .folders {
                    if !browser.isSearching {
                        quietLink(MainCopy.expandAll, enabled: browser.canExpandAll) { browser.expandAll() }
                        quietLink(MainCopy.collapseAll, enabled: browser.canCollapseAll) { browser.collapseAll() }
                    }
                } else {
                    MainFilterToggle(title: MainCopy.showSyncedOnly, help: MainCopy.syncedOnlyHelp, isOn: browser.syncedOnly) {
                        browser.setSyncedOnly(!browser.syncedOnly)
                    }
                }
                Spacer(minLength: Theme.Space.s)
                quietLink(showsShownWording ? MainCopy.syncAllShown : MainCopy.syncAll,
                          enabled: !browser.allVisibleSelected) { browser.selectAllVisible() }
                quietLink(showsShownWording ? MainCopy.syncNoneShown : MainCopy.syncNone,
                          enabled: !browser.noVisibleSelected) { browser.selectNoneVisible() }
            }
            .frame(minHeight: 28)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// "Select all shown" whenever the list shows only some notebooks (a search, or Recent with "Synced only").
    private var showsShownWording: Bool {
        browser.isSearching || (browser.view == .recent && browser.syncedOnly)
    }

    private func quietLink(_ title: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(.rmLink)
            .lineLimit(1)
            .fixedSize()
            .disabled(!enabled)
            .opacity(enabled ? 1 : 0.45)
    }

    @ViewBuilder
    private var content: some View {
        if !loaded && !browser.hasNotebooks {
            MainEmptyState(systemImage: nil, title: MainCopy.loading)
        } else if !browser.hasNotebooks && deleted.isEmpty {
            MainEmptyState(systemImage: "book.closed", title: MainCopy.emptyTitle, message: MainCopy.emptyBody)
        } else {
            VStack(spacing: 0) {
                if !deleted.isEmpty && !browser.isSearching {
                    MainDeletedSection(notebooks: deleted, pageCounts: browser.pageCounts,
                                       resolving: resolvingDeleted, onResolve: onResolveDeleted)
                        .padding(.horizontal, Theme.Space.l)
                        .padding(.vertical, Theme.Space.m)
                }
                if browser.outline.isEmpty {
                    if browser.isSearching {
                        MainNoMatches(query: browser.query) { browser.query = "" }
                    } else if browser.view == .recent && browser.syncedOnly {
                        MainNoSynced { browser.setSyncedOnly(false) }
                    }
                    Spacer(minLength: 0)
                } else {
                    outline
                }
            }
        }
    }

    private var outline: some View {
        NotebookOutlineView(
            tree: browser.outline,
            title: title,
            detail: { item in
                guard browser.isFlat, case .notebook(let id) = item else { return nil }
                return browser.tree.pathText(of: id)
            },
            checkState: checkState,
            status: status,
            accessibility: accessibility,
            onToggle: { browser.toggle($0) },
            expanded: Binding(get: { browser.expanded }, set: { browser.setExpanded($0) }),
            selection: $browser.selectedRow,
            tallRows: browser.isFlat,
            onKeyboardFocus: { focused in
                if browser.listHasKeyboard != focused { browser.listHasKeyboard = focused }
            }
        )
    }

    // MARK: Rows

    private func title(_ item: TreeItem) -> String {
        switch item {
        case .folder(let id): return browser.tree.folders[id]?.name ?? ""
        case .notebook(let id): return browser.tree.notebooks[id]?.name ?? ""
        }
    }

    private func checkState(_ item: TreeItem) -> NSControl.StateValue {
        switch item {
        case .folder(let id):
            switch browser.checkState(id) {
            case .off: return .off
            case .mixed: return .mixed
            case .on: return .on
            }
        case .notebook(let id):
            return browser.isSelected(id) ? .on : .off
        }
    }

    /// Folders: "3 of 5 syncing". Notebooks: how much has synced (for ones that sync or have synced
    /// pages), the page count unless that already says it, and in Recent when it last changed.
    private func status(_ item: TreeItem) -> (text: String, kind: StatusKind?) {
        switch item {
        case .folder(let id):
            let counts = browser.folderCounts(id)
            return (counts.total == 0 ? MainCopy.emptyFolder : MainCopy.folderSummary(syncing: counts.syncing, total: counts.total), nil)
        case .notebook(let id):
            guard let notebook = browser.tree.notebooks[id] else { return ("", nil) }
            let indicator = NotebookList.syncIndicator(notebook)
            let isSelected = browser.isSelected(id)
            let showsIndicator = isSelected || browser.isSaved(id) || notebook.syncedPages > 0
            var parts: [String] = []
            if showsIndicator { parts.append(MainCopy.syncIndicator(indicator)) }
            switch indicator {
            case .partly, .complete: if !showsIndicator { parts.append(SharedCopy.pages(notebook.pageCount)) }
            case .empty, .notSynced: parts.append(SharedCopy.pages(notebook.pageCount))
            }
            if browser.isFlat, let date = RecentList.date(notebook) {
                parts.append(SharedCopy.relative(date, now: browser.now()))
            }
            var kind: StatusKind?
            if isSelected {
                switch indicator {
                case .complete: kind = .synced
                case .partly, .notSynced: kind = .waiting
                case .empty: kind = nil
                }
            }
            return (parts.joined(separator: " \u{00B7} "), kind)
        }
    }

    private func accessibility(_ item: TreeItem) -> (label: String, help: String) {
        switch item {
        case .folder(let id):
            let counts = browser.folderCounts(id)
            let label = MainCopy.folderAccessibilityLabel(name: title(item), syncing: counts.syncing, total: counts.total)
            return (label, browser.checkState(id) == .on ? MainCopy.untickFolder : MainCopy.tickFolder)
        case .notebook(let id):
            let pages = browser.tree.notebooks[id]?.pageCount ?? 0
            return (MainCopy.rowAccessibilityLabel(name: title(item), pages: pages, syncing: browser.isSelected(id)),
                    MainCopy.rowAccessibilityHint)
        }
    }
}

/// "Synced only" with nothing to show.
struct MainNoSynced: View {
    let onShowAll: () -> Void

    var body: some View {
        VStack(spacing: Theme.Space.s) {
            Text(MainCopy.noSyncedTitle)
                .font(.body.weight(.medium))
            Text(MainCopy.noSyncedBody)
                .font(.callout)
                .foregroundStyle(Theme.textSecondary)
            Button(MainCopy.showAllNotebooks, action: onShowAll)
                .buttonStyle(.rmLink)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Space.xl)
        .padding(.horizontal, Theme.Space.l)
    }
}

/// A small on/off chip with a tick box, for list filters. The box shape and the words carry the state.
struct MainFilterToggle: View {
    let title: String
    let help: String
    let isOn: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: isOn ? "checkmark.square.fill" : "square")
                    .font(.system(size: 13))
                    .foregroundStyle(isOn ? Theme.accent : Theme.textSecondary)
                Text(title)
                    .font(.callout)
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
            }
            .padding(.horizontal, 8)
            .frame(height: 24)
            .background(Capsule().fill(isOn ? Theme.accentTint : Theme.surface))
            .overlay(Capsule().strokeBorder(Theme.border))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .fixedSize()
        .help(help)
        .accessibilityLabel(title)
        .accessibilityValue(isOn ? MainCopy.syncing : MainCopy.notSyncing)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

struct MainSearchField: View {
    @Binding var text: String
    var focused: FocusState<Bool>.Binding

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 12))
                .foregroundStyle(Theme.textSecondary)
                .accessibilityHidden(true)
            TextField(MainCopy.searchPlaceholder, text: $text)
                .textFieldStyle(.plain)
                .font(.body)
                .focused(focused)
                // Esc clears the search; the footer's Cancel gives up Esc while this field has focus.
                .onExitCommand { text = "" }
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 12))
                }
                .buttonStyle(MainIconButtonStyle())
                .help(MainCopy.clearSearch)
                .accessibilityLabel(MainCopy.clearSearch)
            }
        }
        .padding(.horizontal, 8)
        .frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Theme.surface))
        .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Theme.border))
    }
}

/// Centred message for the loading and "no notebooks" states.
struct MainEmptyState: View {
    let systemImage: String?
    let title: String
    var message: String?

    var body: some View {
        VStack(spacing: Theme.Space.m) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 28, weight: .light))
                    .foregroundStyle(Theme.textSecondary)
                    .accessibilityHidden(true)
            } else {
                ProgressView().controlSize(.small)
            }
            Text(title).font(.headline)
            if let message {
                Text(message)
                    .font(.body)
                    .foregroundStyle(Theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: 380)
            }
        }
        .padding(Theme.Space.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}

struct MainNoMatches: View {
    let query: String
    let onClear: () -> Void

    var body: some View {
        VStack(spacing: Theme.Space.s) {
            Text(MainCopy.noMatches(query.trimmingCharacters(in: .whitespaces)))
                .font(.body.weight(.medium))
                .multilineTextAlignment(.center)
            Text(MainCopy.noMatchesBody)
                .font(.callout)
                .foregroundStyle(Theme.textSecondary)
            Button(MainCopy.clearSearch, action: onClear)
                .buttonStyle(.rmLink)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Space.xl)
        .padding(.horizontal, Theme.Space.l)
    }
}
