import XCTest
@testable import OtterfloDriveKit

final class PinStoreTests: XCTestCase {
    func testKeepsAndLetsGo() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = PinStore(file: dir.appendingPathComponent("d/pins.json"), lockFile: dir.appendingPathComponent("d/pins.lock"))
        XCTAssertEqual(store.kept(), [])
        XCTAssertEqual(try store.setKept(["b", "a"], true), ["b", "a"])
        XCTAssertEqual(try store.setKept(["a", "c"], true), ["c"], "only what changed")
        XCTAssertTrue(store.isKept("a"))
        XCTAssertEqual(try store.setKept(["a", "z"], false), ["a"])
        XCTAssertEqual(store.kept(), ["b", "c"])
        XCTAssertEqual(try String(contentsOf: store.file, encoding: .utf8), #"{"kept":["b","c"],"version":1}"#)
    }

    func testSeesChangesFromTheApp() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("pins.json")
        let lock = dir.appendingPathComponent("pins.lock")
        let extensionSide = PinStore(file: file, lockFile: lock)
        let appSide = PinStore(file: file, lockFile: lock)
        XCTAssertEqual(extensionSide.kept(), [])
        try appSide.setKept(["root"], true)
        XCTAssertEqual(extensionSide.kept(), ["root"])
        // The format the drives module writes.
        try Data(#"{"version":1,"kept":["n1","n2"]}"#.utf8).write(to: file)
        XCTAssertEqual(extensionSide.kept(), ["n1", "n2"])
    }

    func testManyWritersKeepEveryChange() throws {
        let dir = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("pins.json")
        let lock = dir.appendingPathComponent("pins.lock")
        DispatchQueue.concurrentPerform(iterations: 40) { i in
            _ = try? PinStore(file: file, lockFile: lock).setKept(["n\(i)"], true)
        }
        XCTAssertEqual(PinStore(file: file, lockFile: lock).kept().count, 40)
    }
}
