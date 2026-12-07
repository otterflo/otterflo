import Foundation

// Files the app and the extension share in the App Group container. The app's drives module
// (`apps/desktop/src-tauri/src/drives`) writes `drives.json` and reads `status.json`; both sides
// read and write `pins.json` under a lock. Field names and layouts here and in the Rust module
// must agree:
//
//   <App Group>/Drives/drives.json            every drive on this Mac (the app writes it)
//   <App Group>/Drives/<domain id>/pins.json  ids kept on this Mac ("Keep on this Mac")
//   <App Group>/Drives/<domain id>/pins.lock  flock(2) around every read-modify-write of pins.json
//   <App Group>/Drives/<domain id>/status.json the drive's sync state (the extension writes it)
//   <App Group>/Drives/<domain id>/engine/    the sync engine's own state and chunk cache
//   <App Group>/Drives/<domain id>/generated/ the files Otterflo writes for agents at the drive's
//                                             top, and their record (the app writes them;
//                                             `apps/desktop/src-tauri/src/agent_files`)
//   <App Group>/Drives/<domain id>/repos.json the workspace's repo folders, left out of the drive
//                                             for the app's links to their clones (the app writes
//                                             it)

/// One drive: an account and a workspace. The domain's identifier is `<userId>.<workspaceId>`.
public struct DriveRecord: Codable, Equatable, Sendable {
    public var domainId: String
    public var userId: String
    public var email: String
    public var workspaceId: String
    public var workspaceName: String
    public var workspaceSlug: String
    public var displayName: String
    /// The product API, such as `https://api.otterflo.com`.
    public var apiUrl: String
    /// The web app, such as `https://app.otterflo.com`, for "Copy Otterflo link".
    public var webUrl: String
    /// The Mac's name, for device labels and conflict copies ("Alex's Mac").
    public var device: String
    /// `otterflo` (the sync engine) or `dev` (Debug builds only: a local folder stands in for the
    /// server). Missing means `otterflo`.
    public var engine: String?

    public init(
        domainId: String, userId: String, email: String, workspaceId: String, workspaceName: String,
        workspaceSlug: String, displayName: String, apiUrl: String, webUrl: String, device: String,
        engine: String? = nil
    ) {
        self.domainId = domainId
        self.userId = userId
        self.email = email
        self.workspaceId = workspaceId
        self.workspaceName = workspaceName
        self.workspaceSlug = workspaceSlug
        self.displayName = displayName
        self.apiUrl = apiUrl
        self.webUrl = webUrl
        self.device = device
        self.engine = engine
    }
}

public struct DrivesFile: Codable, Equatable, Sendable {
    public var version: Int
    public var drives: [DriveRecord]
    public init(version: Int = 1, drives: [DriveRecord]) {
        self.version = version
        self.drives = drives
    }
}

/// The App Group, the Keychain group and where things live in the container.
public struct SharedContainer: Sendable {
    /// `<Team ID>.com.otterflo.desktop`, from the extension's Info.plist (`OtterfloAppGroup`).
    public let appGroup: String
    public let root: URL

    public init(appGroup: String, root: URL) {
        self.appGroup = appGroup
        self.root = root
    }

    /// The container of the App Group named in this bundle's Info.plist.
    public static func current(bundle: Bundle = .main) -> SharedContainer? {
        guard let group = bundle.object(forInfoDictionaryKey: InfoKeys.appGroup) as? String, !group.isEmpty,
              let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { return nil }
        return SharedContainer(appGroup: group, root: url)
    }

    public var drivesDirectory: URL { root.appendingPathComponent("Drives", isDirectory: true) }
    public var drivesFile: URL { drivesDirectory.appendingPathComponent("drives.json") }
    public func directory(domainId: String) -> URL {
        drivesDirectory.appendingPathComponent(domainId, isDirectory: true)
    }
    public func pinsFile(domainId: String) -> URL { directory(domainId: domainId).appendingPathComponent("pins.json") }
    public func pinsLock(domainId: String) -> URL { directory(domainId: domainId).appendingPathComponent("pins.lock") }
    public func statusFile(domainId: String) -> URL { directory(domainId: domainId).appendingPathComponent("status.json") }
    public func engineDirectory(domainId: String) -> URL {
        directory(domainId: domainId).appendingPathComponent("engine", isDirectory: true)
    }
    public func generatedDirectory(domainId: String) -> URL {
        directory(domainId: domainId).appendingPathComponent("generated", isDirectory: true)
    }
    public func reposFile(domainId: String) -> URL { directory(domainId: domainId).appendingPathComponent("repos.json") }

    public func readDrives() throws -> DrivesFile {
        guard FileManager.default.fileExists(atPath: drivesFile.path) else { return DrivesFile(drives: []) }
        return try JSONDecoder().decode(DrivesFile.self, from: Data(contentsOf: drivesFile))
    }

    public func drive(domainId: String) throws -> DriveRecord? {
        try readDrives().drives.first { $0.domainId == domainId }
    }

    /// Only the app writes this; the dev host does too, standing in for it.
    public func writeDrives(_ file: DrivesFile) throws {
        try FileManager.default.createDirectory(at: drivesDirectory, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(file).write(to: drivesFile, options: .atomic)
    }
}

/// The workspace's repo folders (`/Development/web`), as the app last read them from the product
/// API. Git owns what is in them, so the drive leaves them out and the app puts a link to a clone
/// outside the drive at each one's path (contracts/desktop.md, "Repo folders on a drive").
public struct RepoFoldersFile: Codable, Equatable, Sendable {
    public var version: Int
    public var repos: [String]
    public init(version: Int = 1, repos: [String]) {
        self.version = version
        self.repos = repos
    }

    /// The folders in the file at `url`; none when it is missing or unreadable.
    public static func read(from url: URL) -> [String] {
        guard let data = try? Data(contentsOf: url), let file = try? JSONDecoder().decode(RepoFoldersFile.self, from: data) else { return [] }
        return file.repos
    }
}

/// Keys in the extension's Info.plist, filled in from the build settings.
public enum InfoKeys {
    public static let appGroup = "OtterfloAppGroup"
    public static let keychainGroup = "OtterfloKeychainGroup"
}

/// The Keychain item that holds an account's session token (contracts/desktop.md, "Signing in").
/// The app writes it; the extension only reads it.
public enum SessionKeychainItem {
    /// `kSecAttrService` of every account's item. `kSecAttrAccount` is the account's user id.
    public static let service = "com.otterflo.desktop.session"
}

/// The drive's sync state as the app reads it (`syncStatus()`).
public struct DriveStatusFile: Codable, Equatable, Sendable {
    public var state: EngineStatus.State
    public var pending: Int
    /// How many; `conflictList` has each one.
    public var conflicts: Int
    public var conflictList: [EngineConflict]
    public var message: String?
    public var updatedAt: Date

    public init(status: EngineStatus, updatedAt: Date) {
        state = status.state
        pending = status.pending
        conflicts = status.conflicts.count
        conflictList = status.conflicts
        message = status.message
        self.updatedAt = updatedAt
    }

    public static func write(_ status: EngineStatus, to url: URL, now: Date = Date()) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(DriveStatusFile(status: status, updatedAt: now)).write(to: url, options: .atomic)
    }

    public static func read(from url: URL) throws -> DriveStatusFile {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(DriveStatusFile.self, from: Data(contentsOf: url))
    }
}
