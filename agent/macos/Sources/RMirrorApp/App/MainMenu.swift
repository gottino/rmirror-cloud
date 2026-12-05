import AppKit
import RMirrorKit

/// The app's main menu. rMirror has no nib and no SwiftUI `App`, so without this Cmd-Q, Cmd-W,
/// Cmd-comma and the text editing commands (copy, paste, select all, undo) would do nothing while a
/// window is open. The menu bar shows it only while rMirror is a regular app (a window is open);
/// its shortcuts work whenever rMirror is the active app. Every command the main window offers is here.
@MainActor
enum MainMenu {
    /// Keeps the target of the app-level items alive for the life of the menu.
    private static var target: MenuTarget?

    static func install(commands: MainCommands, openSettings: @escaping () -> Void,
                        checkForUpdates: @escaping () -> Void) {
        let target = MenuTarget(openSettings: openSettings, checkForUpdates: checkForUpdates)
        Self.target = target
        let copy = AppCopy.MainMenu.self

        let mainMenu = NSMenu()

        // rMirror (its title is replaced by the app's name by macOS).
        let appMenu = NSMenu(title: AppCopy.appName)
        appMenu.addItem(withTitle: copy.about,
                        action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        let updates = appMenu.addItem(withTitle: AppCopy.checkForUpdates,
                                      action: #selector(MenuTarget.checkForUpdates(_:)), keyEquivalent: "")
        updates.target = target
        appMenu.addItem(.separator())
        let settings = appMenu.addItem(withTitle: copy.settings, action: #selector(MenuTarget.openSettings(_:)),
                                       keyEquivalent: ",")
        settings.target = target
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: copy.hide, action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: copy.hideOthers,
                                         action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: copy.showAll, action: #selector(NSApplication.unhideAllApplications(_:)),
                        keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: copy.quit, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        mainMenu.addItem(submenuItem(appMenu))

        // File.
        let fileMenu = NSMenu(title: copy.file)
        add(to: fileMenu, MainCopy.syncNow, #selector(MainCommands.syncNow(_:)), "r", commands)
        add(to: fileMenu, MainCopy.openOnWeb, #selector(MainCommands.openOnWeb(_:)), "", commands)
        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: copy.close, action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        mainMenu.addItem(submenuItem(fileMenu))

        // Edit: standard responder-chain selectors, so text fields get them for free. Undo and Redo reach
        // the window's UndoManager (tick changes) when no text field is editing.
        let editMenu = NSMenu(title: copy.edit)
        editMenu.addItem(withTitle: copy.undo, action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: copy.redo, action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: copy.cut, action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: copy.copy, action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: copy.paste, action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: copy.selectAll, action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenu.addItem(.separator())
        add(to: editMenu, copy.find, #selector(MainCommands.focusSearch(_:)), "f", commands)
        mainMenu.addItem(submenuItem(editMenu))

        // View.
        let viewMenu = NSMenu(title: copy.view)
        add(to: viewMenu, MainCopy.viewFolders, #selector(MainCommands.showFolders(_:)), "1", commands)
        add(to: viewMenu, MainCopy.viewRecent, #selector(MainCommands.showRecent(_:)), "2", commands)
        viewMenu.addItem(.separator())
        add(to: viewMenu, MainCopy.showSyncedOnly, #selector(MainCommands.toggleSyncedOnly(_:)), "", commands)
        viewMenu.addItem(.separator())
        add(to: viewMenu, MainCopy.expandAll, #selector(MainCommands.expandAll(_:)), "", commands)
        add(to: viewMenu, MainCopy.collapseAll, #selector(MainCommands.collapseAll(_:)), "", commands)
        viewMenu.addItem(.separator())
        // AppKit enables these while the window has a toolbar (Task 7) and swaps Show/Hide itself.
        let toolbar = viewMenu.addItem(withTitle: copy.hideToolbar, action: #selector(NSWindow.toggleToolbarShown(_:)),
                                       keyEquivalent: "t")
        toolbar.keyEquivalentModifierMask = [.command, .option]
        viewMenu.addItem(withTitle: copy.customizeToolbar,
                         action: #selector(NSWindow.runToolbarCustomizationPalette(_:)), keyEquivalent: "")
        mainMenu.addItem(submenuItem(viewMenu))

        // Window: the system adds the list of open windows.
        let windowMenu = NSMenu(title: copy.window)
        windowMenu.addItem(withTitle: copy.minimize, action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: copy.zoom, action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: copy.bringAllToFront, action: #selector(NSApplication.arrangeInFront(_:)),
                           keyEquivalent: "")
        mainMenu.addItem(submenuItem(windowMenu))

        // Help: the system adds its search field.
        let helpMenu = NSMenu(title: copy.helpMenu)
        add(to: helpMenu, copy.help, #selector(MainCommands.openHelp(_:)), "?", commands)
        mainMenu.addItem(submenuItem(helpMenu))

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
        NSApp.helpMenu = helpMenu
    }

    private static func add(to menu: NSMenu, _ title: String, _ action: Selector, _ key: String,
                            _ commands: MainCommands) {
        let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
        item.target = commands
    }

    private static func submenuItem(_ menu: NSMenu) -> NSMenuItem {
        let item = NSMenuItem(title: menu.title, action: nil, keyEquivalent: "")
        item.submenu = menu
        return item
    }
}

@MainActor
private final class MenuTarget: NSObject {
    private let openSettingsAction: () -> Void
    private let checkForUpdatesAction: () -> Void
    init(openSettings: @escaping () -> Void, checkForUpdates: @escaping () -> Void) {
        openSettingsAction = openSettings
        checkForUpdatesAction = checkForUpdates
    }
    @objc func openSettings(_ sender: Any?) { openSettingsAction() }
    @objc func checkForUpdates(_ sender: Any?) { checkForUpdatesAction() }
}
