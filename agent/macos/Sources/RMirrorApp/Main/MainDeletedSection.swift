import RMirrorKit
import SwiftUI

/// Notebooks the user deleted on the website, as a section at the end of the list. Each one needs a
/// decision: upload it again, or leave it out.
struct MainDeletedSection: View {
    let notebooks: [DeletedNotebook]
    /// Page counts of notebooks the core still lists, by identifier. A notebook removed on the web is
    /// usually not among them; then "Sync again" says it uploads the whole notebook.
    let pageCounts: [String: Int]
    let resolving: Set<String>
    let onResolve: (String, DeletedNotebookAction) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Space.s) {
            HStack(spacing: Theme.Space.s) {
                Image(systemName: "trash")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.textSecondary)
                    .accessibilityHidden(true)
                Text(MainCopy.deletedTitle).font(.body.weight(.medium))
                    .accessibilityAddTraits(.isHeader)
            }
            Text(MainCopy.deletedBody)
                .font(.callout)
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            ForEach(notebooks) { notebook in
                HStack(spacing: Theme.Space.m) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(notebook.name).font(.body).lineLimit(1)
                        if let deletedAt = notebook.deletedAt {
                            Text(MainCopy.deletedWhen(SharedCopy.relative(deletedAt)))
                                .font(.callout)
                                .foregroundStyle(Theme.textSecondary)
                        }
                        Text(MainCopy.syncAgainUploads(pages: pageCounts[notebook.uuid]))
                            .font(.callout)
                            .foregroundStyle(Theme.textSecondary)
                            .monospacedDigit()
                    }
                    .accessibilityElement(children: .combine)
                    Spacer(minLength: Theme.Space.m)
                    Button(MainCopy.keepRemoved) { onResolve(notebook.uuid, .dismiss) }
                        .buttonStyle(.bordered)
                    Button(MainCopy.syncAgain) { onResolve(notebook.uuid, .resync) }
                        .buttonStyle(.bordered)
                }
                .disabled(resolving.contains(notebook.uuid))
                .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Theme.Space.m)
        .padding(.vertical, Theme.Space.s)
    }
}
