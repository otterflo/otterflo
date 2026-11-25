import FileProvider
import UniformTypeIdentifiers
import XCTest
@testable import OtterfloDriveKit

let prefix = "com.otterflo.desktop.drive"

func temporaryDirectory() throws -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("otterflo-drive-tests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

func sampleDrive(engine: String? = "dev") -> DriveRecord {
    DriveRecord(
        domainId: "u7Qm2Kx9.4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b", userId: "u7Qm2Kx9", email: "priya@fernway.example",
        workspaceId: "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b", workspaceName: "Fernway Software", workspaceSlug: "fernway",
        displayName: "Fernway Software", apiUrl: "http://api.otterflo.localhost:4300",
        webUrl: "http://app.otterflo.localhost:4300/", device: "Priya’s Mac", engine: engine
    )
}

func file(_ id: String, parent: String = "team-1", name: String = "notes.md", state: EngineItem.SyncState = .upToDate) -> EngineItem {
    EngineItem(id: id, parentId: parent, name: name, kind: .file, size: 12, version: "3", syncState: state)
}

/// Stands in for NSFileProviderManager, NSWorkspace and NSPasteboard.
final class FakeSystem: DriveSystem, @unchecked Sendable {
    private let lock = NSLock()
    private var _signals = 0
    private var _evicted: [NSFileProviderItemIdentifier] = []
    private var _opened: [URL] = []
    private var _copied: [String] = []
    private var _statuses: [EngineStatus] = []
    var evictFailures = 0

    var signals: Int { lock.withLock { _signals } }
    var evicted: [NSFileProviderItemIdentifier] { lock.withLock { _evicted } }
    var opened: [URL] { lock.withLock { _opened } }
    var copied: [String] { lock.withLock { _copied } }
    var statuses: [EngineStatus] { lock.withLock { _statuses } }

    func signalWorkingSet() async { lock.withLock { _signals += 1 } }
    func evict(_ identifier: NSFileProviderItemIdentifier) async throws {
        let fail: Bool = lock.withLock {
            if evictFailures > 0 { evictFailures -= 1; return true }
            _evicted.append(identifier)
            return false
        }
        if fail { throw NSError(domain: NSFileProviderErrorDomain, code: NSFileProviderError.Code.nonEvictable.rawValue) }
    }
    func open(_ url: URL) { lock.withLock { _opened.append(url) } }
    func copyToPasteboard(_ text: String) { lock.withLock { _copied.append(text) } }
    func writeStatus(_ status: EngineStatus) { lock.withLock { _statuses.append(status) } }
}

/// A folder-backed engine and a core over it, in a fresh temporary directory.
final class Harness {
    let directory: URL
    let engine: DevEngine
    let system = FakeSystem()
    let pins: PinStore
    let core: DriveCore

    init(drive: DriveRecord = sampleDrive()) throws {
        directory = try temporaryDirectory()
        engine = try DevEngine(serverDirectory: directory.appendingPathComponent("server"), device: drive.device)
        pins = PinStore(file: directory.appendingPathComponent("pins.json"), lockFile: directory.appendingPathComponent("pins.lock"))
        core = DriveCore(drive: drive, engine: engine, pins: pins, prefix: prefix, system: system)
    }

    var files: URL { engine.serverDirectory.appendingPathComponent("files") }

    /// Writes a file "in Otterflo".
    func serverWrite(_ path: String, _ text: String) throws {
        let url = files.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: url)
    }

    func serverRead(_ path: String) throws -> String {
        try String(contentsOf: files.appendingPathComponent(path), encoding: .utf8)
    }

    func id(_ path: String) throws -> String {
        guard let id = try engine.id(atPath: path) else { throw XCTSkip("no item at \(path)") }
        return id
    }

    func localFile(_ text: String) throws -> URL {
        let url = directory.appendingPathComponent("local-\(UUID().uuidString)")
        try Data(text.utf8).write(to: url)
        return url
    }

    deinit { try? FileManager.default.removeItem(at: directory) }
}

/// An item template as the system passes one to createItem and modifyItem.
final class Template: NSObject, NSFileProviderItemProtocol {
    var itemIdentifier: NSFileProviderItemIdentifier
    var parentItemIdentifier: NSFileProviderItemIdentifier
    var filename: String
    var contentType: UTType
    var contentModificationDate: Date?

    init(id: String = "new", parent: NSFileProviderItemIdentifier, name: String, type: UTType = .plainText, modified: Date? = nil) {
        itemIdentifier = NSFileProviderItemIdentifier(id)
        parentItemIdentifier = parent
        filename = name
        contentType = type
        contentModificationDate = modified
    }
}

/// Collects what an enumerator reports.
final class EnumerationRecorder: NSObject, NSFileProviderEnumerationObserver, NSFileProviderChangeObserver, @unchecked Sendable {
    var items: [NSFileProviderItemProtocol] = []
    var deleted: [NSFileProviderItemIdentifier] = []
    var nextPage: NSFileProviderPage??
    var anchor: NSFileProviderSyncAnchor?
    var moreComing: Bool?
    var error: Error?
    let done = XCTestExpectation(description: "enumeration finished")

    func didEnumerate(_ updatedItems: [NSFileProviderItemProtocol]) { items += updatedItems }
    func finishEnumerating(upTo nextPage: NSFileProviderPage?) { self.nextPage = .some(nextPage); done.fulfill() }
    func finishEnumeratingWithError(_ error: Error) { self.error = error; done.fulfill() }
    func didUpdate(_ updatedItems: [NSFileProviderItemProtocol]) { items += updatedItems }
    func didDeleteItems(withIdentifiers deletedItemIdentifiers: [NSFileProviderItemIdentifier]) { deleted += deletedItemIdentifiers }
    func finishEnumeratingChanges(upTo anchor: NSFileProviderSyncAnchor, moreComing: Bool) {
        self.anchor = anchor
        self.moreComing = moreComing
        done.fulfill()
    }

    var names: [String] { items.map(\.filename) }
}
