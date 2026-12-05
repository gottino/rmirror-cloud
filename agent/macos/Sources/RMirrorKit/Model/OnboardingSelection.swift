import Foundation

/// How a click on a row's checkbox changes the first-run choice. Nothing is saved or sent until
/// the Sync button: this only edits the set of chosen notebooks.
public enum OnboardingSelection {
    /// A notebook flips. A folder turns every notebook below it that is shown on when any of them is
    /// off, and all of them off when every one is on (the same rule as the main window's folders).
    /// `visible` holds the notebooks the list shows now (a search hides the rest, which stay as they are).
    public static func toggled(_ item: TreeItem, selection: Set<String>, tree: NotebookTree,
                               visible: Set<String>) -> Set<String> {
        var next = selection
        switch item {
        case .notebook(let id):
            if next.contains(id) { next.remove(id) } else { next.insert(id) }
        case .folder(let id):
            let shown = tree.notebookIDs(under: id).filter(visible.contains)
            if shown.isEmpty { return next }
            if shown.allSatisfy(next.contains) { next.subtract(shown) } else { next.formUnion(shown) }
        }
        return next
    }
}
