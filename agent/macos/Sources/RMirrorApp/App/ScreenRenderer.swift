import AppKit
import RMirrorKit
import SwiftUI

/// Developer aid: renders every screen from fixture data, in light, dark and Increase Contrast (light and
/// dark), to PNG files.
///
/// Each view is hosted in an `NSHostingView` inside an offscreen borderless window (never shown)
/// and captured with `cacheDisplay`. `ImageRenderer` does not draw AppKit-backed controls
/// (toggles, text fields, progress bars, lists) faithfully, so it is not used here.
///
/// The main window's toolbar and subtitle belong to the window frame, which an offscreen capture does
/// not draw faithfully (no subtitle, no selected segment). The list screens therefore show a stand-in
/// strip (`RenderedTitleBar`) with the same title, subtitle and toolbar items; it is not the real toolbar.
@MainActor
enum ScreenRenderer {
    private struct Screen {
        let name: String
        let size: CGSize
        let make: () -> AnyView
        /// The height comes from the content (settings panes, which size to their form), not from `size`.
        var fitsContent = false
    }

    /// A first-run or problem screen: 520 wide, as tall as its content (`WindowCoordinator.MainWindowSize`).
    private static let pageSize = CGSize(width: WindowCoordinator.MainWindowSize.pageWidth,
                                         height: WindowCoordinator.MainWindowSize.pageMinHeight)
    /// The main window's standard and minimum content sizes (`WindowCoordinator.MainWindowSize`), plus
    /// the stand-in title bar and toolbar.
    private static let listSize = CGSize(width: 760, height: 560 + RenderedTitleBar.height)
    private static let listMinimumSize = CGSize(width: 560, height: 420 + RenderedTitleBar.height)

    private enum Variant: CaseIterable {
        case light, dark, lightContrast, darkContrast
        var dark: Bool { self == .dark || self == .darkContrast }
        var increasedContrast: Bool { self == .lightContrast || self == .darkContrast }
        var suffix: String {
            switch self {
            case .light: return "light"
            case .dark: return "dark"
            case .lightContrast: return "light-contrast"
            case .darkContrast: return "dark-contrast"
            }
        }
    }

    /// True while screens are being rendered: windows then remember nothing and use the fixtures' clock.
    static private(set) var isRendering = false

    static func run(outputDirectory: String) -> Int32 {
        isRendering = true
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)

        let directory = URL(fileURLWithPath: outputDirectory, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            print("Cannot create \(outputDirectory): \(error.localizedDescription)")
            return 1
        }

