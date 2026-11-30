import AppKit
import FileProvider
import OtterfloDriveKit

/// Puts a domain's core together from what the app shared: the drive's record in `drives.json`,
/// the account's session token in the Keychain, and the engine.
enum DriveSetup {
    static func makeCore(domain: NSFileProviderDomain, prefix: String) throws -> DriveCore {
        guard let container = SharedContainer.current() else {
            throw EngineError.other("The App Group container is missing: the extension isn't signed with its App Group.")
        }
        let domainId = domain.identifier.rawValue
        guard let drive = try container.drive(domainId: domainId) else {
            // The app removed the drive, or signed the account out.
            throw EngineError.notAuthenticated
        }
        let keychainGroup = Bundle.main.object(forInfoDictionaryKey: InfoKeys.keychainGroup) as? String
        guard let apiUrl = URL(string: drive.apiUrl) else { throw EngineError.other("Bad API address in drives.json") }
        let tokens = StorageTokenClient(
            apiUrl: apiUrl, workspaceId: drive.workspaceId, userId: drive.userId, device: drive.device,
            sessions: KeychainSessionTokens(accessGroup: keychainGroup)
        )
        let engineDirectory = container.engineDirectory(domainId: domainId)
        try FileManager.default.createDirectory(at: engineDirectory, withIntermediateDirectories: true)
        let temporary = try? NSFileProviderManager(for: domain)?.temporaryDirectoryURL()
        // The files Otterflo writes for agents, at the drive's top, read only; the repo folders, read only too.
        let engine = GeneratedEngine(
            inner: try EngineFactory.make(drive: drive, directory: engineDirectory, temporaryDirectory: temporary, tokens: tokens),
            generatedDirectory: container.generatedDirectory(domainId: domainId), reposFile: container.reposFile(domainId: domainId)
        )
        let pins = PinStore(file: container.pinsFile(domainId: domainId), lockFile: container.pinsLock(domainId: domainId))
        let system = SystemServices(domain: domain, statusFile: container.statusFile(domainId: domainId))
        return DriveCore(drive: drive, engine: engine, pins: pins, prefix: prefix, system: system)
    }
}

enum EngineFactory {
    static func make(drive: DriveRecord, directory: URL, temporaryDirectory: URL?, tokens: StorageTokenClient) throws -> SyncEngine {
        #if DEBUG
        if drive.engine == "dev" {
            return try DevEngine(serverDirectory: directory.appendingPathComponent("dev-server", isDirectory: true), device: drive.device)
        }
        #endif
        return try UniFFIEngine(drive: drive, directory: directory, temporaryDirectory: temporaryDirectory, tokens: tokens)
    }
}

/// The system services the core uses.
final class SystemServices: DriveSystem, @unchecked Sendable {
    private let domain: NSFileProviderDomain
    private let statusFile: URL

    init(domain: NSFileProviderDomain, statusFile: URL) {
        self.domain = domain
        self.statusFile = statusFile
    }

    func signalWorkingSet() async {
        do {
            try await NSFileProviderManager(for: domain)?.signalEnumerator(for: .workingSet)
        } catch {
            NSLog("Otterflo drive: signaling the working set failed: %@", String(describing: error))
        }
    }

    func evict(_ identifier: NSFileProviderItemIdentifier) async throws {
        guard let manager = NSFileProviderManager(for: domain) else { throw EngineError.other("no manager") }
        try await manager.evictItem(identifier: identifier)
    }

    func open(_ url: URL) {
        DispatchQueue.main.async { NSWorkspace.shared.open(url) }
    }

    func copyToPasteboard(_ text: String) {
        DispatchQueue.main.async {
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            pasteboard.setString(text, forType: .string)
        }
    }

    func writeStatus(_ status: OtterfloDriveKit.EngineStatus) {
        try? DriveStatusFile.write(status, to: statusFile)
    }
}
