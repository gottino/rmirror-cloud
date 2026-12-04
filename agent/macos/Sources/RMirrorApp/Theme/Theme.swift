import AppKit
import RMirrorKit
import SwiftUI

/// rMirror's colours and spacing. Surfaces and text are system colours so the app follows the
/// appearance, Increase Contrast and the user's accent surroundings; only the brand accent,
/// the two status colours and the first-page paper come from `Palette`.
enum Theme {
    // Surfaces and text: system colours.
    static let background = Color(nsColor: .windowBackgroundColor)
    static let surface = Color(nsColor: .controlBackgroundColor)
    static let surfaceSunken = Color(nsColor: .underPageBackgroundColor)
    static let border = Color(nsColor: .separatorColor)
    static let text = Color(nsColor: .labelColor)
    static let textSecondary = Color(nsColor: .secondaryLabelColor)
    static let textOnAccent = Color(Palette.accentLabel)

    // Brand and meaning. Accent is for the one main action on a screen.
    static let accent = Color(Palette.accent)
    static let accentPressed = Color(Palette.accent).opacity(0.8)
    static let accentTint = Color(Palette.accent).opacity(0.15)
    static let success = Color(Palette.success)
    static let successTint = Color(Palette.success).opacity(0.15)
    static let warning = Color(Palette.warning)
    static let warningTint = Color(Palette.warning).opacity(0.15)
    static let danger = Color(nsColor: .systemRed)

    /// The same brand and status colours for AppKit views (the notebook outline).
    enum NS {
        static let accent = NSColor.palette(Palette.accent)
        static let success = NSColor.palette(Palette.success)
        static let warning = NSColor.palette(Palette.warning)
    }

    /// The first-page screen only: cream paper and charcoal ink in every appearance.
    enum Paper {
        static let background = Color(Palette.paper)
        static let text = Color(Palette.paperText)
        static let secondary = Color(Palette.paperSecondary)
        static let heading = Color(Palette.paperHeading)
    }

    enum Space {
        static let xs: CGFloat = 4
        static let s: CGFloat = 8
        static let m: CGFloat = 12
        static let l: CGFloat = 20
        static let xl: CGFloat = 32
    }

    static let cornerRadius: CGFloat = 10

    /// Everything else uses system text styles (`.body`, `.headline`, `.title2`, `.callout`, `.caption`).
    enum Font {
        /// The page text on the first-page screen.
        static let reading = SwiftUI.Font.system(size: 15)
    }
}

extension Color {
    /// A brand colour that follows the appearance, including Increase Contrast.
    init(_ palette: PaletteColor) {
        self.init(nsColor: NSColor.palette(palette))
    }
}

extension NSColor {
    /// A brand colour that follows the appearance, including Increase Contrast (for AppKit views).
    static func palette(_ palette: PaletteColor) -> NSColor {
        NSColor(name: nil) { appearance in
            let match = appearance.bestMatch(from: [.aqua, .darkAqua, .accessibilityHighContrastAqua, .accessibilityHighContrastDarkAqua])
            switch match {
            case .darkAqua: return NSColor(hex: palette.dark)
            case .accessibilityHighContrastAqua: return NSColor(hex: palette.lightHighContrast)
            case .accessibilityHighContrastDarkAqua: return NSColor(hex: palette.darkHighContrast)
            default: return NSColor(hex: palette.light)
            }
        }
    }

    convenience init(hex: UInt32) {
        self.init(
            srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}

// MARK: - Buttons

/// The single main action on a screen.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.medium))
            .foregroundStyle(Theme.textOnAccent)
            .padding(.horizontal, 18)
            .padding(.vertical, 9)
            .frame(minHeight: 34)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(configuration.isPressed ? Theme.accentPressed : Theme.accent)
            )
            .opacity(isEnabled ? 1 : 0.45)
            .contentShape(Rectangle())
    }
}

/// Any other action.
struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.medium))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(minHeight: 32)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(configuration.isPressed ? Theme.surfaceSunken : Theme.surface)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.border)
            )
            .opacity(isEnabled ? 1 : 0.45)
            .contentShape(Rectangle())
    }
}

/// A text-only action, for quiet alternatives such as "Choose different notebooks".
struct LinkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body)
            .foregroundStyle(Theme.accent)
            .underline(configuration.isPressed)
            .contentShape(Rectangle())
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var rmPrimary: PrimaryButtonStyle { PrimaryButtonStyle() }
}

extension ButtonStyle where Self == SecondaryButtonStyle {
    static var rmSecondary: SecondaryButtonStyle { SecondaryButtonStyle() }
}

extension ButtonStyle where Self == LinkButtonStyle {
    static var rmLink: LinkButtonStyle { LinkButtonStyle() }
}

// MARK: - Shared pieces

extension View {
    /// A bordered panel. Use for a group that is one object, not for every block.
    func rmCard(padding: CGFloat = Theme.Space.l) -> some View {
        self
            .padding(padding)
            .background(RoundedRectangle(cornerRadius: Theme.cornerRadius, style: .continuous).fill(Theme.surface))
            .overlay(RoundedRectangle(cornerRadius: Theme.cornerRadius, style: .continuous).strokeBorder(Theme.border))
    }

    /// Window background for every top-level screen.
    func rmScreen() -> some View {
        self
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.background)
            .foregroundStyle(Theme.text)
    }
}

/// A small state label: a coloured dot plus words, so state never relies on colour alone.
struct StatusPill: View {
    enum Tone { case good, attention, problem, neutral }

    let text: String
    let tone: Tone

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(foreground).frame(width: 7, height: 7)
            Text(text).font(.callout.weight(.medium)).foregroundStyle(foreground)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(background))
        .accessibilityElement(children: .combine)
    }

    private var foreground: Color {
        switch tone {
        case .good: return Theme.success
        case .attention: return Theme.warning
        case .problem: return Theme.danger
        case .neutral: return Theme.textSecondary
        }
    }

    private var background: Color {
        switch tone {
        case .good: return Theme.successTint
        case .attention: return Theme.warningTint
        case .problem: return Theme.accentTint
        case .neutral: return Theme.surfaceSunken
        }
    }
}
