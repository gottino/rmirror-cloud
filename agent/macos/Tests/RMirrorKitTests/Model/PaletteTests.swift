import XCTest
@testable import RMirrorKit

final class PaletteTests: XCTestCase {
    private func appearances(_ c: PaletteColor) -> [(String, UInt32)] {
        [("light", c.light), ("dark", c.dark),
         ("light high contrast", c.lightHighContrast), ("dark high contrast", c.darkHighContrast)]
    }

    func testContrastRatioKnownValues() {
        XCTAssertEqual(Contrast.ratio(0x000000, 0xFFFFFF), 21.0, accuracy: 0.01)
        XCTAssertGreaterThanOrEqual(Contrast.ratio(0xB24A44, 0xFFFFFF), 4.5)
    }

    func testEveryTextPairPassesInAllAppearances() {
        XCTAssertFalse(Palette.textPairs.isEmpty)
        for pair in Palette.textPairs {
            let fg = appearances(pair.fg), bg = appearances(pair.bg)
            for (i, f) in fg.enumerated() {
                let ratio = Contrast.ratio(f.1, bg[i].1)
                XCTAssertGreaterThanOrEqual(ratio, 4.5, "\(pair.name) in \(f.0): \(ratio)")
            }
        }
    }

    func testControlBordersReachThreeToOne() {
        XCTAssertFalse(Palette.controlPairs.isEmpty)
        for pair in Palette.controlPairs {
            let fg = appearances(pair.fg), bg = appearances(pair.bg)
            for (i, f) in fg.enumerated() {
                let ratio = Contrast.ratio(f.1, bg[i].1)
                XCTAssertGreaterThanOrEqual(ratio, 3.0, "\(pair.name) in \(f.0): \(ratio)")
            }
        }
    }
}
