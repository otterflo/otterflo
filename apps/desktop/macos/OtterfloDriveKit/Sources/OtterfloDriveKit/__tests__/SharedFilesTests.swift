import XCTest
@testable import OtterfloDriveKit

final class SharedFilesTests: XCTestCase {
    /// The same document as the drives module's test (apps/desktop/src-tauri/src/drives/shared.rs):
    /// both sides must read what the other writes.
    let drivesJson = """
    {
      "drives": [
        {
          "apiUrl": "https://api.otterflo.com",
          "device": "Priya’s Mac",
          "displayName": "Priya’s sandbox · priya@fernway.example",
          "domainId": "u7Qm2Kx9.0b6f6c1e-2f43-4c55-8d7e-5d1d0c2b9a10",
          "email": "priya@fernway.example",
          "userId": "u7Qm2Kx9",
          "webUrl": "https://app.otterflo.com",
          "workspaceId": "0b6f6c1e-2f43-4c55-8d7e-5d1d0c2b9a10",
          "workspaceName": "Priya’s sandbox",
          "workspaceSlug": "priyas-sandbox"
        }
      ],
      "version": 1
    }
    """

    func testReadsTheAppsDrivesFile() throws {
        let file = try JSONDecoder().decode(DrivesFile.self, from: Data(drivesJson.utf8))
        XCTAssertEqual(file.version, 1)
        XCTAssertEqual(file.drives.first?.displayName, "Priya’s sandbox · priya@fernway.example")
        XCTAssertNil(file.drives.first?.engine, "no engine means the sync engine")
    }

    func testFindsADriveByDomain() throws {
        let root = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: root) }
        let container = SharedContainer(appGroup: "TEAM.com.otterflo.desktop", root: root)
        XCTAssertEqual(try container.readDrives().drives, [], "no file yet")
        try container.writeDrives(DrivesFile(drives: [sampleDrive()]))
        XCTAssertEqual(try container.drive(domainId: sampleDrive().domainId), sampleDrive())
        XCTAssertNil(try container.drive(domainId: "someone.else"))
        XCTAssertEqual(container.pinsFile(domainId: "a.b").path, root.path + "/Drives/a.b/pins.json")
        XCTAssertEqual(container.statusFile(domainId: "a.b").path, root.path + "/Drives/a.b/status.json")
    }

    func testStatusRoundTrips() throws {
        let root = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = root.appendingPathComponent("x/status.json")
        let at = Date(timeIntervalSince1970: 1_795_600_000)
        let conflict = EngineConflict(path: "Sales/pricing-faq.md", copy: "Sales/pricing-faq (Priya’s Mac).md", at: Date(timeIntervalSince1970: 1_795_599_480))
        try DriveStatusFile.write(EngineStatus(state: .syncing, pending: 2, conflicts: [conflict]), to: url, now: at)
        let text = try String(contentsOf: url, encoding: .utf8)
        // What the drives module reads (apps/desktop/src-tauri/src/drives/shared.rs).
        XCTAssertEqual(text, #"{"conflictList":[{"at":"2026-11-25T09:38:00Z","copy":"Sales/pricing-faq (Priya’s Mac).md","path":"Sales/pricing-faq.md"}],"conflicts":1,"pending":2,"state":"syncing","updatedAt":"2026-11-25T09:46:40Z"}"#)
        XCTAssertEqual(try DriveStatusFile.read(from: url).pending, 2)
    }
}
