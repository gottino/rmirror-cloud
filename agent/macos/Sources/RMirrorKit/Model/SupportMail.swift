import Foundation

/// The support address and the mail link that opens a message to it.
public enum SupportMail {
    public static let address = "support@rmirror.io"

    /// `mailto:support@rmirror.io?subject=rMirror%20for%20Mac%202.0`. Without a version the link has
    /// no subject.
    public static func url(version: String?) -> URL {
        var components = URLComponents()
        components.scheme = "mailto"
        components.path = address
        if let version, !version.isEmpty {
            components.percentEncodedQuery = "subject=" + (percentEncoded("rMirror for Mac \(version)"))
        }
        return components.url ?? URL(string: "mailto:\(address)")!
    }

    private static func percentEncoded(_ text: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        return text.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
    }
}
