import FileProvider
import UniformTypeIdentifiers

/// What the core needs from the system, so tests can stand in for it. The extension's
/// `SystemServices` implements it with `NSFileProviderManager`, `NSWorkspace` and `NSPasteboard`.
public protocol DriveSystem: AnyObject, Sendable {
    /// `signalEnumerator(for: .workingSet)`: the system asks for changes again.
    func signalWorkingSet() async
    /// `evictItem(identifier:)`: removes the item's downloaded content.
    func evict(_ identifier: NSFileProviderItemIdentifier) async throws
    func open(_ url: URL)
    func copyToPasteboard(_ text: String)
    func writeStatus(_ status: EngineStatus)
}

/// The drive extension's behavior, apart from the extension class: one per domain. Every File
/// Provider call becomes a call to the sync engine here.
public final class DriveCore: @unchecked Sendable {
    public let drive: DriveRecord
    public let engine: SyncEngine
    public let ids: ItemIdentifiers
    public let pins: PinStore
    /// The extension's bundle id: decorations and actions are named after it.
    public let prefix: String
    public let reports = ReportQueue()
    public let materialized = MaterializedSet()
    private let system: DriveSystem
    private lazy var signal = SignalCoalescer(delay: 0.25) { [weak self] in
        guard let self else { return }
        Task { await self.system.signalWorkingSet() }
        Task { await self.refreshStatus() }
    }

    public init(drive: DriveRecord, engine: SyncEngine, pins: PinStore, prefix: String, system: DriveSystem) {
        self.drive = drive
        self.engine = engine
        self.ids = ItemIdentifiers(rootId: engine.rootId)
        self.pins = pins
        self.prefix = prefix
        self.system = system
        lastKept = pins.kept()
    }

    // MARK: Items

    public func driveItem(_ item: EngineItem) -> DriveItem {
        var item = item
        if item.id == ids.rootId && item.name.isEmpty { item.name = drive.workspaceName }
        // A folder the system has listed isn't "on this Mac" until its files are; only files are.
        let onThisMac = item.kind == .file && materialized.contains(item.id)
        return DriveItem(item, ids: ids, isKept: pins.isKept(ids.fileProvider(item.id).rawValue), isOnThisMac: onThisMac, decorationPrefix: prefix)
    }

    func engineId(_ identifier: NSFileProviderItemIdentifier) throws -> String {
        guard let id = ids.engine(identifier) else { throw EngineError.notFound }
        return id
    }

    public func item(for identifier: NSFileProviderItemIdentifier) async throws -> DriveItem {
        driveItem(try await engine.item(id: try engineId(identifier)))
    }

    /// Downloads the current version into `directory` (the domain's temporary directory).
    public func fetchContents(
        for identifier: NSFileProviderItemIdentifier, into directory: URL, progress: Progress? = nil
    ) async throws -> (URL, DriveItem) {
        let id = try engineId(identifier)
        let destination = directory.appendingPathComponent(UUID().uuidString)
        let item = try await engine.download(id: id, to: destination, progress: Self.reporter(progress))
        return (destination, driveItem(item))
    }

    // MARK: Changes from Finder

    public struct WriteOutcome {
        public var item: DriveItem?
        public var stillPending: NSFileProviderItemFields
        public var shouldFetchContent: Bool
    }

    public func create(
        template: NSFileProviderItem, fields: NSFileProviderItemFields, contents: URL?,
        options: NSFileProviderCreateItemOptions, progress: Progress? = nil
    ) async throws -> WriteOutcome {
        let parentId = try engineId(template.parentItemIdentifier)
        let name = template.filename
        if template.contentType?.conforms(to: .symbolicLink) == true { throw EngineError.neverSynced }
        if await engine.isNeverSynced(parentId: parentId, name: name) { throw EngineError.neverSynced }
        let kind: EngineItem.Kind = Self.isFolder(template) ? .folder : .file
        let modified = fields.contains(.contentModificationDate) ? template.contentModificationDate ?? nil : nil
        let result = try await engine.create(
            parentId: parentId, name: name, kind: kind, contents: contents, modified: modified, progress: Self.reporter(progress)
        )
        afterWrite(result)
        return WriteOutcome(item: driveItem(result.item), stillPending: [], shouldFetchContent: result.refetchContent)
    }

