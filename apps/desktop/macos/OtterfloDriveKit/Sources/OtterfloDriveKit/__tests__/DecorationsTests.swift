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
}