        var failures = 0
        for (index, screen) in screens().enumerated() {
            for variant in Variant.allCases {
                let file = String(format: "%02d-%@-%@.png", index + 1, screen.name, variant.suffix)
                let url = directory.appendingPathComponent(file)
                Theme.rendersIncreasedContrast = variant.increasedContrast
                defer { Theme.rendersIncreasedContrast = false }
                if let data = render(screen, dark: variant.dark) {
                    do {
                        try data.write(to: url)
                        print("wrote \(url.path)")
                    } catch {
                        print("FAILED \(file): \(error.localizedDescription)")
                        failures += 1
                    }
                } else {
                    print("FAILED \(file): could not render")
                    failures += 1
                }
            }
        }
        return failures == 0 ? 0 : 1
    }

    // MARK: Rendering

    private static func render(_ screen: Screen, dark: Bool) -> Data? {
        var screen = screen
        let appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        if screen.fitsContent {
            let probe = NSHostingView(rootView: screen.make().environment(\.colorScheme, dark ? .dark : .light))
            probe.appearance = appearance
            let window = NSWindow(contentRect: NSRect(origin: .zero, size: screen.size), styleMask: [.borderless],
                                  backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.contentView = probe
            settle(probe, window: window)
            screen = Screen(name: screen.name, size: CGSize(width: screen.size.width, height: ceil(probe.fittingSize.height)),
                            make: screen.make)
            window.close()
        }
        let content = screen.make()
            .environment(\.colorScheme, dark ? .dark : .light)
            .tint(Theme.accent)
            .frame(width: screen.size.width, height: screen.size.height)

        let host = NSHostingView(rootView: content)
        let frame = NSRect(origin: .zero, size: screen.size)
        host.frame = frame
        host.appearance = appearance

        let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = appearance
        window.isReleasedWhenClosed = false
        window.contentView = host

        // Let SwiftUI lay out and any `.task` loads finish before capturing.
        settle(host, window: window)

        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: Int(screen.size.width * 2), pixelsHigh: Int(screen.size.height * 2),
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
        rep.size = screen.size
        var ok = false
        appearance.map { appearance in
            appearance.performAsCurrentDrawingAppearance {
                host.cacheDisplay(in: host.bounds, to: rep)
                ok = true
            }
        }
        window.close()
        guard ok, !isBlank(rep) else { return nil }
        return rep.representation(using: .png, properties: [:])
    }

    private static func settle(_ host: NSHostingView<some View>, window: NSWindow) {
        for _ in 0..<6 {
            host.layoutSubtreeIfNeeded()
            host.displayIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        }
    }

    /// A capture that is a single flat colour means nothing was drawn.
    private static func isBlank(_ rep: NSBitmapImageRep) -> Bool {
        guard let first = rep.colorAt(x: 0, y: 0) else { return true }
        let w = rep.pixelsWide, h = rep.pixelsHigh
        for (x, y) in [(w / 2, h / 2), (w / 3, h / 3), (w * 2 / 3, h * 2 / 3), (w / 2, h / 4), (w / 4, h / 2)] {
            if let c = rep.colorAt(x: x, y: y), c != first { return false }
        }
        // Sparse screens can be mostly flat; scan every 7th row for any difference.
        for y in stride(from: 0, to: h, by: 7) {
            for x in stride(from: 0, to: w, by: 5) {
                if let c = rep.colorAt(x: x, y: y), c != first { return false }
            }
        }
        return true
    }

    // MARK: Screens

    private static func screens() -> [Screen] {
        let library = Fixtures.libraryNotebooks
        /// A screen of the main window before the list (onboarding, problems), chosen by the store's stage.
        func main(_ name: String, core: CoreStatus = .running(CoreConnection(port: 5555, appToken: "preview")),
                  state: AppState?, suggestion: FirstRunSuggestion? = nil, guided: Bool = false,
                  waiting: Bool = false, unreachable: Bool = false) -> Screen {
            Screen(name: name, size: pageSize, make: {
                let api = MockLocalAPI(state: state ?? Fixtures.readyState, notebooks: Fixtures.readyNotebooks)
                let store = AppStore.preview(state: state, core: core, api: api, suggestion: suggestion,
                                             settings: Fixtures.settings, guidedSyncActive: guided,
                                             isWaitingForSignIn: waiting, suggestionUnreachable: unreachable)
                return AnyView(RootView().environmentObject(store))
            }, fitsContent: true)
        }
        /// The main window's list screen on the nested library, with the list set up as given, under a
        /// stand-in title bar showing the subtitle for `phase`.
        func mainList(_ name: String, size: CGSize? = nil, state: AppState = Fixtures.readyState,
                      library: NotebooksResponse = library, remarkableRunning: Bool = true,
                      list: MainListPreview = MainListPreview(), deleted: [DeletedNotebook] = [],
                      phase: SelectionCommitter.Phase = .idle, changeMessage: String? = nil) -> Screen {
            Screen(name: name, size: size ?? listSize) {
                let api = MockLocalAPI(state: state, notebooks: library)
                api.deletedNotebooksResult = .success(deleted)
                let store = AppStore.preview(state: state, api: api, notebooks: library.notebooks,
                                             folders: library.folders, settings: Fixtures.settings,
                                             deletedNotebooks: deleted, remarkableAppRunning: remarkableRunning)
                let subtitle = StatusLine.subtitle(state: state, remarkableRunning: remarkableRunning,
                                                   committerPhase: phase, now: Fixtures.now)
                return AnyView(VStack(spacing: 0) {
                    RenderedTitleBar(subtitle: subtitle, view: list.view, query: list.query,
                                     showsOpenRemarkable: !remarkableRunning)
                    MainView(previewList: list, previewChangeMessage: changeMessage).environmentObject(store)
                }.frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.background).foregroundStyle(Theme.text))
            }
        }
        /// The first-sync screen with notebooks ticked (the suggestion is empty when no pages are left).
        func firstSyncTicked(_ name: String, suggestion: FirstRunSuggestion, ticked: Set<String>) -> Screen {
            Screen(name: name, size: pageSize, make: {
                let entries = Fixtures.threeNotebookSuggestion.notebooks.map {
                    NotebookEntry(uuid: $0.uuid, name: $0.name, pageCount: $0.pageCount)
                }
                let api = MockLocalAPI(state: Fixtures.firstSyncPendingState,
                                       notebooks: NotebooksResponse(folderState: .ok, syncAll: false, notebooks: entries),
                                       suggestion: suggestion)
                var state = Fixtures.firstSyncPendingState
                state.quota = QuotaInfo(used: 200, limit: 200, remaining: 0,
                                        resetAt: Fixtures.now.addingTimeInterval(8 * 86_400), fetchedAt: Fixtures.now)
                let store = AppStore.preview(state: state, api: api, notebooks: entries, suggestion: suggestion,
                                             settings: Fixtures.settings)
                return AnyView(FirstSyncView(previewSelection: ticked).environmentObject(store).frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.background).foregroundStyle(Theme.text))
            }, fitsContent: true)
        }
        /// "Choose Different Notebooks": the full nested list with some notebooks ticked.
        func firstSyncChoose(_ name: String, ticked: Set<String>) -> Screen {
            Screen(name: name, size: pageSize, make: {
                let suggestion = FirstRunSuggestion(
                    notebooks: [], totalPages: 0, quota: SuggestionQuota(limit: 200, remaining: 40), reason: .noneFit)
                let api = MockLocalAPI(state: Fixtures.firstSyncPendingState, notebooks: library, suggestion: suggestion)
                let store = AppStore.preview(state: Fixtures.firstSyncPendingState, api: api, notebooks: library.notebooks,
                                             folders: library.folders, suggestion: suggestion, settings: Fixtures.settings)
                return AnyView(FirstSyncView(previewSelection: ticked).environmentObject(store).frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.background).foregroundStyle(Theme.text))
            }, fitsContent: true)
        }
        /// One Settings pane at its real width, as tall as its form. The window's toolbar is not drawn.
        func settingsPane<Pane: View>(_ name: String, state: AppState = Fixtures.readyState,
                                      @ViewBuilder pane: @escaping () -> Pane) -> Screen {
            Screen(name: name, size: CGSize(width: SettingsLayout.paneWidth, height: 300), make: {
                let store = AppStore.preview(state: state, settings: Fixtures.settings)
                return AnyView(pane().environmentObject(store))
            }, fitsContent: true)
        }
        let caughtUp = Fixtures.catchUpLibraryNotebooks
        let savedPlusTwo = NotebookList.savedSelection(library.notebooks).union(["nb-roadmap", "nb-ideas"])
        let twoAdded = NotebookList.diff(library.notebooks, saved: NotebookList.savedSelection(library.notebooks),
                                         draft: savedPlusTwo)
        var fewPagesLeft = Fixtures.readyState
        fewPagesLeft.quota = QuotaInfo(used: 196, limit: 200, remaining: 4,
                                       resetAt: Fixtures.now.addingTimeInterval(8 * 86_400), fetchedAt: Fixtures.now)
        var syncing = Fixtures.readyState
        syncing.sync = SyncProgress(
            state: .running, outcome: nil,
            counts: SyncCounts(uploaded: 3, failed: 0, leftOutByPageLimit: 0, willRetry: 0,
                               notebooksDone: 0, notebooksTotal: 2, pagesTotal: 12),
            startedAt: Fixtures.now.addingTimeInterval(-20), finishedAt: nil)
        let deepOpen: Set<String> = ["f-work", "f-work-2026", "f-work-2026-clients", "f-work-2026-clients-acme",
                                     "f-work-2025", "f-home", "f-home-finance"]
        let workOpen: Set<String> = ["f-work", "f-work-2026", "f-work-2026-clients", "f-work-2026-clients-acme"]
        var stoppedQuota = Fixtures.quotaExhaustedState
        stoppedQuota.firstSync = FirstSyncInfo(completed: true)
        stoppedQuota.sync = SyncProgress(
            state: .done, outcome: .stoppedQuota,
            counts: SyncCounts(uploaded: 12, failed: 0, leftOutByPageLimit: 0, willRetry: 0,
                               notebooksDone: 1, notebooksTotal: 3, pagesTotal: 23),
            startedAt: Fixtures.now.addingTimeInterval(-300), finishedAt: Fixtures.now.addingTimeInterval(-60))
        var quotaNotPaused = Fixtures.quotaExhaustedState
        quotaNotPaused.queue = QueueInfo(pending: 0, running: true, pausedReason: nil)
        let quotaGone = FirstRunSuggestion(
            notebooks: [], totalPages: 0,
            quota: SuggestionQuota(limit: 200, remaining: 0), reason: .quotaExhausted)

        let sampleReady = FirstPage.ready(
            notebookName: "Meeting Notes", page: PageSummary(id: 1, pageNumber: 12, ocrStatus: "completed", ocrText: SamplePage.text),
            pageCount: 12, pdf: SamplePage.pdf())
        /// The first-sync result with a first page (or none, for the fallback). 880 wide when a page shows.
        func firstPage(_ name: String, _ page: FirstPage, state: AppState = Fixtures.syncDonePartialState) -> Screen {
            var wide = false
            if case .ready = page { wide = true }
            return Screen(name: name, size: CGSize(width: wide ? WindowCoordinator.MainWindowSize.firstPageWidth : pageSize.width,
                                                   height: pageSize.height), make: {
                let api = MockLocalAPI(state: state, notebooks: Fixtures.readyNotebooks)
                let store = AppStore.preview(state: state, api: api,
                                             notebooks: Fixtures.readyNotebooks.notebooks,
                                             settings: Fixtures.settings, guidedSyncActive: true)
                return AnyView(FirstSyncResultView(previewPage: page).environmentObject(store).frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.background).foregroundStyle(Theme.text))
            }, fitsContent: true)
        }

        return [
            main("starting", core: .starting, state: nil),
            main("core-port-in-use", core: .failed(.portInUse), state: nil),
            main("core-crash-loop", core: .failed(.crashLoop(lastExitCode: 1)), state: nil),
            main("core-cannot-launch", core: .failed(.cannotLaunch("missing")), state: nil),
            main("core-ready-timeout", core: .failed(.readyTimeout), state: nil),
            main("sign-in", state: Fixtures.signedOutState),
            main("sign-in-waiting", state: Fixtures.signedOutState, waiting: true),
            main("sign-in-expired", state: Fixtures.signInRequiredState),
            main("remarkable-missing", state: Fixtures.folderMissingState),
            main("permission", state: Fixtures.folderUnreadableState),
            main("first-sync", state: Fixtures.firstSyncPendingState, suggestion: Fixtures.threeNotebookSuggestion),
            main("first-sync-quota", state: Fixtures.firstSyncPendingState, suggestion: quotaGone),
            firstSyncTicked("first-sync-quota-ticked", suggestion: quotaGone,
                            ticked: Set(Fixtures.threeNotebookSuggestion.notebooks.map(\.uuid))),
            firstSyncChoose("first-sync-choose", ticked: ["nb-kickoff", "nb-roadmap"]),
            main("first-sync-progress", state: Fixtures.firstSyncRunningState, guided: true),
            main("first-sync-result", state: Fixtures.syncDonePartialState, guided: true),
            firstPage("first-page-ready", sampleReady, state: Fixtures.readyState),
            firstPage("first-page-ready-partial", sampleReady),
            // Still syncing: only the page and the "syncing in the background" line, no result text.
            firstPage("first-page-ready-running", sampleReady, state: syncing),
            firstPage("first-page-fallback", .fallback),
            mainList("ready"),
            mainList("ready-syncing", state: syncing),
            // A tick made while a sync runs: the subtitle says it follows.
            mainList("ready-queued", state: syncing, phase: .queued),
            // The footer's line for a few seconds after a change started a sync; over the pages left here.
            mainList("ready-change", changeMessage: MainCopy.changeMessage(twoAdded, quota: Fixtures.readyState.quota)),
            mainList("ready-change-over-allowance", state: fewPagesLeft,
                     changeMessage: MainCopy.changeMessage(twoAdded, quota: fewPagesLeft.quota)),
            mainList("ready-quota", state: Fixtures.quotaExhaustedState),
            mainList("ready-quota-not-paused", state: quotaNotPaused),
            mainList("ready-deleted", deleted: Fixtures.deletedNotebooks),
            main("starting-catch-up", state: Fixtures.catchingUpState),
            mainList("ready-selection-notice", state: Fixtures.selectionNoticeState, library: caughtUp),
            // Two notices: the first shows, "1 of 2" with arrows.
            mainList("ready-selection-notice-and-remarkable", state: Fixtures.selectionNoticeState, library: caughtUp,
                     remarkableRunning: false),
            mainList("ready-remarkable-not-running", remarkableRunning: false),
            Screen(name: "folder-sheet", size: CGSize(width: 400, height: 190)) {
                AnyView(FolderSyncSheet(
                    request: FolderSyncRequest(folderID: "f-work", folderName: "Work", pages: 31, remaining: 12),
                    onConfirm: {}, onCancel: {}).frame(maxWidth: .infinity, maxHeight: .infinity).background(Theme.background).foregroundStyle(Theme.text))
            },
            mainList("ready-quota-min-size", size: listMinimumSize, state: Fixtures.quotaExhaustedState),
            mainList("tree-nested-open", list: MainListPreview(open: workOpen, selected: .notebook("nb-kickoff"))),
            mainList("tree-search", list: MainListPreview(query: "2026")),
            mainList("tree-search-empty", list: MainListPreview(query: "zebra")),
            // At the minimum size with one notice: at least five rows show.
            mainList("tree-min-size-notice", size: listMinimumSize, remarkableRunning: false,
                     list: MainListPreview(open: deepOpen, selected: .folder("f-home-finance"))),
            mainList("recent", list: MainListPreview(view: .recent)),
            mainList("recent-synced-only", list: MainListPreview(view: .recent, syncedOnly: true)),
            mainList("recent-synced-only-min-size", size: listMinimumSize,
                     list: MainListPreview(view: .recent, syncedOnly: true, query: "work")),
            main("first-sync-unreachable", state: Fixtures.firstSyncPendingState, unreachable: true),
            main("first-sync-result-stopped-quota", state: stoppedQuota, guided: true),
            settingsPane("settings-general") { GeneralPane() },
            settingsPane("settings-account") { AccountPane() },
            settingsPane("settings-account-signed-out", state: Fixtures.signedOutState) { AccountPane() },
            settingsPane("settings-sync") { SyncPane() },
            settingsPane("settings-developer") { DeveloperPane() },
        ]
    }
}