    public func modify(
        item: NSFileProviderItem, baseVersion: NSFileProviderItemVersion, changedFields: NSFileProviderItemFields,
        contents: URL?, progress: Progress? = nil
    ) async throws -> WriteOutcome {
        let id = try engineId(item.itemIdentifier)
        var change = EngineChange()
        if changedFields.contains(.filename), id != ids.rootId { change.newName = item.filename }
        if changedFields.contains(.parentItemIdentifier) { change.newParentId = try engineId(item.parentItemIdentifier) }
        if changedFields.contains(.contents) { change.contents = contents }
        if changedFields.contains(.contentModificationDate) { change.modified = item.contentModificationDate ?? nil }
        if let newName = change.newName, await engine.isNeverSynced(parentId: change.newParentId ?? ids.engine(item.parentItemIdentifier) ?? ids.rootId, name: newName) {
            throw EngineError.neverSynced
        }
        // Tags, last-used dates and the like stay on this Mac: they count as done.
        guard !change.isEmpty else {
            return WriteOutcome(item: driveItem(try await engine.item(id: id)), stillPending: [], shouldFetchContent: false)
        }
        let result: EngineWriteResult
        do {
            result = try await engine.modify(id: id, baseVersion: Self.version(baseVersion), change: change, progress: Self.reporter(progress))
        } catch EngineError.notFound where change.contents != nil {
            try await recreate(item, change: change)
        }
        afterWrite(result)
        return WriteOutcome(item: driveItem(result.item), stillPending: [], shouldFetchContent: result.refetchContent)
    }

    /// The file was deleted in Otterflo while it was edited here. The edit must not be lost: the
    /// file comes back in Otterflo, with this Mac's content, as a new item. Then the old one is
    /// reported gone (`noSuchItem` makes the system drop it) and the new one arrives through the
    /// working set. Should even that fail, a retryable error keeps the edit on disk.
    private func recreate(_ item: NSFileProviderItem, change: EngineChange) async throws -> Never {
        let parentId = try change.newParentId ?? engineId(item.parentItemIdentifier)
        let name = change.newName ?? item.filename
        let created: EngineWriteResult
        do {
            created = try await engine.create(
                parentId: parentId, name: name, kind: .file, contents: change.contents, modified: change.modified, progress: nil
            )
        } catch {
            throw EngineError.other("“\(name)” was deleted in Otterflo and couldn't be put back: \(error)")
        }
        reports.add([created.item.id] + (created.conflictCopyId.map { [$0] } ?? []))
        await system.signalWorkingSet()
        throw EngineError.notFound
    }

    /// The engine's byte counts on the `Progress` File Provider shows for the item; cancelling it
    /// there stops the transfer.
    static func reporter(_ progress: Progress?) -> EngineProgress? {
        guard let progress else { return nil }
        return { completed, total in
            if total > 0, progress.totalUnitCount != total { progress.totalUnitCount = total }
            progress.completedUnitCount = completed
            return !progress.isCancelled
        }
    }

    static func version(_ version: NSFileProviderItemVersion) -> EngineVersion {
        EngineVersion(
            content: String(decoding: version.contentVersion, as: UTF8.self),
            metadata: String(decoding: version.metadataVersion, as: UTF8.self)
        )
    }

    public func delete(identifier: NSFileProviderItemIdentifier, baseVersion: NSFileProviderItemVersion) async throws {
        let id = try engineId(identifier)
        if id == ids.rootId { throw NSError(domain: NSFileProviderErrorDomain, code: NSFileProviderError.Code.deletionRejected.rawValue) }
        let current = try? await engine.item(id: id)
        if current?.parentId == ids.rootId {
            // Team folders are removed in Otterflo, never from Finder.
            throw NSError(domain: NSFileProviderErrorDomain, code: NSFileProviderError.Code.deletionRejected.rawValue)
        }
        do {
            try await engine.delete(id: id, baseVersion: Self.version(baseVersion))
        } catch EngineError.notFound {
            // Already gone in Otterflo: that is what was asked.
        }
        _ = try? pins.setKept([ids.fileProvider(id).rawValue], false)
    }

