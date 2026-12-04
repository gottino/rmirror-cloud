import RMirrorKit
import SwiftUI

/// The one notice the main window shows, as a strip under the toolbar (`NoticeQueue`). When more than one
/// applies, the others wait behind it: "1 of 2" with arrows to look at them.
struct NoticeStrip: View {
    let kind: MainNoticeKind
    /// 0-based position of `kind` among the notices that apply.
    let index: Int
    let count: Int
    /// The notice's action button ("Sign In…", "Try Again", "Open reMarkable", "Sync Them"); nil hides it.
    let onAction: (() -> Void)?
    let onDismiss: () -> Void
    let onPrevious: () -> Void
    let onNext: () -> Void
    /// For "allowance used": the day the pages reset ("1 January") and whether uploads are paused.
    var resetDay: String?
    var uploadsPaused = false

    var body: some View {
        let content = Self.content(kind, resetDay: resetDay, uploadsPaused: uploadsPaused)
        HStack(alignment: .center, spacing: Theme.Space.m) {
            Image(systemName: content.systemImage)
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(content.attention ? Theme.warning : Theme.textSecondary)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(content.title).font(.body.weight(.medium))
                ForEach(Array(content.lines.enumerated()), id: \.offset) { _, line in
                    Text(line).font(.callout).foregroundStyle(Theme.textSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            if count > 1 { pager }
            if let onAction, let action = content.action {
                Button(action, action: onAction)
                    .buttonStyle(.bordered)
            }
            Button(action: onDismiss) {
                Image(systemName: "xmark")
            }
            .buttonStyle(.borderless)
            .help(MainCopy.dismiss)
            .accessibilityLabel(MainCopy.dismiss)
        }
        .padding(.horizontal, Theme.Space.m)
        .padding(.vertical, Theme.Space.s)
        .background(Theme.surface)
    }

    /// "‹ 1 of 2 ›"
    private var pager: some View {
        HStack(spacing: 2) {
            Button(action: onPrevious) { Image(systemName: "chevron.left") }
                .buttonStyle(.borderless)
                .disabled(index <= 0)
                .help(MainCopy.previousNotice)
                .accessibilityLabel(MainCopy.previousNotice)
            Text(MainCopy.noticePosition(index + 1, of: count))
                .font(.callout)
                .foregroundStyle(Theme.textSecondary)
                .monospacedDigit()
                .fixedSize()
            Button(action: onNext) { Image(systemName: "chevron.right") }
                .buttonStyle(.borderless)
                .disabled(index >= count - 1)
                .help(MainCopy.nextNotice)
                .accessibilityLabel(MainCopy.nextNotice)
        }
    }

    struct Content: Equatable {
        let systemImage: String
        let title: String
        let lines: [String]
        /// The action button's title; nil when the notice has none.
        let action: String?
        /// Something stops pages from syncing (shown with the warning colour, always with words).
        let attention: Bool
    }

    static func content(_ kind: MainNoticeKind, resetDay: String? = nil, uploadsPaused: Bool = false) -> Content {
        switch kind {
        case .signInProblem:
            return Content(systemImage: "person.crop.circle.badge.exclamationmark", title: MainCopy.signInProblemTitle,
                           lines: [MainCopy.signInProblemBody], action: MainCopy.signIn, attention: true)
        case .serverUnreachable:
            return Content(systemImage: "icloud.slash", title: MainCopy.serverUnreachableTitle,
                           lines: [MainCopy.serverUnreachableBody], action: MainCopy.tryAgain, attention: true)
        case .allowanceUsed:
            return Content(systemImage: "pause.circle", title: MainCopy.allowanceExhaustedTitle,
                           lines: MainCopy.allowanceExhaustedLines(uploadsPaused: uploadsPaused, resetDay: resetDay),
                           action: nil, attention: true)
        case .uploadsPaused:
            return Content(systemImage: "pause.circle", title: MainCopy.pausedTitle, lines: [MainCopy.pausedBody],
                           action: MainCopy.tryAgain, attention: false)
        case .remarkableNotRunning:
            return Content(systemImage: "exclamationmark.circle", title: MainCopy.remarkableNotRunningTitle,
                           lines: [MainCopy.remarkableNotRunningBody], action: MainCopy.openRemarkable, attention: true)
        case .alreadyOnline(let count):
            return Content(systemImage: "icloud", title: MainCopy.selectionNoticeTitle(count: count),
                           lines: [MainCopy.selectionNoticeBody(count: count)], action: MainCopy.syncThem(count: count),
                           attention: false)
        }
    }
}
