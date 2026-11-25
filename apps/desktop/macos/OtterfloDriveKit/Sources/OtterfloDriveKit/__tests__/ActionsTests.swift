import FileProvider
import XCTest
@testable import OtterfloDriveKit

/// The actions and badges the extension's Info.plist declares, read from the file itself, and what
/// each action does.
final class ActionsTests: XCTestCase {
    /// `Config/Extension-Info.plist`, with the bundle id filled in as Xcode does.
    func extensionInfo() throws -> [String: Any] {
        let config = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Config/Extension-Info.plist")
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

    func testEveryDecorationIsDeclaredWithASystemBadge() throws {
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
        ]
        for (decoration, (category, label, badge)) in expected {
            let entry = try XCTUnwrap(byId[decoration.identifier(prefix: prefix).rawValue])
            XCTAssertEqual(entry["Category"] as? String, category)
            XCTAssertEqual(entry["Label"] as? String, label)
            XCTAssertEqual(entry["BadgeImageType"] as? String, badge)
        }
    }

    func testTheDesignTypeIsAPackage() throws {
        let types = try XCTUnwrap(try extensionInfo()["UTExportedTypeDeclarations"] as? [[String: Any]])
        let design = try XCTUnwrap(types.first { $0["UTTypeIdentifier"] as? String == "com.otterflo.design" })
        XCTAssertTrue((design["UTTypeConformsTo"] as? [String] ?? []).contains("com.apple.package"))
        let tags = design["UTTypeTagSpecification"] as? [String: Any]
        XCTAssertEqual(tags?["public.filename-extension"] as? [String], ["design"])
    }

    // MARK: Effects

    let drive = sampleDrive()
    let launchPlan = EngineItem(id: "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b", parentId: "team", name: "Launch plan.md", kind: .file, version: "2")

    func testOpenActionsAskTheApp() throws {
        XCTAssertEqual(
            try ActionPlanner.effects(of: .openInOtterflo, items: [launchPlan], rootId: "root", drive: drive),
            [.open(URL(string: "otterflo://open?path=/w/fernway/files/launch-plan-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b&user=u7Qm2Kx9&ws=4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b&node=4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b")!)]
        )
        XCTAssertEqual(
            try ActionPlanner.effects(of: .openInClaudeCode, items: [launchPlan], rootId: "root", drive: drive),
            [.open(URL(string: "otterflo://claude-code?user=u7Qm2Kx9&ws=4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b&node=4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b")!)]
        )
    }

    func testCopyLinkCopiesTheWebAddress() throws {
        XCTAssertEqual(
            try ActionPlanner.effects(of: .copyLink, items: [launchPlan], rootId: "root", drive: drive),
            [.copyToPasteboard("http://app.otterflo.localhost:4300/w/fernway/files/launch-plan-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b")]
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
