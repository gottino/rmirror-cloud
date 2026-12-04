import Foundation

/// One brand colour in the four appearances the app supports: light, dark, and each with
/// Increase Contrast switched on. Values are 0xRRGGBB.
public struct PaletteColor: Equatable, Sendable {
    public let light: UInt32
    public let dark: UInt32
    public let lightHighContrast: UInt32
    public let darkHighContrast: UInt32

    public init(light: UInt32, dark: UInt32, lightHighContrast: UInt32? = nil, darkHighContrast: UInt32? = nil) {
        self.light = light
        self.dark = dark
        self.lightHighContrast = lightHighContrast ?? light
        self.darkHighContrast = darkHighContrast ?? dark
    }

    /// A colour that is the same in every appearance.
    public init(fixed value: UInt32) {
        self.init(light: value, dark: value)
    }
}

/// The few brand colours the app uses outside the system palette. Everything else is a system colour.
/// `PaletteTests` checks every pair below for contrast; the tests are the authority for the values.
public enum Palette {
    // Brand accent, the only brand colour outside the first-run screen.
    public static let accent = PaletteColor(light: 0xB24A44, dark: 0xE58F88, lightHighContrast: 0x8E3631, darkHighContrast: 0xF2B0AA)
    /// Accent used as text on the window background (same values; named so call sites say what they mean).
    public static let accentText = accent
    /// The label on an accent-filled button: white on the light accent, near-black on the dark one.
    public static let accentLabel = PaletteColor(light: 0xFFFFFF, dark: 0x1E1E1E)

    // Status colours: always paired with words, never the only signal.
    public static let success = PaletteColor(light: 0x3F6F52, dark: 0x9BC7A8, lightHighContrast: 0x2C5A3F, darkHighContrast: 0xB5DABF)
    public static let warning = PaletteColor(light: 0x7A5A0C, dark: 0xE8C46B, lightHighContrast: 0x5E4306, darkHighContrast: 0xF2D68F)

    // The first-page screen only: cream paper and charcoal ink, the same in every appearance.
    public static let paper = PaletteColor(fixed: 0xFAF8F5)
    public static let paperText = PaletteColor(fixed: 0x2D2A2E)
    public static let paperSecondary = PaletteColor(fixed: 0x6B6661)
    public static let paperHeading = PaletteColor(fixed: 0xA4463F)

    /// The window background text sits on: standard white, and the dark window grey.
    static let window = PaletteColor(light: 0xFFFFFF, dark: 0x1E1E1E)

    /// Text pairs: must reach 4.5:1 in all four appearances.
    public static let textPairs: [(name: String, fg: PaletteColor, bg: PaletteColor)] = [
        ("accent text on window", accentText, window),
        ("label on accent fill", accentLabel, accent),
        ("success text on window", success, window),
        ("warning text on window", warning, window),
        ("paper text on paper", paperText, paper),
        ("paper secondary on paper", paperSecondary, paper),
        ("paper heading on paper", paperHeading, paper),
    ]

    /// Control borders, focus rings and status dots: must reach 3:1 in all four appearances.
    public static let controlPairs: [(name: String, fg: PaletteColor, bg: PaletteColor)] = [
        ("accent on window", accent, window),
        ("success dot on window", success, window),
        ("warning dot on window", warning, window),
    ]
}

/// WCAG 2 contrast ratio.
public enum Contrast {
    public static func ratio(_ a: UInt32, _ b: UInt32) -> Double {
        let la = luminance(a), lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }

    private static func luminance(_ rgb: UInt32) -> Double {
        func channel(_ shift: UInt32) -> Double {
            let c = Double((rgb >> shift) & 0xFF) / 255
            return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
    }
}
