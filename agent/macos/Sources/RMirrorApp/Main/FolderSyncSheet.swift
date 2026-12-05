import RMirrorKit
import SwiftUI

/// A folder tick that would upload more pages than are left this month, waiting for the user's answer.
struct FolderSyncRequest: Identifiable, Equatable {
    let folderID: String
    let folderName: String
    /// Pages the folder's newly ticked notebooks would upload.
    let pages: Int
    /// Pages left this month.
    let remaining: Int
    /// Undo or Redo of a folder tick: the selection it goes back to, and the action's name. Nil for a
    /// click on the folder's checkbox.
    var selection: Set<String>? = nil
    var actionName: String? = nil

    var id: String { folderID }
}

/// Asks before a folder tick that uploads more pages than are left this month: the only place a large
/// upload can start with one click. "Sync Folder" ticks it anyway; "Cancel" leaves the ticks as they were.
struct FolderSyncSheet: View {
    let request: FolderSyncRequest
    let onConfirm: () -> Void
    let onCancel: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Space.m) {
            Text(MainCopy.folderSheetTitle(name: request.folderName, pages: request.pages, remaining: request.remaining))
                .font(.headline)
                .fixedSize(horizontal: false, vertical: true)
            Text(MainCopy.overAllowance(remaining: request.remaining))
                .font(.callout)
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Theme.Space.s) {
                Spacer()
                Button(MainCopy.cancel, role: .cancel, action: onCancel)
                    .keyboardShortcut(.cancelAction)
                Button(MainCopy.syncFolder, action: onConfirm)
                    .keyboardShortcut(.defaultAction)
            }
            .padding(.top, Theme.Space.s)
        }
        .padding(Theme.Space.l)
        .frame(width: 400)
    }
}
