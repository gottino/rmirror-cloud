import AppKit
import RMirrorKit
import SwiftUI

/// The core of the window: the notebook rows, and the notebooks removed on the web at the end. The view
/// switch and the search live in the window's toolbar (`MainToolbar`); the list commands in the View menu.
struct MainNotebookSection: View {
    @ObservedObject var browser: MainBrowserModel
    let loaded: Bool
    let deleted: [DeletedNotebook]
    let resolvingDeleted: Set<String>
    let onResolveDeleted: (String, DeletedNotebookAction) -> Void

    var body: some View {
        if !loaded && !browser.hasNotebooks {
            MainEmptyState(systemImage: nil, title: MainCopy.loading)
        } else if !browser.hasNotebooks && deleted.isEmpty {
            MainEmptyState(systemImage: "book.closed", title: MainCopy.emptyTitle, message: MainCopy.emptyBody)
        } else {
            VStack(spacing: 0) {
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
                if !deleted.isEmpty && !browser.isSearching {
                    Divider()
                    MainDeletedSection(notebooks: deleted, pageCounts: browser.pageCounts,
                                       resolving: resolvingDeleted, onResolve: onResolveDeleted)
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
            tallRows: browser.isFlat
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
                .buttonStyle(.plain)
                .foregroundStyle(Theme.accent)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Space.xl)
        .padding(.horizontal, Theme.Space.l)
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
                .buttonStyle(.plain)
                .foregroundStyle(Theme.accent)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Theme.Space.xl)
        .padding(.horizontal, Theme.Space.l)
    }
}