    private func afterWrite(_ result: EngineWriteResult) {
        if let copy = result.conflictCopyId {
            reports.add([copy])
            signal.poke()
        }
        if result.item.syncState == .conflict { signal.poke() }
    }

    static func isFolder(_ template: NSFileProviderItem) -> Bool {
        guard let type = template.contentType ?? nil else { return false }
        return type.conforms(to: .folder) || type.conforms(to: .directory)
    }

    // MARK: Finder actions

    public func perform(action: DriveAction, on identifiers: [NSFileProviderItemIdentifier]) async throws {
        var items: [EngineItem] = []
        for identifier in identifiers { items.append(try await engine.item(id: try engineId(identifier))) }
        let effects = try ActionPlanner.effects(of: action, items: items, rootId: ids.rootId, drive: drive)
        for effect in effects { try await run(effect) }
    }

    func run(_ effect: ActionEffect) async throws {
        switch effect {
        case .open(let url):
            system.open(url)
        case .copyToPasteboard(let text):
            system.copyToPasteboard(text)
        case .setKept(let ids, let on):
            let changed = try pins.setKept(ids.map { self.ids.fileProvider($0).rawValue }, on)
            reports.add(changed.compactMap { self.ids.engine(NSFileProviderItemIdentifier($0)) })
            // The system learns the new content policy from the working set before anything else.
            await system.signalWorkingSet()
        case .evict(let ids):
            for id in ids { try await evictWhenAllowed(self.ids.fileProvider(id)) }
        }
    }

    /// Eviction fails while the system still holds the old "keep downloaded" policy, so it is tried
    /// again a few times while the working set catches up.
    private func evictWhenAllowed(_ identifier: NSFileProviderItemIdentifier) async throws {
        var attempt = 0
        while true {
            do {
                try await system.evict(identifier)
                return
            } catch let error as NSError where error.domain == NSFileProviderErrorDomain
                && (error.code == NSFileProviderError.Code.nonEvictable.rawValue
                    || error.code == NSFileProviderError.Code.nonEvictableChildren.rawValue)
                && attempt < 4 {
                attempt += 1
                try await Task.sleep(nanoseconds: UInt64(attempt) * 500_000_000)
            }
        }
    }

    // MARK: State

    /// The system's materialized items changed: their On this Mac badges change too.
    public func materializedItemsChanged(to identifiers: Set<NSFileProviderItemIdentifier>) {
        let engineIds = Set(identifiers.compactMap { ids.engine($0) })
        let changed = materialized.replace(with: engineIds)
        guard !changed.isEmpty else { return }
        reports.add(changed.sorted())
        signal.poke()
    }

    /// Queues the items kept or let go since the last look, whoever changed `pins.json`: Finder's
    /// actions here, or the app's Drives page, which then signals the working set.
    public func collectKeptChanges() {
        let current = pins.kept()
        keptLock.lock()
        let previous = lastKept
        lastKept = current
        keptLock.unlock()
        guard let previous else { return }
        let changed = previous.symmetricDifference(current)
        if !changed.isEmpty { reports.add(changed.sorted().compactMap { ids.engine(NSFileProviderItemIdentifier($0)) }) }
    }

    private var lastKept: Set<String>?
    private let keptLock = NSLock()

    public func refreshStatus() async {
        system.writeStatus(await engine.status())
    }

    public func startFeed() {
        engine.startFeed(listener: FeedRelay(core: self))
        Task { await refreshStatus() }
    }

    public func stop() {
        engine.stopFeed()
    }

    func feedChanged() { signal.poke() }
}

/// The engine's feed callback, relayed to the core without the engine holding the core strongly.
final class FeedRelay: EngineFeedListener, @unchecked Sendable {
    weak var core: DriveCore?
    init(core: DriveCore) { self.core = core }
    func engineDidChange() { core?.feedChanged() }
}