/// Screenshots only: a stand-in for the main window's title bar and toolbar, which an offscreen capture
/// cannot draw. Same title, subtitle and items as `MainToolbar` (icons only, the default).
private struct RenderedTitleBar: View {
    static let height: CGFloat = 52

    let subtitle: String
    let view: NotebookListView
    let query: String
    let showsOpenRemarkable: Bool

    var body: some View {
        HStack(spacing: Theme.Space.s) {
            HStack(spacing: 7) {
                ForEach(0..<3) { _ in Circle().fill(Theme.border).frame(width: 12, height: 12) }
            }
            .padding(.trailing, Theme.Space.m)
            VStack(alignment: .leading, spacing: 0) {
                Text(AppCopy.mainWindowTitle).font(.headline)
                Text(subtitle).font(.caption).foregroundStyle(Theme.textSecondary).lineLimit(1)
            }
            Spacer(minLength: Theme.Space.m)
            Picker(MainCopy.viewPickerLabel, selection: .constant(view)) {
                Text(MainCopy.viewFolders).tag(NotebookListView.folders)
                Text(MainCopy.viewRecent).tag(NotebookListView.recent)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .fixedSize()
            icon("arrow.triangle.2.circlepath")
            icon("globe")
            if showsOpenRemarkable { icon("arrow.up.forward.app") }
            TextField(MainCopy.searchPlaceholder, text: .constant(query))
                .textFieldStyle(.roundedBorder)
                .frame(width: 150)
        }
        .padding(.horizontal, Theme.Space.m)
        .frame(height: Self.height - 1)
        .background(Theme.background)
        .overlay(alignment: .bottom) { Divider() }
        .frame(height: Self.height, alignment: .top)
    }

    private func icon(_ symbol: String) -> some View {
        Button {} label: { Image(systemName: symbol) }.buttonStyle(.bordered)
    }
}

/// Screenshots only: a one-page sample PDF drawn in code (the package has no resources to bundle it from),
/// a few handwriting-like strokes under an underlined heading, and the text a recogniser would give for it.
private enum SamplePage {
    static let text = """
    # Meeting notes

    - Ask about the launch date
    - Send the draft to Anna
    - Book the room for Thursday
    """

