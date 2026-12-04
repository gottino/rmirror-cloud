import Foundation

/// Words for the onboarding screens (starting, sign-in, reMarkable app, permission, first sync).
/// Anything shared with other screens (progress, results, allowance, problems) lives in
/// `SharedCopy`; this file only adds what those screens need on top.
///
/// Plain language from the user's side: title case for buttons, sentence case for body text, "Sync"
/// as the one verb (never "tick" or "select"), no exclamation marks, no jargon.
public enum OnboardingCopy {
    // MARK: Common actions

    public static let tryAgain = "Try Again"
    public static let quit = "Quit rMirror"
    public static let cancel = "Cancel"
    public static let done = "Done"
    /// Said while rMirror waits for something outside the app to change.
    public static let checksByItself = "rMirror checks again by itself."

    // MARK: Starting

    public static let startingTitle = "Starting rMirror…"
    public static let startingMessage = "This only takes a moment."
    /// Shown when starting takes longer than usual (the first start after an install or update can take a minute).
    public static let startingSlowMessage = "The first start after installing or updating can take up to a minute."
    public static let checkingSignIn = "Checking your sign-in…"
    /// First contact with a server or account: rMirror asks it which pages it already has.
    public static let checkingOnlineTitle = "Checking what's already online…"
    public static let checkingOnlineMessage = "rMirror is looking at which pages are already in your account, so it only uploads what is new or changed."

    // MARK: Could not start

    public static let otherCopyTitle = "Another copy of rMirror is already running"
    public static let otherCopyMessage = "Only one copy can run at a time. Quit the other one, then try again."
    public static let otherCopyHowTo = "It is usually the older rMirror in the menu bar. Click its icon there and choose Quit."

    public static let cannotStartTitle = "rMirror could not start"
    /// Shown when part of the app is missing, so reinstalling is the real fix.
    public static let cannotStartMissingPart = "Part of rMirror seems to be missing. Download rMirror again and replace the copy in your Applications folder."
    public static let cannotStartMessage = "Something stopped rMirror from starting. Try again. If it keeps happening, restart your Mac and open rMirror again."

    // MARK: Sign in

    public static let signInTitle = "Sign in to rMirror"
    public static let signInIntro = "rMirror copies the notebooks from your reMarkable app to rMirror Cloud, where your handwriting is turned into text."
    public static let signInRenewTitle = "Your sign-in needs renewing"
    public static let signInRenewMessage = "rMirror has paused syncing until you sign in again. Your notebooks are safe, and syncing carries on where it stopped."
    public static let signIn = "Sign In…"
    public static let signInHint = "Signing in opens in your web browser."

    public static let connectingTitle = "Connecting your Mac…"
    public static let connectingMessage = "Finish signing in in your browser, then come back here."
    public static let openSignInAgain = "Sign In Again…"

    // MARK: reMarkable app missing

    public static let remarkableMissingTitle = "rMirror needs the reMarkable desktop app"
    public static let remarkableMissingMessage = "rMirror reads your notebooks from the reMarkable app on this Mac. It is not installed yet, or it has not synced any notebooks."
    public static let remarkableMissingSteps = [
        "Install the reMarkable desktop app.",
        "Open it and sign in with your reMarkable account.",
        "Leave it open until your notebooks have finished syncing.",
    ]
    public static let getRemarkableApp = "Get the reMarkable App…"
    public static let waitingForRemarkable = "Waiting for the reMarkable app. rMirror notices by itself when it is ready."

    // MARK: Permission

    public static let permissionTitle = "Allow rMirror to read your notebooks"
    public static let permissionWhy = "Your notebooks are stored in the reMarkable app's own folder, which macOS protects. rMirror only reads them and never changes them."
    public static let permissionStepOpen = "Open the Full Disk Access list in System Settings."
    public static let permissionStepTurnOn = "Turn on rMirror in the list. If rMirror is not there, click the + button and choose rMirror from your Applications folder."
    public static let permissionStepReopen = "macOS asks to quit and reopen rMirror. Agree, or reopen it here."
    public static let permissionStepReopenManually = "macOS asks to quit and reopen rMirror. Agree, or quit rMirror and open it again."
    public static let openSystemSettings = "Open System Settings…"
    public static let reopen = "Reopen rMirror"

    // MARK: First sync: suggestion

    /// "Start with your 3 most recent notebooks"
    public static func suggestionTitle(count: Int) -> String {
        count == 1 ? "Start with your most recent notebook" : "Start with your \(count) most recent notebooks"
    }

    public static let suggestionMessage = "rMirror uploads them and turns your handwriting into text. You can add more notebooks later."
    public static let chooseTitle = "Choose notebooks to sync"
    public static let chooseMessage = "Check the box next to each notebook you want in rMirror. You can change this later."
    public static let chooseDifferent = "Choose Different Notebooks"
    public static let backToSuggestion = "Back to Suggested Notebooks"
    public static let searchPrompt = "Search notebooks"

