// Draws the stand-in app icon: a cream rounded tile with a white page and four terracotta
// handwriting strokes. Usage: swift scripts/make_icon.swift <out.png>
//
// Geometry comes from the 80 pt mock-up icon, multiplied by 12.8 to reach a 1024 px canvas.
// Drawing uses a top-left origin (y down), so coordinates read like the mock-up's SVG.

import AppKit
import CoreGraphics

let size = 1024
let canvas = CGFloat(size)

guard CommandLine.arguments.count == 2 else {
    FileHandle.standardError.write(Data("usage: swift make_icon.swift <out.png>\n".utf8))
    exit(2)
}
let outURL = URL(fileURLWithPath: CommandLine.arguments[1])

func color(_ hex: UInt32, alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha)
}

// A bitmap of exactly 1024 x 1024 pixels, independent of screen scale.
guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size,
                                 bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                 colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
      let graphics = NSGraphicsContext(bitmapImageRep: rep) else {
    FileHandle.standardError.write(Data("could not create a 1024 px bitmap\n".utf8))
    exit(1)
}

NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = graphics
let ctx = graphics.cgContext
ctx.translateBy(x: 0, y: canvas)
ctx.scaleBy(x: 1, y: -1)

// Tile: 10% transparent margin on each side (102.4 px), corner radius 22.5% of the tile width.
let margin: CGFloat = 102.4
let tileSide = canvas - 2 * margin
let tile = CGRect(x: margin, y: margin, width: tileSide, height: tileSide)
let tileRadius = 0.225 * tileSide
let tilePath = CGPath(roundedRect: tile, cornerWidth: tileRadius, cornerHeight: tileRadius, transform: nil)

// Soft drop shadow, drawn under a solid tile so it falls inside the margin.
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -16), blur: 32, color: color(0x000000, alpha: 0.15))
ctx.addPath(tilePath)
ctx.setFillColor(color(0xFBF8F3))
ctx.fillPath()
ctx.restoreGState()

// Cream gradient at 160 degrees (CSS convention), from #FBF8F3 top-left to #EFE7DC bottom-right.
ctx.saveGState()
ctx.addPath(tilePath)
ctx.clip()
let angle = 160.0 * CGFloat.pi / 180
let direction = CGPoint(x: sin(angle), y: -cos(angle))
let gradientLength = tileSide * (abs(sin(angle)) + abs(cos(angle)))
let centre = canvas / 2
let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                          colors: [color(0xFBF8F3), color(0xEFE7DC)] as CFArray,
                          locations: [0, 1])!
let half = gradientLength / 2
ctx.drawLinearGradient(gradient,
                       start: CGPoint(x: centre - direction.x * half, y: centre - direction.y * half),
                       end: CGPoint(x: centre + direction.x * half, y: centre + direction.y * half),
                       options: [])
ctx.restoreGState()

// Page and handwriting, in the 52-unit box centred on the canvas. 52 units * 10.24 px = 65% of the tile.
let unit: CGFloat = 10.24
ctx.saveGState()
ctx.translateBy(x: centre - 26 * unit, y: centre - 26 * unit)
ctx.scaleBy(x: unit, y: unit)

let page = CGPath(roundedRect: CGRect(x: 12, y: 6, width: 28, height: 40),
                  cornerWidth: 3, cornerHeight: 3, transform: nil)
ctx.addPath(page)
ctx.setFillColor(color(0xFFFFFF))
ctx.setStrokeColor(color(0x2D2A2E))
ctx.setLineWidth(2)
ctx.drawPath(using: .fillStroke)

// Handwriting: `M17 16 c3-2 5 2 8 0 s5 2 8 0` and friends, with the relative commands made absolute.
ctx.setStrokeColor(color(0xC85A54))
ctx.setLineWidth(2)
ctx.setLineCap(.round)
ctx.beginPath()
// wave 1
ctx.move(to: CGPoint(x: 17, y: 16))
ctx.addCurve(to: CGPoint(x: 25, y: 16), control1: CGPoint(x: 20, y: 14), control2: CGPoint(x: 25, y: 18))
ctx.addCurve(to: CGPoint(x: 33, y: 16), control1: CGPoint(x: 25, y: 14), control2: CGPoint(x: 30, y: 18))
// wave 2
ctx.move(to: CGPoint(x: 17, y: 23))
ctx.addCurve(to: CGPoint(x: 25, y: 23), control1: CGPoint(x: 20, y: 21), control2: CGPoint(x: 22, y: 25))
ctx.addCurve(to: CGPoint(x: 31, y: 23), control1: CGPoint(x: 28, y: 21), control2: CGPoint(x: 29, y: 24))
// line 1
ctx.move(to: CGPoint(x: 17, y: 30))
ctx.addLine(to: CGPoint(x: 35, y: 30))
// line 2
ctx.move(to: CGPoint(x: 17, y: 36))
ctx.addLine(to: CGPoint(x: 29, y: 36))
ctx.strokePath()
ctx.restoreGState()

NSGraphicsContext.restoreGraphicsState()

guard let png = rep.representation(using: .png, properties: [:]) else {
    FileHandle.standardError.write(Data("PNG encoding failed\n".utf8))
    exit(1)
}
try png.write(to: outURL)
print("wrote \(outURL.path) (\(size)x\(size))")
