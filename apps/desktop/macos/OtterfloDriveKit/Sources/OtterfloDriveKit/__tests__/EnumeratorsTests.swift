import FileProvider
import XCTest
@testable import OtterfloDriveKit

final class EnumeratorsTests: XCTestCase {
    var h: Harness!

    override func setUpWithError() throws {
        h = try Harness()
        try h.serverWrite("General/welcome.md", "hi")
        try h.serverWrite("Marketing/launch-plan.md", "plan")
        try h.serverWrite("Marketing/spring-campaign.design/manifest.json", "{}")
    }

    override func tearDown() { h = nil }

    func list(_ folder: String, page: NSFileProviderPage = NSFileProviderPage(NSFileProviderPage.initialPageSortedByName as Data)) async -> EnumerationRecorder {
        let recorder = EnumerationRecorder()
        FolderEnumerator(core: h.core, folderId: folder).enumerateItems(for: recorder, startingAt: page)
        await fulfillment(of: [recorder.done], timeout: 5)
        return recorder
    }

    func changes(since anchor: String) async -> EnumerationRecorder {
        let recorder = EnumerationRecorder()
        WorkingSetEnumerator(core: h.core).enumerateChanges(for: recorder, from: NSFileProviderSyncAnchor(Data(anchor.utf8)))
        await fulfillment(of: [recorder.done], timeout: 5)
        return recorder
    }

    func anchor() async -> String {
        let done = expectation(description: "anchor")
        var value = ""
        WorkingSetEnumerator(core: h.core).currentSyncAnchor { anchor in
            value = String(decoding: anchor?.rawValue ?? Data(), as: UTF8.self)
            done.fulfill()
        }
        await fulfillment(of: [done], timeout: 5)
        return value
    }

    func testListsTeamFoldersThenTheirFiles() async throws {
        let root = await list("root")
        XCTAssertNil(root.error)
        XCTAssertEqual(root.names, ["General", "Marketing"])
        XCTAssertEqual(root.nextPage, .some(nil), "one page")
        let marketing = await list(try h.id("Marketing"))
        XCTAssertEqual(marketing.names, ["launch-plan.md", "spring-campaign.design"])
        // A design is a plain folder with the design glyph (contracts/desktop.md, "Marks and locks on the drive").
        let design = try XCTUnwrap(marketing.items.last as? DriveItem)
        XCTAssertEqual(design.contentType, .folder)
        XCTAssertEqual(design.decorations?.map(\.rawValue), ["\(prefix).designFolder"])
    }

    func testTheWorkingSetListsTheWholeDrive() async throws {
        let recorder = EnumerationRecorder()
        WorkingSetEnumerator(core: h.core).enumerateItems(
            for: recorder, startingAt: NSFileProviderPage(NSFileProviderPage.initialPageSortedByName as Data))
        await fulfillment(of: [recorder.done], timeout: 5)
        XCTAssertEqual(Set(recorder.names), ["General", "welcome.md", "Marketing", "launch-plan.md", "spring-campaign.design", "manifest.json"])
    }

    func testAMissingFolderIsNoSuchItem() async {
        let recorder = await list("missing")
        XCTAssertEqual((recorder.error as NSError?)?.code, NSFileProviderError.Code.noSuchItem.rawValue)
    }

    func testPageTokens() {
        XCTAssertNil(FolderEnumerator.pageToken(NSFileProviderPage(NSFileProviderPage.initialPageSortedByDate as Data)))
        XCTAssertEqual(FolderEnumerator.pageToken(NSFileProviderPage(Data("200".utf8))), "200")
    }

    func testTheWorkingSetReportsChangesInOtterflo() async throws {
        let start = await anchor()
        let nothing = await changes(since: start)
        XCTAssertTrue(nothing.items.isEmpty)
        XCTAssertEqual(nothing.moreComing, false)
        let welcome = try h.id("General/welcome.md")

        try h.serverWrite("Marketing/launch-plan.md", "plan, edited in Otterflo")
        try h.serverWrite("Sales/leads.csv", "name\n")
        try FileManager.default.removeItem(at: h.files.appendingPathComponent("General/welcome.md"))
        let recorder = await changes(since: start)
        XCTAssertNil(recorder.error)
        XCTAssertEqual(Set(recorder.names), ["launch-plan.md", "Sales", "leads.csv"])
        XCTAssertEqual(recorder.deleted.map(\.rawValue), [welcome])
        XCTAssertEqual(recorder.names.firstIndex(of: "Sales")! < recorder.names.firstIndex(of: "leads.csv")!, true, "parents first")
        XCTAssertNotEqual(String(decoding: recorder.anchor?.rawValue ?? Data(), as: UTF8.self), start)
    }

    func testTheWorkingSetReportsBadgeChangesOnThisMac() async throws {
        let start = await anchor()
        let plan = try h.id("Marketing/launch-plan.md")
        try h.pins.setKept([plan], true)
        let recorder = await changes(since: start)
        XCTAssertEqual(recorder.names, ["launch-plan.md"])
        let item = try XCTUnwrap(recorder.items.first as? DriveItem)
        XCTAssertEqual(item.contentPolicy, .downloadEagerlyAndKeepDownloaded)
        XCTAssertTrue(h.core.reports.isEmpty)
    }

    func testAnOldAnchorStartsOver() async {
        let recorder = await changes(since: "999999")
        XCTAssertEqual((recorder.error as NSError?)?.code, NSFileProviderError.Code.syncAnchorExpired.rawValue)
    }
}
