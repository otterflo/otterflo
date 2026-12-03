// Draws the drive's folder glyphs (contracts/desktop.md, "Marks and locks on the drive") and writes
// them as icon files beside the extension's sources, where the extension's Info.plist names them
// (`UTTypeIconFile` of each `<bundle id>.badge.<glyph>` type):
//
//   swift apps/desktop/macos/scripts/draw-badges.swift
//
// Finder embosses a folder badge on the folder's icon, so each glyph is one flat shape on a clear
// background, drawn on a 24-point grid with 2-point strokes and round ends, the way the app's own
// icons are. Our own drawings: change them here and run the script again (it needs `iconutil`,
// which comes with macOS).
import AppKit
import CoreGraphics
import Foundation

/// A glyph, drawn on a 24 × 24 grid with the origin at the top left.
struct Glyph {
    let name: String
    let draw: (CGContext) -> Void
}

func roundedRect(_ context: CGContext, _ rect: CGRect, _ radius: CGFloat) {
    context.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
}

let glyphs = [
    // The board: three columns of cards, the way a task board reads.
    Glyph(name: "tasks") { context in
        roundedRect(context, CGRect(x: 3, y: 3.5, width: 5.2, height: 17), 1.6)
        roundedRect(context, CGRect(x: 9.4, y: 3.5, width: 5.2, height: 12), 1.6)
        roundedRect(context, CGRect(x: 15.8, y: 3.5, width: 5.2, height: 7.5), 1.6)
        context.fillPath()
    },
    // The project: a folder with a tick.
    Glyph(name: "project") { context in
        let folder = CGMutablePath()
        folder.move(to: CGPoint(x: 3, y: 7))
        folder.addArc(tangent1End: CGPoint(x: 3, y: 4.5), tangent2End: CGPoint(x: 5.5, y: 4.5), radius: 2)
        folder.addLine(to: CGPoint(x: 9.2, y: 4.5))
        folder.addLine(to: CGPoint(x: 11.4, y: 6.7))
        folder.addArc(tangent1End: CGPoint(x: 21, y: 6.7), tangent2End: CGPoint(x: 21, y: 9), radius: 2)
        folder.addArc(tangent1End: CGPoint(x: 21, y: 19.5), tangent2End: CGPoint(x: 18.5, y: 19.5), radius: 2)
        folder.addArc(tangent1End: CGPoint(x: 3, y: 19.5), tangent2End: CGPoint(x: 3, y: 17), radius: 2)
        folder.closeSubpath()
        context.addPath(folder)
        context.move(to: CGPoint(x: 8.5, y: 13.2))
        context.addLine(to: CGPoint(x: 11, y: 15.6))
        context.addLine(to: CGPoint(x: 15.8, y: 10.6))
        context.setLineWidth(2)
        context.setLineCap(.round)
        context.setLineJoin(.round)
        context.strokePath()
    },
    // The design: a triangle, a circle and a square.
    Glyph(name: "design") { context in
        let triangle = CGMutablePath()
        triangle.move(to: CGPoint(x: 12, y: 3))
        triangle.addLine(to: CGPoint(x: 16.6, y: 10.6))
        triangle.addLine(to: CGPoint(x: 7.4, y: 10.6))
        triangle.closeSubpath()
        context.addPath(triangle)
        context.setLineWidth(1.4)
        context.setLineJoin(.round)
        context.drawPath(using: .fillStroke)
        context.addEllipse(in: CGRect(x: 2.8, y: 12.6, width: 8.4, height: 8.4))
        roundedRect(context, CGRect(x: 12.8, y: 12.6, width: 8.4, height: 8.4), 1.6)
        context.fillPath()
    },
]

/// The glyph at `pixels` × `pixels`, black on clear.
func png(_ glyph: Glyph, pixels: Int) -> Data {
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let context = CGContext(
        data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    let scale = CGFloat(pixels) / 24
    context.translateBy(x: 0, y: CGFloat(pixels))
    context.scaleBy(x: scale, y: -scale)
    context.setFillColor(CGColor(gray: 0, alpha: 1))
    context.setStrokeColor(CGColor(gray: 0, alpha: 1))
    glyph.draw(context)
    let image = context.makeImage()!
    return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!
}

let extensionFolder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .deletingLastPathComponent().appendingPathComponent("Extension")
let work = FileManager.default.temporaryDirectory.appendingPathComponent("otterflo-badges-\(UUID().uuidString)")

for glyph in glyphs {
    let iconset = work.appendingPathComponent("badge-\(glyph.name).iconset")
    try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)
    for size in [16, 32, 128, 256, 512] {
        try png(glyph, pixels: size).write(to: iconset.appendingPathComponent("icon_\(size)x\(size).png"))
        try png(glyph, pixels: size * 2).write(to: iconset.appendingPathComponent("icon_\(size)x\(size)@2x.png"))
    }
    let output = extensionFolder.appendingPathComponent("badge-\(glyph.name).icns")
    let iconutil = Process()
    iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
    iconutil.arguments = ["-c", "icns", iconset.path, "-o", output.path]
    try iconutil.run()
    iconutil.waitUntilExit()
    guard iconutil.terminationStatus == 0 else { fatalError("iconutil failed for \(glyph.name)") }
    print("wrote \(output.path)")
}
try? FileManager.default.removeItem(at: work)
