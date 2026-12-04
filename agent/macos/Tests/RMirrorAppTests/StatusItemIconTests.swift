import AppKit
import XCTest
@testable import RMirrorApp

/// The menu bar icon is the rM logo as a template image; render it into bitmaps at 1x and 2x and look at the alpha.
@MainActor
final class StatusItemIconTests: XCTestCase {
    private func render(_ image: NSImage, scale: Int) -> NSBitmapImageRep {
        let size = StatusItemController.iconSize
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width) * scale,
                                   pixelsHigh: Int(size.height) * scale, bitsPerSample: 8, samplesPerPixel: 4,
                                   hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                   bytesPerRow: 0, bitsPerPixel: 0)!
        rep.size = size
        let context = NSGraphicsContext(bitmapImageRep: rep)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        image.draw(in: NSRect(origin: .zero, size: size))
        NSGraphicsContext.restoreGraphicsState()
        return rep
    }

    /// Sum of alpha over a rectangle given in points (origin bottom left, as drawn).
    private func alpha(_ rep: NSBitmapImageRep, in rect: NSRect, scale: Int) -> Double {
        var total = 0.0
        let height = rep.pixelsHigh
        for py in Int(rect.minY) * scale..<Int(rect.maxY) * scale {
            for px in Int(rect.minX) * scale..<Int(rect.maxX) * scale {
                total += Double(rep.colorAt(x: px, y: height - 1 - py)?.alphaComponent ?? 0)
            }
        }
        return total
    }

    func testUsesTheLogoAsATwentyTwoByTwentyTemplate() {
        XCTAssertNotNil(StatusItemController.logoImage, "the rM logo is found (bundle, or the repo in debug)")
        let image = StatusItemController.icon(attention: false)
        XCTAssertEqual(image.size, NSSize(width: 22, height: 20))
        XCTAssertTrue(image.isTemplate)
        XCTAssertTrue(StatusItemController.icon(attention: true).isTemplate)
    }

    func testMarkHasInkAtOneAndTwoTimes() {
        for scale in [1, 2] {
            let rep = render(StatusItemController.icon(attention: false), scale: scale)
            let everything = alpha(rep, in: NSRect(origin: .zero, size: StatusItemController.iconSize), scale: scale)
            XCTAssertGreaterThan(everything, 20 * Double(scale * scale), "scale \(scale)")
        }
    }

    func testAttentionAddsADotInTheTopRightCorner() {
        let dot = StatusItemController.dotRect
        for scale in [1, 2] {
            let plain = render(StatusItemController.icon(attention: false), scale: scale)
            let flagged = render(StatusItemController.icon(attention: true), scale: scale)
            let centre = NSRect(x: dot.midX - 1, y: dot.midY - 1, width: 2, height: 2)
            XCTAssertGreaterThan(alpha(flagged, in: centre, scale: scale), 3 * Double(scale * scale) - 0.5,
                                 "dot is solid, scale \(scale)")
            // The dot is 6 pt: about 28 pt^2 of ink, less whatever of the logo was already there.
            let added = alpha(flagged, in: dot, scale: scale) - alpha(plain, in: dot, scale: scale)
            XCTAssertGreaterThan(alpha(flagged, in: dot, scale: scale), 20 * Double(scale * scale), "scale \(scale)")
            XCTAssertGreaterThanOrEqual(added, 0, "scale \(scale)")
        }
    }

    /// Everything but the dot and the 0.5 pt gap cut around it is the same with and without attention:
    /// the knockout trims the logo only right next to the dot.
    func testAttentionLeavesTheMarkUntouched() {
        let dot = StatusItemController.dotRect
        let centre = NSPoint(x: dot.midX, y: dot.midY)
        let dotRadius = dot.width / 2
        // Dot radius, the gap, and half a pixel's diagonal: the gap's anti-aliased edge may touch pixels at its rim.
        let gap: CGFloat = 0.5
        for scale in [1, 2] {
            let reach = dotRadius + gap + 1 / CGFloat(scale)
            let plain = render(StatusItemController.icon(attention: false), scale: scale)
            let flagged = render(StatusItemController.icon(attention: true), scale: scale)
            var compared = 0
            for py in 0..<plain.pixelsHigh {
                for px in 0..<plain.pixelsWide {
                    let x = (CGFloat(px) + 0.5) / CGFloat(scale)
                    let y = CGFloat(plain.pixelsHigh - 1 - py + 0) / CGFloat(scale) + 0.5 / CGFloat(scale)
                    let distance = hypot(x - centre.x, y - centre.y)
                    let a = plain.colorAt(x: px, y: py)?.alphaComponent ?? 0
                    let b = flagged.colorAt(x: px, y: py)?.alphaComponent ?? 0
                    if distance <= reach { continue }
                    XCTAssertEqual(a, b, accuracy: 0.001, "pixel \(px),\(py) at scale \(scale)")
                    if a > 0 { compared += 1 }
                }
            }
            XCTAssertGreaterThan(compared, 20, "the mark has ink outside the dot, scale \(scale)")
        }
    }
}
