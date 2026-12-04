import Foundation

/// Which panes the Settings window offers, and the preferences it shares with the rest of the app. Kept
/// free of AppKit so the decisions can be tested.
public enum SettingsPane: String, CaseIterable, Sendable {
    case general, account, sync, developer

    /// The panes everyone sees, in toolbar order.
    public static let everyday: [SettingsPane] = [.general, .account, .sync]

    /// The panes to offer now. Decided each time the window is opened, not once per launch.
    public static func visible(optionHeld: Bool, showDeveloperOptions: Bool, developerAlreadyShowing: Bool) -> [SettingsPane] {
        includesDeveloper(optionHeld: optionHeld, showDeveloperOptions: showDeveloperOptions,
                          developerAlreadyShowing: developerAlreadyShowing) ? everyday + [.developer] : everyday
    }

    /// Developer appears when ⌥ is held as Settings opens, or the `showDeveloperOptions` default is on.
    /// A window that is already open with the pane keeps it, so opening Settings again without ⌥ does
    /// not pull the pane out from under the user.
    public static func includesDeveloper(optionHeld: Bool, showDeveloperOptions: Bool, developerAlreadyShowing: Bool) -> Bool {
        optionHeld || showDeveloperOptions || developerAlreadyShowing
    }
}

/// UserDefaults keys that Settings writes and other parts of the app read.
public enum SettingsKeys {
    /// Bool, on by default: whether rMirror may send its notifications (sign-in expired, no reMarkable
    /// for days, pages used up). The notifier reads it through `notifyProblemsEnabled`.
    public static let notifyProblems = "notifyProblems"
    /// Bool, off by default: `defaults write <bundle-id> showDeveloperOptions -bool YES`.
    public static let showDeveloperOptions = "showDeveloperOptions"

    public static func notifyProblemsEnabled(_ defaults: UserDefaults = .standard) -> Bool {
        defaults.object(forKey: notifyProblems) as? Bool ?? true
    }
}

/// What Settings › Account shows, from the core's auth state.
public enum AccountStatus: Equatable, Sendable {
    /// Signed in: the email, the allowance and the account actions.
    case signedIn(email: String)
    /// A stored sign-in exists but the server cannot be reached: the email when known, and Sign Out.
    case offline(email: String?)
    /// No usable sign-in (never signed in, signed out, or the stored one was rejected): offer Sign In.
    case signedOut

    public init(_ auth: AuthInfo?) {
        guard let auth else { self = .signedOut; return }
        if auth.state == .offline {
            self = .offline(email: auth.email)
        } else if auth.signedIn, let email = auth.email {
            self = .signedIn(email: email)
        } else {
            self = .signedOut
        }
    }
}
