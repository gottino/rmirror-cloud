import AppKit
import RMirrorKit
import SwiftUI

/// The frame every first-run screen shares, built from system controls: the step marker, the app icon
/// beside a title and message, the screen's content, and a bottom bar of buttons. The window is 520 pt
/// wide (`WindowCoordinator`) and as tall as this content, so nothing here scrolls or stretches.
///
/// `step` is an index into `OnboardingCopy.steps` (nil on screens that are not one of the four steps).
/// Put the primary button last in `actions`, with `.keyboardShortcut(.defaultAction)`; the system
/// `.borderedProminent` style gives it the accent. Quit, Back and Cancel get `.cancelAction`.
struct OnboardingLayout<Content: View, Actions: View>: View {
    let step: Int?
    let title: String
    let message: String?
    let content: Content
    let actions: Actions
    private let hasActions: Bool

    static var iconSize: CGFloat { 64 }

    init(
        step: Int? = nil,
        title: String,
        message: String? = nil,
        @ViewBuilder content: () -> Content,
        @ViewBuilder actions: () -> Actions
    ) {
        self.step = step
        self.title = title
        self.message = message
        self.content = content()
        self.actions = actions()
        self.hasActions = true
    }

    fileprivate init(step: Int?, title: String, message: String?, content: Content, noActions: Actions) {
        self.step = step
        self.title = title
        self.message = message
        self.content = content
        self.actions = noActions
        self.hasActions = false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Space.l) {
            if let step { OnboardingStepMarker(current: step) }
            header
            content
                .frame(maxWidth: .infinity, alignment: .leading)
            if hasActions {
                Divider()
                HStack(spacing: Theme.Space.s) { actions }
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .padding(.horizontal, Theme.Space.xl)
        .padding(.vertical, Theme.Space.l)
        // A fixed width, not "as wide as offered": the window measures a screen at its ideal size, and
        // text only wraps at 520 (and so reaches its true height) when the width is already 520.
        .frame(width: WindowCoordinator.MainWindowSize.pageWidth, alignment: .topLeading)
        .tint(Theme.accent)
    }

    private var header: some View {
        HStack(alignment: .top, spacing: Theme.Space.l) {
            Image(nsImage: NSApp?.applicationIconImage ?? NSImage())
                .resizable()
                .interpolation(.high)
                .frame(width: Self.iconSize, height: Self.iconSize)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Theme.Space.s) {
                Text(title)
                    .font(.title2)
                    .foregroundStyle(Theme.text)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let message {
                    Text(message)
                        .font(.body)
                        .foregroundStyle(Theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
    }
}

extension OnboardingLayout where Actions == EmptyView {
    /// A screen with no buttons (the sync is running; the window can simply be closed).
    init(step: Int? = nil, title: String, message: String? = nil, @ViewBuilder content: () -> Content) {
        self.init(step: step, title: title, message: message, content: content(), noActions: EmptyView())
    }
}

/// "1 Sign In · 2 Folder Access · 3 Notebooks · 4 First Sync": the current step in the accent colour and
/// semibold, the others secondary. VoiceOver reads one line, "Step 2 of 4: Folder Access".
struct OnboardingStepMarker: View {
    /// An index into `OnboardingCopy.steps`.
    let current: Int

    var body: some View {
        HStack(spacing: Theme.Space.s) {
            ForEach(Array(OnboardingCopy.steps.enumerated()), id: \.offset) { index, name in
                if index > 0 {
                    Text("\u{00B7}").foregroundStyle(Theme.textSecondary).accessibilityHidden(true)
                }
                Text("\(index + 1) \(name)")
                    .fontWeight(index == current ? .semibold : .regular)
                    .foregroundStyle(index == current ? Theme.accent : Theme.textSecondary)
            }
        }
        .font(.callout)
        .lineLimit(1)
        .minimumScaleFactor(0.85)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(OnboardingCopy.stepAccessibility(step: current))
    }
}

/// One numbered instruction, with the number set apart so the text lines up.
struct OnboardingStep: View {
    let number: Int
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Theme.Space.m) {
            Text("\(number).")
                .font(.body)
                .monospacedDigit()
                .foregroundStyle(Theme.textSecondary)
                .frame(width: 20, alignment: .trailing)
                .accessibilityHidden(true)
            Text(text)
                .font(.body)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(OnboardingCopy.stepAccessibility(number: number, text: text))
            Spacer(minLength: 0)
        }
    }
}

/// A quiet "still waiting" line: a small spinner and words.
struct OnboardingWaitingLine: View {
    let text: String

    var body: some View {
        HStack(spacing: Theme.Space.s) {
            ProgressView().controlSize(.small)
            Text(text)
                .font(.body)
                .foregroundStyle(Theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The last action's problem, in words, near the button that caused it.
struct OnboardingProblemLine: View {
    let problem: ActionProblem?

    var body: some View {
        if let problem {
            Text(SharedCopy.problem(problem))
                .font(.body)
                .foregroundStyle(Theme.danger)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// A primary button label that shows a small spinner while its action runs.
struct OnboardingBusyLabel: View {
    let title: String
    let busy: Bool

    var body: some View {
        HStack(spacing: Theme.Space.s) {
            if busy {
                ProgressView().controlSize(.small)
            }
            Text(title)
        }
    }
}

/// System actions the onboarding screens need. Nothing here talks to the core.
enum OnboardingSystem {
    /// Opens a web address in the browser, only if `SafeURL` allows it.
    static func openInBrowser(_ url: URL) {
        guard let safe = SafeURL.browserURL(url) else {
            NSLog("rMirror: refused to open a web address that is not https or this Mac")
            return
        }
        NSWorkspace.shared.open(safe)
    }

    static func openInBrowser(_ string: String) {
        guard let url = URL(string: string) else { return }
        openInBrowser(url)
    }

    /// Opens one of the app's own System Settings links. Only for constants such as
    /// `PermissionView.settingsURL`; never for anything the core or the network supplied.
    static func openSystemSettings(_ constant: StaticString) {
        guard let url = URL(string: "\(constant)"), url.scheme == "x-apple.systempreferences" else { return }
        NSWorkspace.shared.open(url)
    }

    /// Reveals the core's log in Finder, or opens the log folder when there is no log yet.
    static func showLog() {
        let log = CoreDiagnostics.agentLogURL
        if FileManager.default.fileExists(atPath: log.path) {
            NSWorkspace.shared.activateFileViewerSelecting([log])
            return
        }
        let folder = CoreDiagnostics.directoryURL
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        NSWorkspace.shared.open(folder)
    }

    /// Opens a message to support, with the app's version in the subject.
    static func contactSupport() {
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        NSWorkspace.shared.open(SupportMail.url(version: version))
    }

    /// True when running from an .app bundle, so the app can be reopened by path.
    static var canRelaunch: Bool { Bundle.main.bundlePath.hasSuffix(".app") }

    /// Quits this copy and opens a fresh one. The new copy waits until this one (and with it
    /// the core) has exited, so the two never compete for the core's port.
    static func relaunch() {
        guard canRelaunch else { return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = [
            "-c",
            "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open -n \"$2\"",
            "sh",
            String(ProcessInfo.processInfo.processIdentifier),
            Bundle.main.bundlePath,
        ]
        do {
            try process.run()
        } catch {
            return
        }
        NSApp.terminate(nil)
    }
}
