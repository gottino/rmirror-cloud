import Foundation

/// Every string in the settings window. Plain and calm: title case for buttons and tabs, sentence case
/// for body text.
public enum SettingsCopy {
    public static let windowTitle = "Settings"
    public static let loading = "Loading settings"

    // General
    public static let generalHeading = "General"
    public static let openAtLogin = "Open rMirror when I log in"
    public static let loginItemOff = "This was turned off in System Settings. You can turn it back on there."
    public static let openLoginItems = "Open Login Items Settings"
    public static let openRemarkableAtStart = "Open the reMarkable app when rMirror starts"
    public static let openRemarkableAtStartExplanation = "It opens hidden in the background, so new pages from your tablet keep arriving."
    public static let notifyProblems = "Notify me about problems"
    public static let notifyProblemsExplanation = "Tells you when you need to sign in again, when your reMarkable has been away for days, or when this month's pages are used up."

    // Account
    public static let accountHeading = "Account"
    public static let notSignedIn = "Not signed in"
    public static let signedInAs = "Signed in as"
    public static let serverUnreachable = "Can't reach the rMirror server right now."
    public static let signIn = "Sign In…"
    public static let pagesThisMonth = "Pages"
    public static let openAccountOnWeb = "Open Account on the Web"
    public static let signOut = "Sign Out…"
    public static let signOutConfirmTitle = "Sign out of rMirror?"
    public static let signOutConfirmBody = "Syncing stops until you sign in again. Nothing you already uploaded is removed."
    public static let signOutConfirmAction = "Sign Out"
    public static let cancel = "Cancel"

    // Syncing
    public static let syncingHeading = "Sync"
    public static let limitPages = "Limit pages per notebook"
    public static let limitPagesExplanation = "Only the most recent pages of each notebook are uploaded. Useful for very long notebooks."
    public static let pageLimitField = "Number of pages"
    public static let pageLimitInvalid = "Enter a number from 1 to 9999."
    public static let save = "Save"
    public static let folderLabel = "reMarkable folder"
    public static let folderExplanation = "The folder where the reMarkable desktop app keeps your notebooks."
    public static let folderNotSet = "Not set"
    public static let chooseFolder = "Choose Folder…"
    public static let chooseFolderPrompt = "Choose"
    public static let chooseFolderMessage = "Choose the folder where the reMarkable desktop app keeps your notebooks."

    // Footer
    public static func versionLine(_ version: String) -> String { "rMirror \(version)" }

    /// The account's allowance in the same words as the main window's footer, from the same numbers, so
    /// the two never disagree. Nil when the allowance is not known (no figures yet).
    public static func allowanceLine(quota: QuotaInfo?, calendar: Calendar = .current) -> String? {
        guard let limit = quota?.limit else { return nil }
        let left = limit < 0 ? nil : NotebookList.remainingPages(quota)
        return MainCopy.footerAllowance(left: left, limit: limit, resetDay: quota.flatMap { SharedCopy.resetDay($0, calendar: calendar) })
    }

    public static let pageLimitRange = 1...9999

    /// Buttons, tabs and the window title: checked for title case.
    public static var controlStrings: [String] {
        [
            windowTitle, generalHeading, accountHeading, syncingHeading, Developer.heading, openLoginItems, signOut,
            signOutConfirmAction, cancel, save, signIn, chooseFolder, chooseFolderPrompt, Developer.apply,
            openAccountOnWeb, pagesThisMonth,
        ]
    }

    /// Strings for the Developer pane. These may name the API.
    public enum Developer {
        public static let heading = "Developer"
        public static let note = "For self-hosted servers and testing. Most people never need this."
        public static let server = "Server"
        public static let production = "rMirror Cloud (production)"
        public static let staging = "Staging"
        public static let custom = "Custom"
        public static let urlLabel = "API URL"
        public static let urlPlaceholder = "https://example.com/api/v1"
        public static let urlInvalid = "Enter a web address that starts with https://. Plain http:// works only for a server on this Mac (localhost)."
        public static let apply = "Apply"
        public static let needsSignIn = "Sign in again to use this server."

        public static var allStrings: [String] {
            [heading, note, server, production, staging, custom, urlLabel, urlPlaceholder, urlInvalid, apply, needsSignIn]
        }
    }

    /// Strings outside Developer options.
    public static var generalStrings: [String] {
        [
            windowTitle, loading, generalHeading, openAtLogin, loginItemOff, openLoginItems,
            openRemarkableAtStart, openRemarkableAtStartExplanation,
            accountHeading, notSignedIn, signedInAs, serverUnreachable, signIn, signOut, signOutConfirmTitle, signOutConfirmBody,
            signOutConfirmAction, cancel, syncingHeading, limitPages, limitPagesExplanation,
            pageLimitField, pageLimitInvalid, save, folderLabel, folderExplanation, folderNotSet, chooseFolder,
            chooseFolderPrompt, chooseFolderMessage, versionLine("2.0"), notifyProblems, notifyProblemsExplanation,
            pagesThisMonth, openAccountOnWeb,
        ]
    }

    public static var allStrings: [String] { generalStrings + Developer.allStrings }

    /// A custom server must be https, or plain http only to this Mac (`SafeURL`); the core enforces the same.
    public static func isValidServerURL(_ text: String) -> Bool {
        SafeURL.isAllowedServerURL(text)
    }
}
