import RMirrorKit
import SwiftUI

/// The small status bar at the bottom of the main window: how many notebooks sync on the left, the
/// month's pages on the right. Above it, for a few seconds after a change starts a sync, what that change
/// means ("2 notebooks added · 31 pages to upload"); a problem stays there until it is resolved.
struct StatusFooter: View {
    let notebooksSyncing: Int
    /// Pages left this month; nil when the allowance is unlimited or unknown.
    let pagesLeft: Int?
    /// The month's pages; nil when unknown (nothing shows on the right), negative when unlimited.
    let limit: Int?
    /// "1 January", when known.
    let resetDay: String?
    /// What the last change means, shown for a few seconds (the caller clears it).
    let changeMessage: String?
    /// Something went wrong (a change that could not be saved, a sync that could not finish).
    var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let problem {
                message(problem, systemImage: "exclamationmark.triangle", colour: Theme.warning)
            } else if let changeMessage {
                message(changeMessage, systemImage: nil, colour: Theme.text)
            }
            HStack(spacing: Theme.Space.m) {
                Text(MainCopy.notebooksSyncing(notebooksSyncing))
                    .monospacedDigit()
                Spacer(minLength: Theme.Space.m)
                if let limit {
                    let left = limit < 0 ? nil : pagesLeft
                    // In a narrow window the reset day goes first.
                    ViewThatFits(in: .horizontal) {
                        Text(MainCopy.footerAllowance(left: left, limit: limit, resetDay: resetDay))
                        Text(MainCopy.footerAllowance(left: left, limit: limit, resetDay: nil))
                    }
                    .monospacedDigit()
                    if limit > 0, let pagesLeft {
                        let used = max(0, min(limit, limit - pagesLeft))
                        ProgressView(value: Double(used), total: Double(limit))
                            .progressViewStyle(.linear)
                            .frame(width: 72)
                            .accessibilityLabel(MainCopy.allowanceBarLabel)
                            .accessibilityValue(MainCopy.allowanceUsedAccessibility(used: used, limit: limit))
                    }
                }
            }
            .font(.callout)
            .foregroundStyle(Theme.textSecondary)
            .lineLimit(1)
            .padding(.horizontal, Theme.Space.m)
            .padding(.vertical, 5)
        }
        .background(Theme.background)
        .overlay(alignment: .top) { Divider() }
    }

    private func message(_ text: String, systemImage: String?, colour: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            if let systemImage { Image(systemName: systemImage).accessibilityHidden(true) }
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
        .font(.callout)
        .foregroundStyle(colour)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Theme.Space.m)
        .padding(.top, 6)
        .accessibilityElement(children: .combine)
    }
}
