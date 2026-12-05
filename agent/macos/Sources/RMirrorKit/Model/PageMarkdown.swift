import Foundation

/// One line of a page's recognised text, ready to draw.
public struct PageTextLine: Equatable {
    public enum Kind: Equatable { case heading(level: Int), body, blank }
    public var kind: Kind
    public var text: AttributedString
}

/// The recognised text is Markdown, but only a little: `#` headings, `-`/`*` bullets and inline emphasis.
/// Each line is parsed on its own, so a stray `*` or `[` can spoil only its own line, never the page.
public enum PageMarkdown {
    public static func lines(_ text: String) -> [PageTextLine] {
        text.split(separator: "\n", omittingEmptySubsequences: false).map { line(String($0)) }
    }

    static func line(_ raw: String) -> PageTextLine {
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty { return PageTextLine(kind: .blank, text: AttributedString()) }
        let hashes = trimmed.prefix { $0 == "#" }.count
        if (1...6).contains(hashes), trimmed.dropFirst(hashes).first == " " {
            let title = String(trimmed.dropFirst(hashes)).trimmingCharacters(in: .whitespaces)
            return PageTextLine(kind: .heading(level: hashes), text: inline(title))
        }
        if let first = trimmed.first, "-*".contains(first), trimmed.dropFirst().first == " " {
            return PageTextLine(kind: .body, text: inline("\u{2022} " + trimmed.dropFirst(2).trimmingCharacters(in: .whitespaces)))
        }
        return PageTextLine(kind: .body, text: inline(raw))
    }

    /// Inline Markdown, or the plain line when it does not parse.
    private static func inline(_ string: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: string, options: options)) ?? AttributedString(string)
    }
}
