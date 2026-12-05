import AppKit
import XCTest
@testable import RMirrorApp
@testable import RMirrorKit

/// The main window's toolbar, subtitle and the menu items that depend on them, in an offscreen window.
@MainActor
final class MainToolbarTests: XCTestCase {
    private var window: NSWindow!

    override func setUp() async throws {
        _ = NSApplication.shared
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 560),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
    }

    override func tearDown() async throws {
        window.close()
        window = nil
    }

    private func runLoop() {
        for _ in 0..<5 { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
    }

    private func make(remarkableRunning: Bool = true, committer: SelectionCommitter? = nil)
        -> (AppStore, MainCommands, MainToolbar) {
        let store = AppStore.preview(state: Fixtures.readyState, remarkableAppRunning: remarkableRunning)
        let commands = MainCommands(store: store, open: { _ in }, committer: committer)
        let toolbar = MainToolbar(store: store, commands: commands, autosaves: false, now: { Fixtures.now })
        return (store, commands, toolbar)
    }

    private var identifiers: [NSToolbarItem.Identifier] { window.toolbar?.items.map(\.itemIdentifier) ?? [] }

    func testInstallsTheNativeToolbarAndSubtitle() {
        let (store, _, toolbar) = make()
        toolbar.install(in: window)
        runLoop()

        let bar = try? XCTUnwrap(window.toolbar)
        XCTAssertEqual(bar?.allowsUserCustomization, true)
        XCTAssertEqual(bar?.displayMode, .iconOnly)
        XCTAssertEqual(window.toolbarStyle, .unified)
        XCTAssertEqual(window.titleVisibility, .visible)
        XCTAssertEqual(identifiers, [MainToolbar.ID.viewSwitch, .flexibleSpace, MainToolbar.ID.syncNow,
                                     MainToolbar.ID.openOnWeb, MainToolbar.ID.search])
        XCTAssertTrue(window.toolbar?.items.last is NSSearchToolbarItem)
        XCTAssertEqual(window.subtitle, StatusLine.subtitle(state: store.state, remarkableRunning: true,
                                                            committerPhase: .idle, now: Fixtures.now))
        for item in window.toolbar?.items ?? [] where item.itemIdentifier != .flexibleSpace {
            XCTAssertFalse(item.label.isEmpty, "\(item.itemIdentifier.rawValue) has a label")
            XCTAssertNotNil(item.toolTip, "\(item.itemIdentifier.rawValue) has a tooltip")
        }
    }

    func testOpenRemarkableShowsOnlyWhileTheAppIsNotRunning() {
        let (_, _, toolbar) = make(remarkableRunning: false)
        toolbar.install(in: window)
        runLoop()
        XCTAssertEqual(identifiers, [MainToolbar.ID.viewSwitch, .flexibleSpace, MainToolbar.ID.syncNow,
                                     MainToolbar.ID.openOnWeb, MainToolbar.ID.openRemarkable, MainToolbar.ID.search])
        XCTAssertEqual(window.subtitle, MainCopy.waitingForRemarkableSubtitle)
    }

    func testSubtitleSaysAQueuedChangeFollows() async {
        let committer = SelectionCommitter(debounce: .zero, queuedRetryInterval: .seconds(3600),
                                           sleep: { if $0 > .zero { try await Task.sleep(for: $0) } }) { _ in .busy }
        let (_, _, toolbar) = make(committer: committer)
        toolbar.install(in: window)
        committer.change(to: ["nb-ideas"], saved: [])
        for _ in 0..<200 where committer.phase != .queued { await Task.yield() }
        XCTAssertEqual(committer.phase, .queued)
        // The subtitle follows on the next turn of the main queue.
        for _ in 0..<50 where window.subtitle != MainCopy.queuedChange { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(window.subtitle, MainCopy.queuedChange)
    }

    func testToolbarMenuItemsAreEnabledOnlyWithTheToolbar() {
        let (_, _, toolbar) = make()
        let show = NSMenuItem(title: "", action: #selector(NSWindow.toggleToolbarShown(_:)), keyEquivalent: "")
        let customize = NSMenuItem(title: "", action: #selector(NSWindow.runToolbarCustomizationPalette(_:)), keyEquivalent: "")
        XCTAssertFalse(window.validateMenuItem(show))

        toolbar.install(in: window)
        XCTAssertTrue(window.validateMenuItem(show))
        XCTAssertTrue(window.validateMenuItem(customize))

        toolbar.remove(from: window)
        XCTAssertNil(window.toolbar)
        XCTAssertEqual(window.subtitle, "")
        XCTAssertFalse(window.validateMenuItem(show))
    }

    func testFindGoesToTheToolbarSearchAndSearchFollowsTheList() {
        let (_, commands, toolbar) = make()
        toolbar.install(in: window)
        let browser = MainBrowserModel(defaults: nil)
        commands.browser = browser

        let find = NSMenuItem(title: "", action: #selector(MainCommands.focusSearch(_:)), keyEquivalent: "f")
        XCTAssertNotNil(browser.focusSearch)
        XCTAssertTrue(commands.validateMenuItem(find))

        let search = window.toolbar?.items.compactMap { $0 as? NSSearchToolbarItem }.first
        search?.searchField.stringValue = "garden"
        search?.searchField.sendAction(search?.searchField.action, to: search?.searchField.target)
        XCTAssertEqual(browser.query, "garden")
        browser.query = ""
        XCTAssertEqual(search?.searchField.stringValue, "")

        let group = window.toolbar?.items.compactMap { $0 as? NSToolbarItemGroup }.first
        group?.selectedIndex = 1
        commands.chooseView(group)
        XCTAssertEqual(browser.view, .recent)
        browser.setView(.folders)
        XCTAssertEqual(group?.selectedIndex, 0)

        toolbar.remove(from: window)
        XCTAssertNil(browser.focusSearch)
        XCTAssertFalse(commands.validateMenuItem(find))
    }

    func testOpenRemarkableCommandFollowsTheApp() {
        let (_, running, _) = make(remarkableRunning: true)
        XCTAssertFalse(running.isEnabled(#selector(MainCommands.openRemarkable(_:))))
        let (_, stopped, _) = make(remarkableRunning: false)
        XCTAssertTrue(stopped.isEnabled(#selector(MainCommands.openRemarkable(_:))))
    }
}