    /// "No notebooks match “Book”."
    /// VoiceOver label of a numbered step: "Step 2: Open the reMarkable app".
    public static func stepAccessibility(number: Int, text: String) -> String { "Step \(number): \(text)" }

    public static func noMatches(_ query: String) -> String { "No notebooks match “\(query)”." }

    /// "Sync 3 Notebooks (23 Pages)": a button, so title case.
    public static func syncButton(notebooks: Int, pages: Int) -> String {
        "Sync \(buttonCount(notebooks, "Notebook")) (\(buttonCount(pages, "Page")))"
    }

    private static func buttonCount(_ count: Int, _ noun: String) -> String {
        count == 1 ? "1 \(noun)" : "\(count) \(noun)s"
    }

    public static let nothingTicked = "Choose at least one notebook to sync."

    /// "That's more than the 12 pages you have left this month. Choose fewer notebooks."
    public static func overAllowance(remaining: Int) -> String {
        "That's more than the \(SharedCopy.pages(remaining)) you have left this month. Choose fewer notebooks."
    }

    /// Accessibility label for a folder's checkbox row: "Work, folder, 5 notebooks".
    public static func folderRow(name: String, notebooks: Int) -> String {
        "\(name), folder, \(SharedCopy.notebooks(notebooks))"
    }

    /// Accessibility label for a notebook checkbox row: "Meeting Notes, in Work, 12 pages".
    public static func notebookRow(name: String, folder: String?, pages: Int) -> String {
        if let folder, !folder.isEmpty { return "\(name), in \(folder), \(SharedCopy.pages(pages))" }
        return "\(name), \(SharedCopy.pages(pages))"
    }

    // MARK: First sync: other situations

    public static let noneFitTitle = "Choose what to sync first"

    /// "Your most recent notebooks are larger than the 12 pages you have left this month. Choose smaller ones to start."
    public static func noneFitMessage(remaining: Int) -> String {
        "Your most recent notebooks are larger than the \(SharedCopy.pages(remaining)) you have left this month. Choose smaller ones to start."
    }

    public static let loadingSuggestion = "Finding your recent notebooks…"
    /// The suggestion could not be fetched at all; the app keeps asking by itself.
    public static let suggestionUnreachable = "rMirror cannot reach rMirror Cloud right now. It keeps trying."
    public static let preparing = "Getting things ready…"

    public static let noNotebooksTitle = "Your reMarkable app has no notebooks yet"
    public static let noNotebooksMessage = "Write something on your reMarkable and let the desktop app sync it. rMirror notices new notebooks by itself."
    public static let waitingForNotebooks = "Waiting for your first notebook…"

    public static let noPagesLeftTitle = "You have no pages left this month"
    public static let noPagesLeftMessage = "Your notebooks can still upload now. They are turned into text when your pages reset."
    public static let noPagesLeftNothingToUpload = "When your pages reset, rMirror can turn your notebooks into text again. This screen moves on by itself."

    /// "Upload 3 Notebooks (23 Pages)": with no pages left the upload still happens, so the count is shown.
    public static func uploadNowButton(notebooks: Int, pages: Int) -> String {
        "Upload \(buttonCount(notebooks, "Notebook")) (\(buttonCount(pages, "Page")))"
    }

    /// Under that button: what happens to those pages. `resetDay` is "1 December" when known.
    public static func noPagesLeftUploadNote(resetDay: String?) -> String {
        let reset = resetDay.map { "after your pages reset on \($0)" } ?? "after your pages reset"
        return "These pages are turned into text \(reset), and they count against next month's pages."
    }

    // MARK: First sync: progress

    public static let progressTitle = "Syncing your notebooks"
    public static let progressReassurance = "You can close this window. Syncing carries on from the menu bar, and your notebooks also appear on the rMirror website."

    // MARK: First sync: result

    public static let openOnWeb = "Open My Notebooks on the Web"
    public static let whatHappensNext = "From now on, new and changed pages sync automatically."

    // MARK: First sync: the first page

    public static let firstPageTitle = "Your handwriting is now searchable"
    /// "Meeting Notes · page 12 of 12": the notebook the page is from and where it sits in it.
    public static func firstPageSubtitle(notebook: String, page: Int, of count: Int) -> String {
        "\(notebook) \u{00B7} page \(page) of \(count)"
    }
    /// The footer line; empty when this notebook is the only one.
    public static func moreSyncing(notebooks: Int) -> String {
        guard notebooks > 0 else { return "" }
        return notebooks == 1 ? "1 more notebook is syncing in the background."
                              : "\(notebooks) more notebooks are syncing in the background."
    }
    /// Opens the website in the browser, so no ellipsis (nothing more is asked for in the app).
    public static let seeItOnWeb = "See It on the Web"
    /// Leaves the guided sync for the main window; the default action of the first-page screen.
    public static let openRMirror = "Open rMirror"
    /// Under the result text while the page is being fetched.
    public static let loadingFirstPage = "Getting your first page"
    /// Read aloud for the page image.
    public static let pageAccessibility = "Your reMarkable page"
    /// Read aloud for the recognised text beside it.
    public static let pageTextAccessibility = "The text of your page"

