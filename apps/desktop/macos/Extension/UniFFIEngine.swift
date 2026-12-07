import FileProvider
import OtterfloDriveKit

// The sync engine (crates/otterflo-sync, `DriveEngine`) as the extension's `SyncEngine`. Its Swift
// bindings are generated into Generated/ (scripts/build-extension.sh runs the crate's
// swift-bindings.sh) and compiled into this target, so names such as `EngineStatus` and
// `StorageToken` here are the engine's; OtterfloDriveKit's are written out in full.

final class UniFFIEngine: SyncEngine, @unchecked Sendable {
    let rootId: String
    private let engine: DriveEngine
    private let credentials: CredentialsBridge
    private let lock = NSLock()
    private var feedStatus: FeedStatus = .stopped
    private var conflicted: Set<String> = []
    private var relay: FeedRelayBridge?

    init(drive: DriveRecord, directory: URL, temporaryDirectory: URL?, tokens: StorageTokenClient) throws {
        rootId = rootItemId()
        let credentials = CredentialsBridge(tokens: tokens)
        self.credentials = credentials
        let config = EngineConfig(
            workspaceId: drive.workspaceId, stateDir: directory.path, tempDir: temporaryDirectory?.path,
            deviceName: drive.device, cacheMaxBytes: nil, displayName: drive.workspaceName
        )
        engine = try Self.mapping { try DriveEngine(config: config, credentials: credentials) }
        refreshConflicts()
    }

    // MARK: Items

    func item(id: String) async throws -> EngineItem {
        if id == rootId { return map(engine.rootItem()) }
        return map(try await Self.mapping { try await engine.item(id: id) })
    }

    func children(of parentId: String, page: String?) async throws -> EnginePage {
        let result = try await Self.mapping { try await engine.enumerateItems(containerId: parentId, page: page) }
        return EnginePage(items: result.items.map(map), next: result.nextPage)
    }

    func workingSet(page: String?) async throws -> EnginePage {
        let result = try await Self.mapping { try await engine.enumerateWorkingSet(page: page) }
        return EnginePage(items: result.items.map(map), next: result.nextPage)
    }

    func currentCursor() async throws -> String {
        try await Self.mapping { try await engine.currentAnchor() }
    }

    func changes(since cursor: String) async throws -> EngineChanges {
        let set = try await Self.mapping { try await engine.enumerateChanges(anchor: cursor) }
        return EngineChanges(updated: set.updated.map(map), deleted: set.deleted, cursor: set.anchor, hasMore: set.moreComing)
    }

    // MARK: Content and changes

    /// The engine downloads into its temporary folder; the file moves to where the system wants it.
    func download(id: String, to destination: URL, progress: EngineProgress?) async throws -> EngineItem {
        let fetched = try await Self.mapping { try await engine.fetchContents(id: id, version: nil, progress: ProgressBridge.make(progress)) }
        try? FileManager.default.removeItem(at: destination)
        try FileManager.default.moveItem(at: URL(fileURLWithPath: fetched.path), to: destination)
        return map(fetched.item)
    }

    func create(parentId: String, name: String, kind: EngineItem.Kind, contents: URL?, modified: Date?,
                progress: EngineProgress?) async throws -> EngineWriteResult {
        let outcome = try await Self.mapping {
            try await engine.createItem(
                parentId: parentId, name: name, kind: kind == .folder ? .folder : .file, contentsPath: contents?.path,
                agent: nil, progress: ProgressBridge.make(progress)
            )
        }
        return written(outcome)
    }

    func modify(id: String, baseVersion: EngineVersion, change: EngineChange, progress: EngineProgress?) async throws -> EngineWriteResult {
        let outcome = try await Self.mapping {
            try await engine.modifyItem(
                id: id, baseVersion: ItemVersion(content: baseVersion.content, metadata: baseVersion.metadata),
                changes: ItemChanges(name: change.newName, parentId: change.newParentId, contentsPath: change.contents?.path),
                agent: nil, progress: ProgressBridge.make(progress)
            )
        }
        return written(outcome)
    }

