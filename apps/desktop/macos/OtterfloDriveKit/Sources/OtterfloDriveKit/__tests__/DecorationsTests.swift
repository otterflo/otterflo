import XCTest
@testable import OtterfloDriveKit

final class DecorationsTests: XCTestCase {
    func badges(_ state: EngineItem.SyncState, kept: Bool = false, onThisMac: Bool = false) -> [Decoration] {
        BadgeState(syncState: state, isKept: kept, isOnThisMac: onThisMac).decorations
    }

    // Board D12's legend: online-only (Finder's own cloud), On this Mac, Syncing, Conflict.
    func testEachStateGetsItsBadge() {
        XCTAssertEqual(badges(.upToDate), [], "online-only: Finder draws its cloud")
        XCTAssertEqual(badges(.upToDate, onThisMac: true), [.onThisMac])
        XCTAssertEqual(badges(.uploading, onThisMac: true), [.syncing])
        XCTAssertEqual(badges(.downloading), [.syncing])
        XCTAssertEqual(badges(.conflict, onThisMac: true), [.conflict, .conflictLabel])
        XCTAssertEqual(badges(.error("quota")), [])
    }

    func testKeptItemsSayKeptOnThisMac() {
        XCTAssertEqual(badges(.upToDate, kept: true), [.onThisMac, .keptLabel])
        XCTAssertEqual(badges(.upToDate, kept: true, onThisMac: true), [.onThisMac, .keptLabel])
        XCTAssertEqual(badges(.downloading, kept: true), [.syncing, .keptLabel])
        XCTAssertEqual(badges(.error("x"), kept: true), [.keptLabel])
    }

    func testAConflictOutranksEverything() {
        XCTAssertEqual(badges(.conflict, kept: true, onThisMac: true).first, .conflict)
    }

    // contracts/desktop.md, "Marks and locks on the drive".
    func testMarkedFoldersGetTheirGlyphBesideTheirBadges() {
        func glyphs(_ mark: FolderMark, _ state: EngineItem.SyncState = .upToDate) -> [Decoration] {
            BadgeState(syncState: state, isKept: false, isOnThisMac: false, mark: mark).decorations
        }
        XCTAssertEqual(glyphs(.tasks), [.tasksFolder])
        XCTAssertEqual(glyphs(.projects), [.projectFolder])
        XCTAssertEqual(glyphs(.project), [.projectFolder])
        XCTAssertEqual(glyphs(.design), [.designFolder])
        XCTAssertEqual(glyphs(.design, .downloading), [.designFolder, .syncing], "a category of its own")
        XCTAssertEqual(Decoration.tasksFolder.glyph, "tasks")
        XCTAssertEqual(Decoration.projectFolder.glyph, "project")
        XCTAssertEqual(Decoration.designFolder.glyph, "design")
        XCTAssertNil(Decoration.syncing.glyph)
    }
}
