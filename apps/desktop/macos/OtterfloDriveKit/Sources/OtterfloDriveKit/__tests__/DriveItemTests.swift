import FileProvider
import UniformTypeIdentifiers
import XCTest
@testable import OtterfloDriveKit

final class DriveItemTests: XCTestCase {
    let ids = ItemIdentifiers(rootId: "root")

    func item(_ engine: EngineItem, kept: Bool = false, onThisMac: Bool = false) -> DriveItem {
        DriveItem(engine, ids: ids, isKept: kept, isOnThisMac: onThisMac, decorationPrefix: prefix)
    }

    func testTheRootIsTheRootContainer() {
        XCTAssertEqual(ids.fileProvider("root"), .rootContainer)
        XCTAssertEqual(ids.engine(.rootContainer), "root")
        XCTAssertNil(ids.engine(.trashContainer))
        XCTAssertNil(ids.engine(.workingSet))
        XCTAssertEqual(ids.engine(NSFileProviderItemIdentifier("n1")), "n1")

        let root = item(EngineItem(id: "root", parentId: nil, name: "Acme Software", kind: .folder, version: "1"))
        XCTAssertEqual(root.itemIdentifier, .rootContainer)
        XCTAssertEqual(root.parentItemIdentifier, .rootContainer)
        XCTAssertEqual(root.contentType, .folder)
        XCTAssertEqual(root.contentPolicy, .downloadLazily)
        XCTAssertEqual(root.filename, "Acme Software", "the system refuses a root without a name")
    }

    func testParentsMapToTheRootContainer() {
        let team = item(EngineItem(id: "team", parentId: "root", name: "Marketing", kind: .folder, version: "4"))
        XCTAssertEqual(team.parentItemIdentifier, .rootContainer)
        XCTAssertEqual(team.itemIdentifier.rawValue, "team")
        let child = item(file("n1", parent: "team"))
        XCTAssertEqual(child.parentItemIdentifier.rawValue, "team")
    }

    func testContentTypes() {
        // A design is a plain folder, marked by its design.json (contracts/desktop.md, "Marks and locks on the drive").
        let design = item(EngineItem(id: "d", parentId: "team", name: "spring-campaign.design", kind: .folder, version: "1"))
        XCTAssertEqual(design.contentType, .folder)
        XCTAssertFalse(design.contentType.conforms(to: .package))
        XCTAssertEqual(item(file("m", name: "launch-plan.md")).contentType, UTType(filenameExtension: "md"))
        XCTAssertEqual(item(file("c", name: "leads.csv")).contentType, .commaSeparatedText)
        XCTAssertEqual(item(file("x", name: "Makefile")).contentType, .data)
        XCTAssertEqual(item(EngineItem(id: "f", parentId: "team", name: "Brand assets", kind: .folder, version: "1")).contentType, .folder)
    }

    func testCapabilities() {
        let root = item(EngineItem(id: "root", parentId: nil, name: "", kind: .folder, version: "1"))
        XCTAssertEqual(root.capabilities, [.allowsReading, .allowsContentEnumerating])

        // Team folders take new files but are named, moved and removed in Otterflo only.
        let team = item(EngineItem(id: "team", parentId: "root", name: "Sales", kind: .folder, version: "1"))
        XCTAssertEqual(team.capabilities, [.allowsReading, .allowsContentEnumerating, .allowsWriting])

        let doc = item(file("n1", parent: "team"))
        XCTAssertEqual(doc.capabilities, [.allowsReading, .allowsWriting, .allowsRenaming, .allowsReparenting, .allowsDeleting])

        var readOnly = file("n2", parent: "team")
        readOnly.canWrite = false
        XCTAssertEqual(item(readOnly).capabilities, [.allowsReading])
    }