    static func pdf() -> Data {
        let data = NSMutableData()
        var box = CGRect(x: 0, y: 0, width: 420, height: 560)
        guard let consumer = CGDataConsumer(data: data as CFMutableData),
              let context = CGContext(consumer: consumer, mediaBox: &box, nil) else { return Data() }
        context.beginPDFPage(nil)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(box)
        context.setStrokeColor(CGColor(red: 0.12, green: 0.14, blue: 0.3, alpha: 1))
        context.setLineCap(.round)
        context.setLineJoin(.round)

        // The heading, underlined.
        context.setLineWidth(2.2)
        scribble(context, from: CGPoint(x: 40, y: 490), width: 190, amplitude: 9, seed: 1)
        context.setLineWidth(1.6)
        context.move(to: CGPoint(x: 38, y: 474))
        context.addCurve(to: CGPoint(x: 236, y: 476), control1: CGPoint(x: 100, y: 470), control2: CGPoint(x: 170, y: 480))
        context.strokePath()

        // Three bullets, each a dot and a wavy line.
        context.setLineWidth(1.8)
        context.setFillColor(CGColor(red: 0.12, green: 0.14, blue: 0.3, alpha: 1))
        for (index, width) in [230.0, 200.0, 245.0].enumerated() {
            let y = 420 - CGFloat(index) * 44
            context.fillEllipse(in: CGRect(x: 42, y: y + 4, width: 6, height: 6))
            scribble(context, from: CGPoint(x: 62, y: y), width: CGFloat(width), amplitude: 7, seed: index + 3)
        }
        context.endPDFPage()
        context.closePDF()
        return data as Data
    }

    /// A wavering line of loops, like writing seen from far away.
    private static func scribble(_ context: CGContext, from start: CGPoint, width: CGFloat, amplitude: CGFloat, seed: Int) {
        context.move(to: start)
        var x = start.x
        var step = 0
        while x < start.x + width {
            let jitter = CGFloat((seed * 7 + step * 13) % 5) - 2
            let next = x + 13
            context.addCurve(to: CGPoint(x: next, y: start.y + jitter),
                             control1: CGPoint(x: x + 3, y: start.y + amplitude + jitter),
                             control2: CGPoint(x: x + 9, y: start.y - amplitude * 0.6))
            x = next
            step += 1
        }
        context.strokePath()
    }
}
