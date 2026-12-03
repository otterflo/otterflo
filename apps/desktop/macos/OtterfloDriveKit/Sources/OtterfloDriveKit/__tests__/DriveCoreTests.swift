import FileProvider
import UniformTypeIdentifiers
import XCTest
@testable import OtterfloDriveKit

/// The extension's calls end to end over the dev engine: browse, open, edit, conflicts, moves,
/// deletes, files that never sync, and the Finder actions.
final class DriveCoreTests: XCTestCase {
    var h: Harness!

    override func setUpWithError() throws {
        h = try Harness()
        try h.serverWrite("Marketing/launch-plan.md", "# Launch plan\n")
        try h.serverWrite("Marketing/spring-campaign.design/manifest.json", "{}")
        try h.serverWrite("Sales/pricing-faq.md", "# Pricing\n")
    }

    override func tearDown() { h = nil }

    func identifier(_ path: String) throws -> NSFileProviderItemIdentifier {
        NSFileProviderItemIdentifier(try h.id(path))
    }

    func testItemsAndContent() async throws {
        let root = try await h.core.item(for: .rootContainer)
        XCTAssertEqual(root.itemIdentifier, .rootContainer)
        XCTAssertEqual(root.filename, "Acme Software", "named after the workspace")
        let plan = try await h.core.item(for: try identifier("Marketing/launch-plan.md"))
        XCTAssertEqual(plan.filename, "launch-plan.md")
        XCTAssertEqual(plan.parentItemIdentifier, try identifier("Marketing"))
        let marketing = try await h.core.item(for: try identifier("Marketing"))
        XCTAssertEqual(marketing.parentItemIdentifier, .rootContainer)

        let (url, item) = try await h.core.fetchContents(for: plan.itemIdentifier, into: h.directory)
        XCTAssertEqual(try String(contentsOf: url, encoding: .utf8), "# Launch plan\n")
        XCTAssertEqual(item.item.version, plan.item.version)

        do {
            _ = try await h.core.item(for: NSFileProviderItemIdentifier("missing"))
            XCTFail("expected noSuchItem")
        } catch {
            XCTAssertEqual(FileProviderErrors.map(error).code, NSFileProviderError.Code.noSuchItem.rawValue)
        }
    }

    func testCreatesFilesAndFolders() async throws {
        let marketing = try identifier("Marketing")
        let created = try await h.core.create(
            template: Template(parent: marketing, name: "brief.md"), fields: [.contents, .filename],
            contents: try h.localFile("hello"), options: []
        )
        XCTAssertEqual(created.item?.filename, "brief.md")
        XCTAssertEqual(try h.serverRead("Marketing/brief.md"), "hello")

        let folder = try await h.core.create(
            template: Template(parent: marketing, name: "Assets", type: .folder), fields: [.filename], contents: nil, options: []
        )
        XCTAssertEqual(folder.item?.item.kind, .folder)
        var isDirectory: ObjCBool = false
        XCTAssertTrue(FileManager.default.fileExists(atPath: h.files.appendingPathComponent("Marketing/Assets").path, isDirectory: &isDirectory))
        XCTAssertTrue(isDirectory.boolValue)
    }

