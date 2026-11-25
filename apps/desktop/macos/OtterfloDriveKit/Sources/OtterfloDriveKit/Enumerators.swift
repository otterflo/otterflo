import FileProvider

/// Lists one folder, a page at a time (`GET /v1/tree?under=&depth=1`).
public final class FolderEnumerator: NSObject, NSFileProviderEnumerator, @unchecked Sendable {
    private let core: DriveCore
    private let folderId: String
    private var task: Task<Void, Never>?

    public init(core: DriveCore, folderId: String) {
        self.core = core
        self.folderId = folderId
    }

    public func invalidate() { task?.cancel() }

    public func enumerateItems(for observer: NSFileProviderEnumerationObserver, startingAt page: NSFileProviderPage) {
        let token = Self.pageToken(page)
        task = Task { [core, folderId] in
            do {
                let result = try await core.engine.children(of: folderId, page: token)
                observer.didEnumerate(result.items.map(core.driveItem))
                observer.finishEnumerating(upTo: result.next.map { NSFileProviderPage(Data($0.utf8)) })
            } catch {
                observer.finishEnumeratingWithError(FileProviderErrors.map(error))
            }
        }
    }

    /// The engine's page token; nil for the system's initial pages.
    static func pageToken(_ page: NSFileProviderPage) -> String? {
        let initial = [
            NSFileProviderPage.initialPageSortedByName as Data,
            NSFileProviderPage.initialPageSortedByDate as Data,
        ]
        if initial.contains(page.rawValue) || page.rawValue.isEmpty { return nil }
        return String(decoding: page.rawValue, as: UTF8.self)
    }
}

/// The working set: every change in the drive reaches the system through here (`GET
/// /v1/tree?since=<cursor>`), plus the items whose badges or content policy changed on this Mac.
/// The live feed signals it, so changes show in Finder within seconds.
public final class WorkingSetEnumerator: NSObject, NSFileProviderEnumerator, @unchecked Sendable {
    private let core: DriveCore
    private var task: Task<Void, Never>?

    public init(core: DriveCore) { self.core = core }

    public func invalidate() { task?.cancel() }

    /// Every item of the drive, so the system knows the whole tree (Spotlight, Recents), a page at
    /// a time.
    public func enumerateItems(for observer: NSFileProviderEnumerationObserver, startingAt page: NSFileProviderPage) {
        let token = FolderEnumerator.pageToken(page)
        task = Task { [core] in
            do {
                let result = try await core.engine.workingSet(page: token)
                observer.didEnumerate(result.items.map(core.driveItem))
                observer.finishEnumerating(upTo: result.next.map { NSFileProviderPage(Data($0.utf8)) })
            } catch {
                observer.finishEnumeratingWithError(FileProviderErrors.map(error))
            }
        }
    }

    public func currentSyncAnchor(completionHandler: @escaping (NSFileProviderSyncAnchor?) -> Void) {
        Task { [core] in
            let cursor = try? await core.engine.currentCursor()
            completionHandler(cursor.map { NSFileProviderSyncAnchor(Data($0.utf8)) })
        }
    }

    public func enumerateChanges(for observer: NSFileProviderChangeObserver, from anchor: NSFileProviderSyncAnchor) {
        let cursor = String(decoding: anchor.rawValue, as: UTF8.self)
        task = Task { [core] in
            core.collectKeptChanges()
            let local = core.reports.drain()
            do {
                // Items changed on this Mac only: report them as they are now.
                var updated: [DriveItem] = []
                var deleted: [NSFileProviderItemIdentifier] = []
                for id in local {
                    do {
                        updated.append(core.driveItem(try await core.engine.item(id: id)))
                    } catch EngineError.notFound {
                        deleted.append(core.ids.fileProvider(id))
                    }
                }
                let changes = try await core.engine.changes(since: cursor)
                let reported = Set(updated.map(\.item.id))
                updated += changes.updated.filter { !reported.contains($0.id) }.map(core.driveItem)
                deleted += changes.deleted.map(core.ids.fileProvider)
                if !updated.isEmpty { observer.didUpdate(updated) }
                if !deleted.isEmpty { observer.didDeleteItems(withIdentifiers: deleted) }
                observer.finishEnumeratingChanges(upTo: NSFileProviderSyncAnchor(Data(changes.cursor.utf8)), moreComing: changes.hasMore)
            } catch {
                // Report the local ones next time.
                core.reports.add(local)
                observer.finishEnumeratingWithError(FileProviderErrors.map(error))
            }
        }
    }
}