    // MARK: Step markers and problem screens

    /// The marker that shows where first run is: "1 Sign In · 2 Folder Access · 3 Notebooks · 4 First Sync".
    public static let steps = ["Sign In", "Folder Access", "Notebooks", "First Sync"]
    /// Read aloud for the marker: "Step 2 of 4: Folder Access". `step` counts from 0.
    public static func stepAccessibility(step: Int) -> String {
        guard steps.indices.contains(step) else { return "" }
        return "Step \(step + 1) of \(steps.count): \(steps[step])"
    }

    /// What went wrong, in plain words, under the problem screen's message. Never an exit code or a path.
    public static func coreProblemCause(_ failure: CoreFailure) -> String {
        switch failure {
        case .portInUse: return otherCopyHowTo
        case .cannotLaunch: return "The part of rMirror that syncs is missing or could not be opened."
        case .readyTimeout: return "The part of rMirror that syncs did not answer in time."
        case .crashLoop: return "The part of rMirror that syncs stopped several times in a row."
        }
    }

    /// Reveals the log file in Finder. The one place the word "log" is allowed.
    public static let showLog = "Show Log"
    public static let contactSupport = "Contact Support…"

    // MARK: All strings

    /// Buttons and step markers: checked for title case.
    public static var controlStrings: [String] {
        [
            tryAgain, quit, cancel, done, signIn, openSignInAgain, getRemarkableApp, openSystemSettings, reopen,
            chooseDifferent, backToSuggestion, openOnWeb, seeItOnWeb, openRMirror, showLog, contactSupport,
            syncButton(notebooks: 1, pages: 1), syncButton(notebooks: 3, pages: 23),
            uploadNowButton(notebooks: 1, pages: 1), uploadNowButton(notebooks: 3, pages: 23),
        ] + steps
    }

    /// Every string above, with representative arguments for the functions. Used by tests to
    /// check the wording stays free of technical terms.
    public static var allStrings: [String] {
        [
            tryAgain, quit, cancel, done, checksByItself, stepAccessibility(number: 1, text: "Sign in"),
            startingTitle, startingMessage, startingSlowMessage, checkingSignIn,
            checkingOnlineTitle, checkingOnlineMessage,
            otherCopyTitle, otherCopyMessage, otherCopyHowTo,
            cannotStartTitle, cannotStartMissingPart, cannotStartMessage,
            signInTitle, signInIntro, signInRenewTitle, signInRenewMessage, signIn, signInHint,
            connectingTitle, connectingMessage, openSignInAgain,
            remarkableMissingTitle, remarkableMissingMessage, getRemarkableApp, waitingForRemarkable,
            permissionTitle, permissionWhy, permissionStepOpen, permissionStepTurnOn,
            permissionStepReopen, permissionStepReopenManually, openSystemSettings, reopen,
            suggestionTitle(count: 1), suggestionTitle(count: 3), suggestionMessage,
            chooseTitle, chooseMessage, chooseDifferent, backToSuggestion, searchPrompt,
            noMatches("Book"),
            syncButton(notebooks: 1, pages: 1), syncButton(notebooks: 3, pages: 23),
            nothingTicked, overAllowance(remaining: 1), overAllowance(remaining: 12),
            notebookRow(name: "Meeting Notes", folder: "Work", pages: 12),
            notebookRow(name: "Book Club", folder: nil, pages: 1),
            noneFitTitle, noneFitMessage(remaining: 1), noneFitMessage(remaining: 12),
            loadingSuggestion, suggestionUnreachable, preparing,
            noNotebooksTitle, noNotebooksMessage, waitingForNotebooks,
            noPagesLeftTitle, noPagesLeftMessage, noPagesLeftNothingToUpload,
            uploadNowButton(notebooks: 1, pages: 1), uploadNowButton(notebooks: 3, pages: 23),
            noPagesLeftUploadNote(resetDay: "1 December"), noPagesLeftUploadNote(resetDay: nil),
            progressTitle, progressReassurance,
            openOnWeb, whatHappensNext, showLog, contactSupport,
            firstPageTitle, firstPageSubtitle(notebook: "Meeting Notes", page: 12, of: 12),
            moreSyncing(notebooks: 1), moreSyncing(notebooks: 2), seeItOnWeb, openRMirror, loadingFirstPage,
            pageAccessibility, pageTextAccessibility,
            folderRow(name: "Work", notebooks: 5), folderRow(name: "Home", notebooks: 1),
            stepAccessibility(step: 0), stepAccessibility(step: 3),
            coreProblemCause(.portInUse), coreProblemCause(.cannotLaunch("x")), coreProblemCause(.readyTimeout),
            coreProblemCause(.crashLoop(lastExitCode: 1)),
        ] + remarkableMissingSteps + steps
    }
}