    func testFilesThatNeverSyncStayOnThisMac() async throws {
        for name in [".DS_Store", "._launch-plan.md", "draft.md.swp", "notes~", ".#notes.md"] {
            do {
                _ = try await h.core.create(template: Template(parent: try identifier("Marketing"), name: name), fields: [.contents],
                                            contents: try h.localFile("x"), options: [])
                XCTFail("\(name) should never sync")
            } catch {
                XCTAssertEqual(FileProviderErrors.map(error).code, NSFileProviderError.Code.excludedFromSync.rawValue, name)
            }
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: h.files.appendingPathComponent("Marketing/.DS_Store").path))
    }

    func testTheLinkAtARepoFoldersPathStaysOnThisMac() async throws {
        _ = h.engine.setRepoFolders(["/Sales/app"])
        for (name, type) in [("app", UTType.folder), ("App", UTType.symbolicLink), ("APP", UTType.plainText)] {
            do {
                _ = try await h.core.create(template: Template(parent: try identifier("Sales"), name: name, type: type), fields: [],
                                            contents: type == .plainText ? try h.localFile("x") : nil, options: [])
                XCTFail("\(name) should stay on this Mac")
            } catch {
                XCTAssertEqual(FileProviderErrors.map(error).code, NSFileProviderError.Code.excludedFromSync.rawValue, name)
            }
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: h.files.appendingPathComponent("Sales/app").path))
        let beside = try await h.core.create(template: Template(parent: try identifier("Sales"), name: "apps.md"), fields: [.contents],
                                             contents: try h.localFile("x"), options: [])
        XCTAssertEqual(beside.item?.filename, "apps.md")
    }

    func testEditsUpload() async throws {
        let plan = try await h.core.item(for: try identifier("Marketing/launch-plan.md"))
        let outcome = try await h.core.modify(item: plan, baseVersion: plan.itemVersion, changedFields: [.contents],
                                              contents: try h.localFile("# Launch plan v2\n"))
        XCTAssertFalse(outcome.shouldFetchContent)
        XCTAssertEqual(try h.serverRead("Marketing/launch-plan.md"), "# Launch plan v2\n")
        XCTAssertNotEqual(outcome.item?.item.version, plan.item.version)
    }

    func testAConflictKeepsBoth() async throws {
        let plan = try await h.core.item(for: try identifier("Sales/pricing-faq.md"))
        // Someone changes it in Otterflo first.
        try h.serverWrite("Sales/pricing-faq.md", "# Pricing (from Otterflo)\n")
        let outcome = try await h.core.modify(item: plan, baseVersion: plan.itemVersion, changedFields: [.contents],
                                              contents: try h.localFile("# Pricing (from this Mac)\n"))
        XCTAssertTrue(outcome.shouldFetchContent, "the item becomes Otterflo's version")
        XCTAssertEqual(outcome.item?.item.syncState, .conflict)
        XCTAssertEqual(outcome.item?.decorations?.first?.rawValue, "\(prefix).conflict")
        XCTAssertEqual(try h.serverRead("Sales/pricing-faq.md"), "# Pricing (from Otterflo)\n")
        XCTAssertEqual(try h.serverRead("Sales/pricing-faq (Alex’s Mac).md"), "# Pricing (from this Mac)\n")
        XCTAssertEqual(h.core.reports.drain(), [try h.id("Sales/pricing-faq (Alex’s Mac).md")], "the copy is reported")
        let status = await h.engine.status()
        XCTAssertEqual(status.conflicts.map(\.path), ["Sales/pricing-faq.md"])
        XCTAssertEqual(status.conflicts.map(\.copy), ["Sales/pricing-faq (Alex’s Mac).md"])
        try h.engine.resolveConflict(id: try h.id("Sales/pricing-faq.md"))
        let resolved = await h.engine.status()
        XCTAssertEqual(resolved.conflicts, [])
    }

    func testAnEditToAFileDeletedInOtterfloComesBack() async throws {
        let plan = try await h.core.item(for: try identifier("Marketing/launch-plan.md"))
        // Deleted in Otterflo while it was being edited here.
        try FileManager.default.removeItem(at: h.files.appendingPathComponent("Marketing/launch-plan.md"))
        do {
            _ = try await h.core.modify(item: plan, baseVersion: plan.itemVersion, changedFields: [.contents],
                                        contents: try h.localFile("# Launch plan, edited here\n"))
            XCTFail("the old item is gone")
        } catch {
            XCTAssertEqual(FileProviderErrors.map(error).code, NSFileProviderError.Code.noSuchItem.rawValue)
        }
        XCTAssertEqual(try h.serverRead("Marketing/launch-plan.md"), "# Launch plan, edited here\n", "the edit is back in Otterflo")
        let back = try h.id("Marketing/launch-plan.md")
        XCTAssertNotEqual(back, plan.item.id, "as a new item")
        XCTAssertEqual(h.core.reports.drain(), [back], "which the working set reports")
        XCTAssertEqual(h.system.signals, 1)
    }

    func testAnEditWhoseFolderIsGoneToStaysOnThisMac() async throws {
        let plan = try await h.core.item(for: try identifier("Marketing/launch-plan.md"))
        try FileManager.default.removeItem(at: h.files.appendingPathComponent("Marketing"))
        do {
            _ = try await h.core.modify(item: plan, baseVersion: plan.itemVersion, changedFields: [.contents],
                                        contents: try h.localFile("edited"))
            XCTFail("expected an error")
        } catch {
            XCTAssertEqual(FileProviderErrors.map(error).code, NSFileProviderError.Code.cannotSynchronize.rawValue,
                           "retryable: the system keeps the file and its edit")
        }
    }

    func testRenamesAndMoves() async throws {
        let plan = try await h.core.item(for: try identifier("Marketing/launch-plan.md"))
        let renamed = Template(id: plan.item.id, parent: try identifier("Sales"), name: "plan.md")
        let outcome = try await h.core.modify(item: renamed, baseVersion: plan.itemVersion,
                                              changedFields: [.filename, .parentItemIdentifier], contents: nil)
        XCTAssertEqual(outcome.item?.filename, "plan.md")
        XCTAssertEqual(outcome.item?.item.id, plan.item.id, "the id stays")
        XCTAssertEqual(try h.serverRead("Sales/plan.md"), "# Launch plan\n")
    }

    func testOnlyLocalFieldsChangeNothing() async throws {
        let plan = try await h.core.item(for: try identifier("Marketing/launch-plan.md"))
        let outcome = try await h.core.modify(item: plan, baseVersion: plan.itemVersion, changedFields: [.tagData, .lastUsedDate], contents: nil)
        XCTAssertEqual(outcome.item?.item.version, plan.item.version)
        XCTAssertEqual(outcome.stillPending, [])
    }

    func testDeletesAreSoftAndTeamFoldersStay() async throws {
        let plan = try await h.core.item(for: try identifier("Marketing/launch-plan.md"))
        try await h.core.delete(identifier: plan.itemIdentifier, baseVersion: plan.itemVersion)
        XCTAssertFalse(FileManager.default.fileExists(atPath: h.files.appendingPathComponent("Marketing/launch-plan.md").path))
        let trashed = try FileManager.default.contentsOfDirectory(atPath: h.engine.serverDirectory.appendingPathComponent("trash").path)
        XCTAssertEqual(trashed.count, 1, "restorable")

        let team = try await h.core.item(for: try identifier("Sales"))
        do {
            try await h.core.delete(identifier: team.itemIdentifier, baseVersion: team.itemVersion)
            XCTFail("team folders are removed in Otterflo")
        } catch {
            XCTAssertEqual((error as NSError).code, NSFileProviderError.Code.deletionRejected.rawValue)
        }
    }

    // contracts/desktop.md, "Marks and locks on the drive".
    func testFoldersAreMarkedByWhatTheyHold() async throws {
        try h.serverWrite("Marketing/Social posts/design.json", "{}")
        try h.serverWrite("Marketing/tasks/MKT-1 Draft.md", "---\ntitle: Draft\n---\n")
        try h.serverWrite("Marketing/projects/Launch/project.md", "---\nname: Launch\n---\n")
        try h.serverWrite("Marketing/projects/Launch/tasks/MKT-2 Plan.md", "---\ntitle: Plan\n---\n")
        let expected: [String: FolderMark?] = [
            "Marketing/Social posts": .design, "Marketing/spring-campaign.design": .design, "Marketing/tasks": .tasks,
            "Marketing/projects": .projects, "Marketing/projects/Launch": .project,
            "Marketing/projects/Launch/tasks": .tasks, "Marketing": nil,
        ]
        for (path, mark) in expected {
            let folder = try await h.core.item(for: try identifier(path))
            XCTAssertEqual(folder.item.mark, mark, path)
        }
        let social = try await h.core.item(for: try identifier("Marketing/Social posts"))
        XCTAssertEqual(social.decorations?.map(\.rawValue), ["\(prefix).designFolder"])
        XCTAssertTrue(social.capabilities.contains(.allowsDeleting), "a design goes as a whole")

        // A design.json that arrives reports its folder again, with the glyph.
        try h.serverWrite("Sales/Deck/notes.md", "notes")
        let cursor = try await h.engine.currentCursor()
        try h.serverWrite("Sales/Deck/design.json", "{}")
        let changes = try await h.engine.changes(since: cursor)
        let deckId = try h.id("Sales/Deck")
        let deck = try XCTUnwrap(changes.updated.first { $0.id == deckId })
        XCTAssertEqual(deck.mark, .design)
    }

    func testOtterflosOwnItemsArePutBack() async throws {
        try h.serverWrite("Marketing/Social posts/design.json", "{}")
        try h.serverWrite("Marketing/Social posts/index.html", "<html></html>")
        try h.serverWrite("Marketing/Social posts/artboards/post.html", "<div></div>")
        try h.serverWrite("Marketing/tasks/MKT-1 Draft.md", "---\ntitle: Draft\n---\n")

        let manifest = try await h.core.item(for: try identifier("Marketing/Social posts/design.json"))
        XCTAssertEqual(manifest.item.lock, .otterflosFile)
        XCTAssertEqual(manifest.capabilities, [.allowsReading])
        let index = try await h.core.item(for: try identifier("Marketing/Social posts/index.html"))
        XCTAssertEqual(index.capabilities, [.allowsReading])
        let artboard = try await h.core.item(for: try identifier("Marketing/Social posts/artboards/post.html"))
        XCTAssertNil(artboard.item.lock)
        XCTAssertTrue(artboard.capabilities.contains(.allowsWriting), "artboards stay editable")

        // A change that still reaches the extension is put back; nothing reaches Otterflo.
        let edited = try await h.core.modify(item: manifest, baseVersion: manifest.itemVersion, changedFields: [.contents],
                                             contents: try h.localFile("{\"broken\":"))
        XCTAssertTrue(edited.shouldFetchContent, "the system fetches Otterflo's version again")
        XCTAssertEqual(try h.serverRead("Marketing/Social posts/design.json"), "{}")
        let renamed = Template(id: manifest.item.id, parent: manifest.parentItemIdentifier, name: "old.json")
        let outcome = try await h.core.modify(item: renamed, baseVersion: manifest.itemVersion, changedFields: [.filename], contents: nil)
        XCTAssertEqual(outcome.item?.filename, "design.json")
        do {
            try await h.core.delete(identifier: manifest.itemIdentifier, baseVersion: manifest.itemVersion)
            XCTFail("a design's own file stays")
        } catch {
            XCTAssertEqual(FileProviderErrors.map(error).code, NSFileProviderError.Code.deletionRejected.rawValue)
        }

        // The team's tasks folder takes new files, and stays where it is.
        let tasks = try await h.core.item(for: try identifier("Marketing/tasks"))
        XCTAssertEqual(tasks.item.lock, .fixedFolder)
        XCTAssertEqual(tasks.capabilities, [.allowsReading, .allowsContentEnumerating, .allowsWriting])
        let moved = Template(id: tasks.item.id, parent: try identifier("Sales"), name: "todo")
        let back = try await h.core.modify(item: moved, baseVersion: tasks.itemVersion, changedFields: [.filename, .parentItemIdentifier],
                                           contents: nil)
        XCTAssertEqual(back.item?.filename, "tasks")
        XCTAssertEqual(back.item?.parentItemIdentifier, try identifier("Marketing"))
        do {
            try await h.core.delete(identifier: tasks.itemIdentifier, baseVersion: tasks.itemVersion)
            XCTFail("the team's tasks folder stays")
        } catch {
            XCTAssertEqual(FileProviderErrors.map(error).code, NSFileProviderError.Code.deletionRejected.rawValue)
        }
        let task = try await h.core.item(for: try identifier("Marketing/tasks/MKT-1 Draft.md"))
        XCTAssertTrue(task.capabilities.contains(.allowsDeleting), "a task is the person's")

        // A design goes as a whole, its own files with it.
        let social = try await h.core.item(for: try identifier("Marketing/Social posts"))
        try await h.core.delete(identifier: social.itemIdentifier, baseVersion: social.itemVersion)
        XCTAssertFalse(FileManager.default.fileExists(atPath: h.files.appendingPathComponent("Marketing/Social posts").path))
    }

    func testKeepOnThisMacThenRemoveDownload() async throws {
        let marketing = try identifier("Marketing")
        try await h.core.perform(action: .keepOnThisMac, on: [marketing])
        XCTAssertTrue(h.pins.isKept(marketing.rawValue))
        XCTAssertEqual(h.system.signals, 1, "the system learns the new policy")
        let keptItem = try await h.core.item(for: marketing)
        XCTAssertEqual(keptItem.contentPolicy, .downloadEagerlyAndKeepDownloaded)

        h.system.evictFailures = 1
        try await h.core.perform(action: .removeDownload, on: [marketing])
        XCTAssertFalse(h.pins.isKept(marketing.rawValue))
        XCTAssertEqual(h.system.evicted, [marketing], "tried again once the policy changed")
        let released = try await h.core.item(for: marketing)
        XCTAssertEqual(released.contentPolicy, .inherited)
    }

    func testOpenAndCopyLink() async throws {
        let plan = try identifier("Marketing/launch-plan.md")
        try await h.core.perform(action: .openInOtterflo, on: [plan])
        try await h.core.perform(action: .openInClaudeCode, on: [plan])
        try await h.core.perform(action: .copyLink, on: [plan])
        XCTAssertEqual(h.system.opened.map(\.host), ["open", "claude-code"])
        XCTAssertEqual(h.system.copied, ["http://app.otterflo.localhost:4300/w/acme/files/launch-plan-\(Links.compactId(plan.rawValue))"])
        try await h.core.perform(action: .copyLink, on: [.rootContainer])
        XCTAssertEqual(h.system.copied.last, "http://app.otterflo.localhost:4300/w/acme")
    }

    func testMaterializedItemsGetTheirBadge() async throws {
        let plan = try identifier("Marketing/launch-plan.md")
        h.core.materializedItemsChanged(to: [plan, .rootContainer])
        XCTAssertEqual(Set(h.core.reports.drain()), [plan.rawValue, "root"])
        XCTAssertTrue(h.core.materialized.contains(plan.rawValue))
        let file = try await h.core.item(for: plan)
        XCTAssertEqual(file.decorations?.map(\.rawValue), ["\(prefix).onThisMac"])
        let listed = try await h.core.item(for: .rootContainer)
        XCTAssertEqual(listed.decorations?.map(\.rawValue), [], "a listed folder's files may still be online-only")
        h.core.materializedItemsChanged(to: [plan, .rootContainer])
        XCTAssertTrue(h.core.reports.isEmpty, "nothing changed")
    }

    func testKeepingTheWholeDrive() async throws {
        // The app keeps a drive by its root's File Provider identifier, not its node id.
        try PinStore(file: h.pins.file, lockFile: h.pins.lockFile).setKept([NSFileProviderItemIdentifier.rootContainer.rawValue], true)
        h.core.collectKeptChanges()
        XCTAssertEqual(h.core.reports.drain(), ["root"])
        let root = try await h.core.item(for: .rootContainer)
        XCTAssertEqual(root.contentPolicy, .downloadEagerlyAndKeepDownloaded)
        try await h.core.perform(action: .removeDownload, on: [.rootContainer])
        XCTAssertEqual(h.pins.kept(), [])
    }

    func testKeepingFromTheAppIsNoticed() throws {
        let sales = try h.id("Sales")
        try PinStore(file: h.pins.file, lockFile: h.pins.lockFile).setKept([sales], true)
        h.core.collectKeptChanges()
        XCTAssertEqual(h.core.reports.drain(), [sales])
    }

    func testAChangeInOtterfloSignalsTheSystemAndRefreshesTheStatus() async throws {
        h.core.startFeed()
        defer { h.core.stop() }
        try await Task.sleep(nanoseconds: 1_500_000_000)
        let before = h.system.signals
        try h.serverWrite("Sales/pricing-faq.md", "# Pricing, changed in Otterflo\n")
        for _ in 0..<30 where h.system.signals == before { try await Task.sleep(nanoseconds: 100_000_000) }
        XCTAssertGreaterThan(h.system.signals, before, "the feed reached the core with nothing else holding its relay")
        XCTAssertFalse(h.system.statuses.isEmpty)
    }

    func testStatusIsWritten() async throws {
        await h.core.refreshStatus()
        XCTAssertEqual(h.system.statuses.last, EngineStatus(state: .upToDate, pending: 0, conflicts: []))
    }
}
