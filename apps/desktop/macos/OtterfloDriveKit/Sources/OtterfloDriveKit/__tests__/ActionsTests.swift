import AppKit
import FileProvider
import XCTest
@testable import OtterfloDriveKit

/// The actions and badges the extension's Info.plist declares, read from the file itself, and what
/// each action does.
final class ActionsTests: XCTestCase {
    /// `apps/desktop/macos`.
    var macos: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
    }

    /// `Config/Extension-Info.plist`, with the bundle id filled in as Xcode does.
    func extensionInfo() throws -> [String: Any] {
        let config = macos.appendingPathComponent("Config/Extension-Info.plist")
        let text = try String(contentsOf: config, encoding: .utf8).replacingOccurrences(of: "$(PRODUCT_BUNDLE_IDENTIFIER)", with: prefix)
        let plist = try PropertyListSerialization.propertyList(from: Data(text.utf8), format: nil)
        return try XCTUnwrap(plist as? [String: Any])
    }

    func declaredActions() throws -> [[String: Any]] {
        let ext = try XCTUnwrap(try extensionInfo()["NSExtension"] as? [String: Any])
        return try XCTUnwrap(ext["NSExtensionFileProviderActions"] as? [[String: Any]])
    }

    func rule(_ action: DriveAction) throws -> NSPredicate {
        let entry = try XCTUnwrap(try declaredActions().first {
            $0["NSExtensionFileProviderActionIdentifier"] as? String == action.identifier(prefix: prefix).rawValue
        })
        return NSPredicate(format: try XCTUnwrap(entry["NSExtensionFileProviderActionActivationRule"] as? String))
    }

    /// What Finder evaluates a rule against: the selected items' fields.
    func selection(_ items: [[String: Any]]) -> [String: Any] { ["fileproviderItems": items] }
    let plain: [String: Any] = ["isDownloaded": false, "userInfo": [String: Any](), "resolvedUserInfo": [String: Any]()]
    let downloaded: [String: Any] = ["isDownloaded": true, "userInfo": [String: Any](), "resolvedUserInfo": [String: Any]()]
    let kept: [String: Any] = ["isDownloaded": true, "userInfo": ["kept": true, "kept.inherited": true], "resolvedUserInfo": ["kept.inherited": true]]
    let insideKept: [String: Any] = ["isDownloaded": true, "userInfo": [String: Any](), "resolvedUserInfo": ["kept.inherited": true]]
    let bare: [String: Any] = ["isDownloaded": false]

    func testEveryActionIsDeclaredWithTheBoardsName() throws {
        let names = Dictionary(uniqueKeysWithValues: try declaredActions().map {
            ($0["NSExtensionFileProviderActionIdentifier"] as! String, $0["NSExtensionFileProviderActionName"] as! String)
        })
        XCTAssertEqual(names, [
            "\(prefix).action.open-in-otterflo": "Open in Otterflo",
            "\(prefix).action.open-in-claude-code": "Open in Claude Code",
            "\(prefix).action.keep-on-this-mac": "Keep on this Mac",
            "\(prefix).action.remove-download": "Remove download",
            "\(prefix).action.copy-link": "Copy Otterflo link",
        ])
        for action in DriveAction.allCases {
            XCTAssertEqual(DriveAction(identifier: action.identifier(prefix: prefix), prefix: prefix), action)
        }
        XCTAssertNil(DriveAction(identifier: NSFileProviderExtensionActionIdentifier("other.action.copy-link"), prefix: prefix))
    }

    func testKeepOnThisMacShowsForItemsNotKeptYet() throws {
        let keep = try rule(.keepOnThisMac)
        XCTAssertTrue(keep.evaluate(with: selection([plain])))
        XCTAssertTrue(keep.evaluate(with: selection([downloaded])))
        XCTAssertTrue(keep.evaluate(with: selection([bare])), "items with no userInfo at all")
        XCTAssertFalse(keep.evaluate(with: selection([kept])))
        XCTAssertFalse(keep.evaluate(with: selection([insideKept])), "a kept folder already keeps it")
        XCTAssertTrue(keep.evaluate(with: selection([kept, plain])))
    }

    func testRemoveDownloadShowsForKeptOrDownloadedItems() throws {
        let remove = try rule(.removeDownload)
        XCTAssertTrue(remove.evaluate(with: selection([kept])))
        XCTAssertTrue(remove.evaluate(with: selection([downloaded])))
        XCTAssertFalse(remove.evaluate(with: selection([plain])), "online-only: nothing to remove")
        XCTAssertFalse(remove.evaluate(with: selection([bare])))
        XCTAssertFalse(remove.evaluate(with: selection([insideKept])), "its folder would download it again")
    }

    func testOpenActionsNeedOneItem() throws {
        for action in [DriveAction.openInOtterflo, .openInClaudeCode] {
            XCTAssertTrue(try rule(action).evaluate(with: selection([plain])))
            XCTAssertFalse(try rule(action).evaluate(with: selection([plain, downloaded])))
        }
        XCTAssertTrue(try rule(.copyLink).evaluate(with: selection([plain, downloaded])))
    }

    func testEveryDecorationIsDeclaredWithItsBadge() throws {
        let ext = try XCTUnwrap(try extensionInfo()["NSExtension"] as? [String: Any])
        let declared = try XCTUnwrap(ext["NSFileProviderDecorations"] as? [[String: Any]])
        var byId: [String: [String: Any]] = [:]
        for entry in declared { byId[entry["Identifier"] as! String] = entry }
        XCTAssertEqual(Set(byId.keys), Set(Decoration.allCases.map { $0.identifier(prefix: prefix).rawValue }))
        let expected: [Decoration: (String, String, String?)] = [
            .conflict: ("Badge", "Conflict", "com.apple.icon-decoration.badge.warning"),
            .conflictLabel: ("Sharing", "Changed here and in Otterflo", nil),
            .syncing: ("Badge", "Syncing", "com.apple.icon-decoration.badge.syncing"),
            .onThisMac: ("Badge", "On this Mac", "com.apple.icon-decoration.badge.checkmark"),
            .keptLabel: ("Sharing", "Kept on this Mac", nil),
            .tasksFolder: ("FolderBadge", "Tasks", "\(prefix).badge.tasks"),
            .projectFolder: ("FolderBadge", "Project", "\(prefix).badge.project"),
            .designFolder: ("FolderBadge", "Design", "\(prefix).badge.design"),
        ]
        for (decoration, (category, label, badge)) in expected {
            let entry = try XCTUnwrap(byId[decoration.identifier(prefix: prefix).rawValue])
            XCTAssertEqual(entry["Category"] as? String, category)
            XCTAssertEqual(entry["Label"] as? String, label)
            XCTAssertEqual(entry["BadgeImageType"] as? String, badge)
        }
    }

    // contracts/desktop.md, "Marks and locks on the drive".
    func testEachFolderGlyphIsABadgeTypeWithItsIcon() throws {
        let types = try XCTUnwrap(try extensionInfo()["UTExportedTypeDeclarations"] as? [[String: Any]])
        let glyphs = Decoration.allCases.compactMap(\.glyph)
        XCTAssertEqual(glyphs, ["tasks", "project", "design"])
        XCTAssertEqual(types.count, glyphs.count, "only the badges: a design is a plain folder, not a package")
        for glyph in glyphs {
            let type = try XCTUnwrap(types.first { $0["UTTypeIdentifier"] as? String == "\(prefix).badge.\(glyph)" }, glyph)
            XCTAssertEqual(type["UTTypeConformsTo"] as? [String], ["com.apple.icon-decoration.badge"])
            let icon = try XCTUnwrap(type["UTTypeIconFile"] as? String)
            XCTAssertEqual(icon, "badge-\(glyph).icns")
            // The extension's target copies every file in Extension/ into its resources.
            XCTAssertTrue(FileManager.default.fileExists(atPath: macos.appendingPathComponent("Extension/\(icon)").path), icon)
        }
        XCTAssertFalse(types.contains { $0["UTTypeIdentifier"] as? String == "com.otterflo.design" })
    }

    /// The sidebar symbol the build setting picks: the otter, or the stand-in SF Symbol (the later line wins).
    func sidebarSymbol() throws -> String {
        let config = try String(contentsOf: macos.appendingPathComponent("Config/Extension.xcconfig"), encoding: .utf8)
        XCTAssertTrue(config.contains("// OTTERFLO_DRIVE_SYMBOL = water.waves") || config.contains("\nOTTERFLO_DRIVE_SYMBOL = water.waves"),
                      "the stand-in is one line away")
        return String(try XCTUnwrap(config.split(separator: "\n").last { $0.hasPrefix("OTTERFLO_DRIVE_SYMBOL = ") }?
            .dropFirst("OTTERFLO_DRIVE_SYMBOL = ".count)))
    }

    func testTheSidebarSymbolIsInTheExtensionsAssetCatalog() throws {
        let icons = try XCTUnwrap(try extensionInfo()["CFBundleIcons"] as? [String: Any])
        let primary = try XCTUnwrap(icons["CFBundlePrimaryIcon"] as? [String: Any])
        XCTAssertEqual(primary["CFBundleSymbolName"] as? String, "$(OTTERFLO_DRIVE_SYMBOL)")
        let symbol = try sidebarSymbol()
        if symbol != "water.waves" {
            let set = macos.appendingPathComponent("Extension/Assets.xcassets/\(symbol).symbolset")
            XCTAssertTrue(FileManager.default.fileExists(atPath: set.appendingPathComponent("Contents.json").path))
            let svg = try String(contentsOf: set.appendingPathComponent("\(symbol).svg"), encoding: .utf8)
            // The sources macOS draws every weight and scale from. Finder asks for the small and large
            // scales, and one it can't make stops Finder.
            for source in ["Ultralight-S", "Regular-S", "Black-S"] {
                XCTAssertTrue(svg.contains("<g id=\"\(source)\""), source)
                XCTAssertTrue(svg.contains("id=\"left-margin-\(source)\"") && svg.contains("id=\"right-margin-\(source)\""), source)
            }
        }
    }

    /// Compiles the extension's asset catalog as Xcode does and draws the sidebar symbol at every
    /// weight and scale. A variant the catalog can't make doesn't fail softly: AppKit stops the
    /// process ("NSImage requested a variant from a symbol that wasn't found in the asset catalog"),
    /// as it stopped Finder, so this run crashes instead of passing.
    func testTheSidebarSymbolDrawsAtEveryWeightAndScale() throws {
        let symbol = try sidebarSymbol()
        try XCTSkipIf(symbol == "water.waves", "Apple's own symbols come in every weight and scale")
        let find = Process()
        find.executableURL = URL(fileURLWithPath: "/usr/bin/xcrun")
        find.arguments = ["--find", "actool"]
        find.standardOutput = FileHandle.nullDevice
        find.standardError = FileHandle.nullDevice
        try find.run()
        find.waitUntilExit()
        try XCTSkipIf(find.terminationStatus != 0, "needs Xcode's actool")

        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("otterflo-symbol-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let bundleURL = folder.appendingPathComponent("Symbol.bundle")
        let resources = bundleURL.appendingPathComponent("Contents/Resources")
        try FileManager.default.createDirectory(at: resources, withIntermediateDirectories: true)
        try PropertyListSerialization.data(fromPropertyList: ["CFBundleIdentifier": "test.otterflo.symbol", "CFBundlePackageType": "BNDL"],
                                           format: .xml, options: 0)
            .write(to: bundleURL.appendingPathComponent("Contents/Info.plist"))
        let actool = Process()
        actool.executableURL = URL(fileURLWithPath: "/usr/bin/xcrun")
        actool.arguments = ["actool", macos.appendingPathComponent("Extension/Assets.xcassets").path, "--compile", resources.path,
                            "--platform", "macosx", "--minimum-deployment-target", "13.0"]
        actool.standardOutput = FileHandle.nullDevice
        try actool.run()
        actool.waitUntilExit()
        XCTAssertEqual(actool.terminationStatus, 0, "actool compiles the catalog")

        let bundle = try XCTUnwrap(Bundle(url: bundleURL))
        let image = try XCTUnwrap(NSImage(symbolName: symbol, bundle: bundle, variableValue: 0), "\(symbol) is in the compiled catalog")
        let weights: [NSFont.Weight] = [.ultraLight, .thin, .light, .regular, .medium, .semibold, .bold, .heavy, .black]
        for scale in [NSImage.SymbolScale.small, .medium, .large] {
            for weight in weights {
                let configured = try XCTUnwrap(image.withSymbolConfiguration(.init(pointSize: 13, weight: weight, scale: scale)))
                XCTAssertNotNil(configured.bestRepresentation(for: NSRect(x: 0, y: 0, width: 16, height: 16), context: nil, hints: nil),
                                "scale \(scale.rawValue), weight \(weight.rawValue)")
            }
        }
    }

    // MARK: Effects

    let drive = sampleDrive()
    let launchPlan = EngineItem(id: "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b", parentId: "team", name: "Launch plan.md", kind: .file, version: "2")

    func testOpenActionsAskTheApp() throws {
        XCTAssertEqual(
            try ActionPlanner.effects(of: .openInOtterflo, items: [launchPlan], rootId: "root", drive: drive),
            [.open(URL(string: "otterflo://open?path=/w/acme/files/launch-plan-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b&user=u7Qm2Kx9&ws=4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b&node=4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b")!)]
        )
        XCTAssertEqual(
            try ActionPlanner.effects(of: .openInClaudeCode, items: [launchPlan], rootId: "root", drive: drive),
            [.open(URL(string: "otterflo://claude-code?user=u7Qm2Kx9&ws=4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b&node=4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b")!)]
        )
    }

    func testCopyLinkCopiesTheWebAddress() throws {
        XCTAssertEqual(
            try ActionPlanner.effects(of: .copyLink, items: [launchPlan], rootId: "root", drive: drive),
            [.copyToPasteboard("http://app.otterflo.localhost:4300/w/acme/files/launch-plan-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b")]
        )
    }

    func testKeepAndRemoveDownload() throws {
        XCTAssertEqual(try ActionPlanner.effects(of: .keepOnThisMac, items: [launchPlan], rootId: "root", drive: drive),
                       [.setKept([launchPlan.id], true)])
        XCTAssertEqual(try ActionPlanner.effects(of: .removeDownload, items: [launchPlan], rootId: "root", drive: drive),
                       [.setKept([launchPlan.id], false), .evict([launchPlan.id])])
        XCTAssertThrowsError(try ActionPlanner.effects(of: .copyLink, items: [], rootId: "root", drive: drive))
    }
}