    func delete(id: String, baseVersion: EngineVersion) async throws {
        try await Self.mapping {
            try await engine.deleteItem(id: id, baseVersion: ItemVersion(content: baseVersion.content, metadata: baseVersion.metadata))
        }
    }

    func isNeverSynced(parentId: String, name: String) async -> Bool {
        engine.neverSyncs(parentId: parentId, name: name)
    }

    func setRepoFolders(_ paths: [String]) -> Bool {
        engine.setRepoFolders(paths: paths)
    }

    /// On a conflict the other item of the pair is reported too: the copy after a modify, or the
    /// original after a create whose outcome is the copy.
    private func written(_ outcome: WriteOutcome) -> EngineWriteResult {
        var other: String?
        if let conflict = outcome.conflict {
            _ = lock.withLock { conflicted.insert(conflict.itemId) }
            other = conflict.copyId == outcome.item.id ? conflict.itemId : conflict.copyId
        }
        return EngineWriteResult(item: map(outcome.item), refetchContent: outcome.shouldFetchContent, conflictCopyId: other)
    }

    // MARK: Feed and status

    func startFeed(listener: EngineFeedListener) {
        let relay = FeedRelayBridge(listener: listener, engine: self)
        lock.withLock { self.relay = relay }
        engine.startFeed(listener: relay)
    }

    func stopFeed() {
        engine.stopFeed()
        lock.withLock { relay = nil }
    }

    fileprivate func feedChanged(to status: FeedStatus) {
        lock.withLock { feedStatus = status }
    }

    fileprivate func refreshConflicts() {
        let ids = Set(((try? engine.conflicts()) ?? []).map(\.itemId))
        lock.withLock { conflicted = ids }
    }

    func status() async -> OtterfloDriveKit.EngineStatus {
        let conflicts = (try? engine.conflicts()) ?? []
        lock.withLock { conflicted = Set(conflicts.map(\.itemId)) }
        let list = conflicts.map {
            EngineConflict(path: Self.relative($0.itemPath), copy: Self.relative($0.copyPath),
                           at: Date(timeIntervalSince1970: TimeInterval($0.atMs) / 1000))
        }
        let (feed, signedOut) = lock.withLock { (feedStatus, credentials.signedOut) }
        let state: OtterfloDriveKit.EngineStatus.State
        if signedOut {
            state = .signedOut
        } else {
            switch feed {
            case .live, .stopped: state = .upToDate
            case .connecting: state = .syncing
            case .offline: state = .offline
            }
        }
        var message: String?
        if case .offline(let text) = feed { message = text }
        return OtterfloDriveKit.EngineStatus(state: state, pending: 0, conflicts: list, message: message)
    }

    // MARK: Mapping

    private func map(_ item: SyncItem) -> EngineItem {
        let isConflicted = lock.withLock { conflicted.contains(item.id) }
        let caps = item.capabilities
        return EngineItem(
            id: item.id, parentId: item.id == rootId ? nil : item.parentId, name: item.name,
            kind: item.kind == .folder ? .folder : .file, size: item.kind == .file ? Int64(item.size) : nil,
            version: item.version.content, metadataVersion: item.version.metadata,
            created: item.createdAtMs.map { Date(timeIntervalSince1970: TimeInterval($0) / 1000) },
            modified: item.updatedAtMs.map { Date(timeIntervalSince1970: TimeInterval($0) / 1000) },
            syncState: isConflicted ? .conflict : .upToDate, canWrite: caps.write || caps.addChildren,
            capabilities: EngineCapabilities(
                read: caps.read, write: caps.write, rename: caps.rename, reparent: caps.reparent, delete: caps.delete,
                addChildren: caps.addChildren
            ),
            lastEditor: Self.editor(item), mark: item.mark.map(Self.map), lock: item.lock.map(Self.map)
        )
    }

    /// The engine's marks and locks (contracts/desktop.md, "Marks and locks on the drive").
    static func map(_ mark: FolderMark) -> OtterfloDriveKit.FolderMark {
        switch mark {
        case .tasks: return .tasks
        case .projects: return .projects
        case .project: return .project
        case .design: return .design
        }
    }