    func testTheEnginesCapabilitiesWin() {
        var doc = file("n1", parent: "team")
        doc.capabilities = EngineCapabilities(read: true, write: true, rename: false, reparent: false, delete: false, addChildren: false)
        XCTAssertEqual(item(doc).capabilities, [.allowsReading, .allowsWriting])
        let team = EngineItem(id: "team", parentId: "root", name: "Sales", kind: .folder, version: "1",
                              capabilities: EngineCapabilities(read: true, write: false, rename: false, reparent: false, delete: false, addChildren: true))
        XCTAssertEqual(item(team).capabilities, [.allowsReading, .allowsContentEnumerating, .allowsWriting])
        let readOnly = EngineItem(id: "f", parentId: "team", name: "Archive", kind: .folder, version: "1",
                                  capabilities: EngineCapabilities(read: true, write: false, rename: false, reparent: false, delete: false, addChildren: false))
        XCTAssertEqual(item(readOnly).capabilities, [.allowsReading, .allowsContentEnumerating])
    }

    func testVersionsSizesAndDates() {
        let modified = Date(timeIntervalSince1970: 1_795_600_000)
        var engine = file("n1")
        engine.metadataVersion = "7"
        engine.modified = modified
        engine.lastEditor = "Alex Morgan"
        let doc = item(engine)
        XCTAssertEqual(doc.itemVersion.contentVersion, Data("3".utf8))
        XCTAssertEqual(doc.itemVersion.metadataVersion, Data("7".utf8))
        XCTAssertEqual(doc.documentSize, 12)
        XCTAssertEqual(doc.contentModificationDate, modified)
        XCTAssertEqual(doc.creationDate, modified, "no creation date: its last change, not 1970")
        XCTAssertEqual(doc.mostRecentEditorNameComponents?.givenName, "Alex")
        XCTAssertEqual(doc.mostRecentEditorNameComponents?.familyName, "Morgan")
        let folder = item(EngineItem(id: "f", parentId: "team", name: "Tasks", kind: .folder, version: "2", childCount: 4))
        XCTAssertNil(folder.documentSize)
        XCTAssertEqual(folder.childItemCount, 4)
    }

    func testKeepOnThisMacSetsThePolicyAndTheRuleKeys() {
        let kept = item(file("n1"), kept: true)
        XCTAssertEqual(kept.contentPolicy, .downloadEagerlyAndKeepDownloaded)
        XCTAssertEqual(kept.userInfo?["kept"] as? Bool, true)
        XCTAssertEqual(kept.userInfo?["kept.inherited"] as? Bool, true)

        let notKept = item(file("n1"))
        XCTAssertEqual(notKept.contentPolicy, .inherited)
        XCTAssertNil(notKept.userInfo?["kept"])

        let keptRoot = item(EngineItem(id: "root", parentId: nil, name: "", kind: .folder, version: "1"), kept: true)
        XCTAssertEqual(keptRoot.contentPolicy, .downloadEagerlyAndKeepDownloaded)
    }

    func testMarkedFoldersShowTheirGlyph() {
        let design = item(EngineItem(id: "d", parentId: "team", name: "Social posts", kind: .folder, version: "1", mark: .design))
        XCTAssertEqual(design.decorations?.map(\.rawValue), ["\(prefix).designFolder"])
        let tasks = item(EngineItem(id: "t", parentId: "team", name: "tasks", kind: .folder, version: "1", mark: .tasks), kept: true)
        XCTAssertEqual(tasks.decorations?.map(\.rawValue), ["\(prefix).tasksFolder", "\(prefix).onThisMac", "\(prefix).keptLabel"])
        var file = file("n1")
        file.mark = .design
        XCTAssertEqual(item(file).decorations?.map(\.rawValue), [], "only folders take a glyph")
    }

    func testDecorationsAreNamedAfterTheExtension() {
        let conflict = item(file("n1", state: .conflict))
        XCTAssertEqual(conflict.decorations?.map(\.rawValue), ["\(prefix).conflict", "\(prefix).conflictLabel"])
        XCTAssertEqual(item(file("n1"), onThisMac: true).decorations?.map(\.rawValue), ["\(prefix).onThisMac"])
        XCTAssertEqual(item(file("n1")).decorations?.map(\.rawValue), [])
    }
}
