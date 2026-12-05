import Foundation

/// Words for the app's frame: window titles, the menu bar item, the main menu and the update alerts.
/// Menu titles follow the macOS conventions (title case, ellipsis for commands that open a window).
public enum AppCopy {
    public static let appName = "rMirror"
    public static let mainWindowTitle = "rMirror"
    public static let settingsWindowTitle = "rMirror Settings"

    /// Standard titles shared by the menu bar item and the main menu. "Minimize" and "Zoom" are the
    /// system's own titles for those window commands.
    public static let minimize = "Minimize"
    public static let zoom = "Zoom"
    public static let checkForUpdates = "Check for Updates…"
    public static let settingsMenu = "Settings…"
    public static let help = "rMirror Help"

    /// The menu bar item.
    public enum StatusMenu {
        public static let open = "Open rMirror"
        public static let syncNow = MainCopy.syncNow
        public static let openOnWeb = MainCopy.openOnWeb
        public static let resumeSyncing = "Resume Syncing"
        public static let help = "Help"
        public static let settings = AppCopy.settingsMenu
        public static let checkForUpdates = AppCopy.checkForUpdates
        /// Shown after a background check found an update; opens the update window.
        public static let updateAvailable = "Update Available…"
        public static let quit = "Quit rMirror"
        public static let openRemarkable = "Open reMarkable"
        public static func tooltip(_ status: String) -> String { "rMirror: \(status)" }
    }

    /// The main menu (shown while a window is open; its shortcuts work whenever rMirror is active).
    public enum MainMenu {
        public static let about = "About rMirror"
        public static let settings = AppCopy.settingsMenu
        public static let hide = "Hide rMirror"
        public static let hideOthers = "Hide Others"
        public static let showAll = "Show All"
        public static let quit = "Quit rMirror"
        public static let file = "File"
        public static let edit = "Edit"
        public static let find = "Find"
        public static let view = "View"
        public static let showToolbar = "Show Toolbar"
        public static let hideToolbar = "Hide Toolbar"
        public static let customizeToolbar = "Customize Toolbar…"
        public static let undo = "Undo"
        public static let redo = "Redo"
        public static let cut = "Cut"
        public static let copy = "Copy"
        public static let paste = "Paste"
        public static let selectAll = "Select All"
        public static let window = "Window"
        public static let helpMenu = "Help"
        public static let minimize = AppCopy.minimize
        public static let zoom = AppCopy.zoom
        public static let help = AppCopy.help
        public static let close = "Close"
        public static let bringAllToFront = "Bring All to Front"
    }

    /// The three notifications. Titles are short; titles and bodies are sentence case (notification text,
    /// like the window's notice for the same problem).
    public enum Notification {
        public static let signInExpiredTitle = "Sign in again to keep syncing"
        public static let signInExpiredBody = "Your sign-in has expired. New pages wait on this Mac until you sign in."
        public static let noRemarkableTitle = "No new pages for 3 days"
        public static let noRemarkableBody = "The reMarkable app has not been running. Open it so new pages can reach this Mac."
        public static let pagesUsedUpTitle = "This month's pages are used up"
        public static let pagesUsedUpBody = "New pages wait on this Mac until next month."

        public static func title(_ kind: ProblemNotification) -> String {
            switch kind {
            case .signInExpired: return signInExpiredTitle
            case .noRemarkableForDays: return noRemarkableTitle
            case .pagesUsedUp: return pagesUsedUpTitle
            }
        }

        public static func body(_ kind: ProblemNotification) -> String {
            switch kind {
            case .signInExpired: return signInExpiredBody
            case .noRemarkableForDays: return noRemarkableBody
            case .pagesUsedUp: return pagesUsedUpBody
            }
        }

        public static var titles: [String] { ProblemNotification.allCases.map(title) }
        public static var bodies: [String] { ProblemNotification.allCases.map(body) }
    }

    /// The update alerts used when automatic updates are not set up in this build.
    public enum Update {
        public static func availableTitle(_ version: String) -> String { "rMirror \(version) is available" }
        public static func availableBody(current: String) -> String {
            "You have \(current). Download the new version and replace rMirror in your Applications folder."
        }
        public static let download = "Download"
        public static let later = "Later"
        public static let upToDate = "rMirror is up to date"
        public static let ok = "OK"
        public static let checkFailedTitle = "Could not check for updates"
        /// The check reached the cloud side and failed.
        public static let checkFailedOffline = "Check your internet connection and try again."
        /// rMirror's own sync part is not running, so the internet is not to blame.
        public static let checkFailedNotRunning = "rMirror is not ready yet. Try again in a moment, or quit and reopen rMirror."
    }

    /// Menu items, window titles and alert buttons: checked for title case.
    public static var controlStrings: [String] {
        [
            mainWindowTitle, settingsWindowTitle, minimize, zoom, checkForUpdates, settingsMenu, help,
            StatusMenu.open, StatusMenu.settings, StatusMenu.checkForUpdates, StatusMenu.updateAvailable,
            StatusMenu.quit, StatusMenu.openRemarkable, StatusMenu.syncNow, StatusMenu.openOnWeb,
            StatusMenu.resumeSyncing, StatusMenu.help,
            MainMenu.about, MainMenu.settings, MainMenu.hide, MainMenu.hideOthers, MainMenu.showAll, MainMenu.quit,
            MainMenu.file, MainMenu.edit, MainMenu.find, MainMenu.view, MainMenu.showToolbar, MainMenu.hideToolbar,
            MainMenu.customizeToolbar, MainMenu.undo, MainMenu.redo, MainMenu.cut, MainMenu.copy, MainMenu.paste,
            MainMenu.selectAll, MainMenu.window, MainMenu.minimize, MainMenu.zoom, MainMenu.close,
            MainMenu.bringAllToFront, MainMenu.help, MainMenu.helpMenu,
            Update.download, Update.later, Update.ok,
        ]
    }

    /// Every string above, with representative arguments, for wording checks. Edit › Select All is left
    /// out: it is the system's own title for a standard command, not rMirror wording.
    public static var allStrings: [String] {
        [
            appName, mainWindowTitle, settingsWindowTitle,
            StatusMenu.open, StatusMenu.settings, StatusMenu.checkForUpdates, StatusMenu.updateAvailable,
            StatusMenu.quit, StatusMenu.tooltip("Up to date"),
            StatusMenu.openRemarkable, StatusMenu.syncNow, StatusMenu.openOnWeb,
            StatusMenu.resumeSyncing, StatusMenu.help,
            MainMenu.about, MainMenu.settings, MainMenu.hide, MainMenu.hideOthers, MainMenu.showAll, MainMenu.quit,
            MainMenu.file, MainMenu.edit, MainMenu.find, MainMenu.view, MainMenu.showToolbar, MainMenu.hideToolbar,
            MainMenu.customizeToolbar, MainMenu.undo, MainMenu.redo, MainMenu.cut, MainMenu.copy, MainMenu.paste,
            MainMenu.window, MainMenu.minimize, MainMenu.zoom, MainMenu.close, MainMenu.bringAllToFront, MainMenu.help, MainMenu.helpMenu,
            Update.availableTitle("2.1.0"), Update.availableBody(current: "2.0.0"), Update.download, Update.later,
            Update.upToDate, Update.ok, Update.checkFailedTitle, Update.checkFailedOffline, Update.checkFailedNotRunning,
        ] + Notification.titles + Notification.bodies
    }
}
