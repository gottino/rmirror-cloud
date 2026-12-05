import AppKit
import RMirrorKit
import SwiftUI

/// The first-run notebook list: the main window's outline (system outline view, checkboxes, folders,
/// arrow keys, Space) with first run's own choice. Ticking changes only `selection`; nothing is saved or
/// sent until the Sync button, so `SelectionCommitter` is not involved.
struct OnboardingNotebookList: View {
    let tree: NotebookTree
    @Binding var selection: Set<String>
    /// Only notebooks matching this (and the folders above them) are listed. Blank lists everything.
    var query = ""
    /// The list's height: rows are fixed, so the window's height is known without measuring.
    var height: CGFloat = OnboardingNotebookList.chooseHeight

    @State private var open: Set<String>?
    @State private var row: TreeItem?

    static let chooseHeight: CGFloat = 240
    /// Room for `count` rows (the suggestion), at most `chooseHeight`.
    static func height(forRows count: Int) -> CGFloat {
        min(chooseHeight, CGFloat(max(count, 1)) * NotebookOutlineView.rowHeight + 12)
    }

    private var isSearching: Bool { !NotebookList.searchTerms(query).isEmpty }
    private var shown: Set<String>? { isSearching ? Set(tree.searchResults(query)) : nil }
    private var visible: Set<String> { shown ?? Set(tree.notebookOrder) }

    private var expanded: Binding<Set<String>> {
        Binding(
            get: { isSearching ? tree.searchExpanded(query) : (open ?? tree.defaultOpen(selected: selection)) },
            set: { if !isSearching { open = tree.pruned(open: $0) } }
        )
    }

    var body: some View {
        let outline = tree.outline(only: shown)
        Group {
            if outline.isEmpty {
                Text(OnboardingCopy.noMatches(query.trimmingCharacters(in: .whitespacesAndNewlines)))
                    .font(.body)
                    .foregroundStyle(Theme.textSecondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
            } else {
                NotebookOutlineView(
                    tree: outline,
                    title: title,
                    detail: { _ in nil },
                    checkState: checkState,
                    status: status,
                    accessibility: accessibility,
                    onToggle: { selection = OnboardingSelection.toggled($0, selection: selection, tree: tree, visible: visible) },
                    expanded: expanded,
                    selection: $row
                )
            }
        }
        .frame(height: height)
        .onAppear { if open == nil { open = tree.defaultOpen(selected: selection) } }
        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Theme.border))
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    // MARK: Rows

    private func title(_ item: TreeItem) -> String {
        switch item {
        case .folder(let id): return tree.folders[id]?.name ?? ""
        case .notebook(let id): return tree.notebooks[id]?.name ?? ""
        }
    }

    private func checkState(_ item: TreeItem) -> NSControl.StateValue {
        switch item {
        case .notebook(let id):
            return selection.contains(id) ? .on : .off
        case .folder(let id):
            switch tree.checkState(for: id, selected: selection, visible: visible) {
            case .off: return .off
            case .mixed: return .mixed
            case .on: return .on
            }
        }
    }

    /// Folders say how many notebooks they hold, notebooks how many pages.
    private func status(_ item: TreeItem) -> (text: String, kind: StatusKind?) {
        switch item {
        case .folder(let id):
            return (SharedCopy.notebooks(tree.folders[id]?.totalNotebooks ?? 0), nil)
        case .notebook(let id):
            return (SharedCopy.pages(tree.notebooks[id]?.pageCount ?? 0), nil)
        }
    }

    private func accessibility(_ item: TreeItem) -> (label: String, help: String) {
        switch item {
        case .folder(let id):
            let label = OnboardingCopy.folderRow(name: title(item), notebooks: tree.folders[id]?.totalNotebooks ?? 0)
            let allOn = checkState(item) == .on
            return (label, allOn ? MainCopy.untickFolder : MainCopy.tickFolder)
        case .notebook(let id):
            let notebook = tree.notebooks[id]
            return (OnboardingCopy.notebookRow(name: title(item), folder: tree.pathText(of: id), pages: notebook?.pageCount ?? 0),
                    MainCopy.rowAccessibilityHint)
        }
    }
}