    static func map(_ lock: ItemLock) -> OtterfloDriveKit.ItemLock {
        switch lock {
        case .otterflosFile: return .otterflosFile
        case .fixedFolder: return .fixedFolder
        }
    }

    /// "Alex Morgan", or "Claude Code for Alex Morgan".
    static func editor(_ item: SyncItem) -> String? {
        guard let person = item.updatedBy else { return item.updatedByAgent }
        guard let agent = item.updatedByAgent else { return person }
        return "\(agent) for \(person)"
    }

    /// `/Sales/pricing-faq.md` → `Sales/pricing-faq.md`, relative to the drive's folder.
    static func relative(_ path: String) -> String {
        String(path.drop { $0 == "/" })
    }

    /// The engine's errors as the extension's (crates/otterflo-sync/README.md, "Errors").
    static func mapping<T>(_ body: () async throws -> T) async throws -> T {
        do { return try await body() } catch let error as SyncError { throw map(error) }
    }

    static func mapping<T>(_ body: () throws -> T) throws -> T {
        do { return try body() } catch let error as SyncError { throw map(error) }
    }

    static func map(_ error: SyncError) -> EngineError {
        switch error {
        case .NotSignedIn: return .notAuthenticated
        case .Offline: return .offline
        case .NotFound: return .notFound
        case .NotPermitted: return .forbidden
        case .NameTaken: return .nameCollision
        case .NeverSynced: return .neverSynced
        case .DeletionRejected: return .deletionRejected
        case .AnchorExpired: return .cursorExpired
        case .Canceled: return .canceled
        case .TooLarge: return .quotaExceeded
        case .Invalid(let message), .Local(let message): return .other(message)
        case .Server(_, _, let message): return .other(message)
        }
    }
}

/// The engine's byte counts, passed on to the core's reporter.
private final class ProgressBridge: ProgressListener, @unchecked Sendable {
    private let report: EngineProgress
    private init(_ report: @escaping EngineProgress) { self.report = report }

    static func make(_ report: EngineProgress?) -> ProgressListener? { report.map(ProgressBridge.init) }

    func progress(completed: UInt64, total: UInt64) -> Bool {
        report(Int64(clamping: completed), Int64(clamping: total))
    }
}

/// The engine's feed, relayed to the core: `changesAvailable` becomes
/// `signalEnumerator(for: .workingSet)` there.
private final class FeedRelayBridge: ChangeListener, @unchecked Sendable {
    /// Held strongly: nothing else owns the core's relay (it holds the core weakly, so no cycle).
    private let listener: EngineFeedListener
    private weak var engine: UniFFIEngine?

    init(listener: EngineFeedListener, engine: UniFFIEngine) {
        self.listener = listener
        self.engine = engine
    }

    func changesAvailable() {
        engine?.refreshConflicts()
        listener.engineDidChange()
    }

    func feedStatus(status: FeedStatus) {
        engine?.feedChanged(to: status)
        listener.engineDidChange()
    }
}

/// Storage tokens and move tickets for the engine, minted with the account's session token.
private final class CredentialsBridge: Credentials, @unchecked Sendable {
    private let tokens: StorageTokenClient
    private let lock = NSLock()
    private var _signedOut = false
    var signedOut: Bool { lock.withLock { _signedOut } }

    init(tokens: StorageTokenClient) { self.tokens = tokens }

    func storageToken(request: TokenRequest) async throws -> StorageToken {
        let label: StorageTokenLabel = request.agent == "claude-code" ? .claudeCode : .person
        do {
            let token = try await tokens.storageToken(label: label)
            lock.withLock { _signedOut = false }
            return StorageToken(token: token.token, storageUrl: token.storageUrl.absoluteString)
        } catch {
            throw failure(error)
        }
    }

    func moveTicket(nodeId: String, parentId: String) async throws -> String {
        do { return try await tokens.moveTicket(nodeId: nodeId, parentId: parentId) } catch { throw failure(error) }
    }

    private func failure(_ error: Error) -> CredentialsError {
        if error as? EngineError == .notAuthenticated {
            lock.withLock { _signedOut = true }
            return .NotSignedIn(message: "The account's session ended: sign in again in Otterflo.")
        }
        return .Failed(message: String(describing: error))
    }
}
