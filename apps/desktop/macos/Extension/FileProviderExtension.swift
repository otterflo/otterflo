import FileProvider
import OtterfloDriveKit
import os

/// `log show --predicate 'subsystem == "com.otterflo.desktop.drive"'`.
let log = Logger(subsystem: "com.otterflo.desktop.drive", category: "extension")

/// The Otterflo drive: one instance per File Provider domain, that is per account and workspace
/// (contracts/desktop.md, "Drives"). Every call goes to `DriveCore`, which calls the sync engine.
final class FileProviderExtension: NSObject, NSFileProviderReplicatedExtension, NSFileProviderCustomAction {
    let domain: NSFileProviderDomain
    private let prefix: String
    private let core: DriveCore?
    private let setupError: NSError?

    required init(domain: NSFileProviderDomain) {
        self.domain = domain
        prefix = Bundle.main.bundleIdentifier ?? "com.otterflo.desktop.drive"
        do {
            core = try DriveSetup.makeCore(domain: domain, prefix: prefix)
            setupError = nil
        } catch {
            core = nil
            setupError = FileProviderErrors.map(error)
            log.error("drive \(domain.identifier.rawValue, privacy: .public) could not start: \(String(describing: error), privacy: .public)")
        }
        super.init()
        core?.startFeed()
        refreshMaterializedItems()
    }

    func invalidate() {
        core?.stop()
    }

    // MARK: Items and content

    func item(
        for identifier: NSFileProviderItemIdentifier, request: NSFileProviderRequest,
        completionHandler: @escaping (NSFileProviderItem?, Error?) -> Void
    ) -> Progress {
        run(completion: { completionHandler(nil, $0) }) { core, _ in
            completionHandler(try await core.item(for: identifier), nil)
        }
    }

    func fetchContents(
        for itemIdentifier: NSFileProviderItemIdentifier, version requestedVersion: NSFileProviderItemVersion?,
        request: NSFileProviderRequest, completionHandler: @escaping (URL?, NSFileProviderItem?, Error?) -> Void
    ) -> Progress {
        run(completion: { completionHandler(nil, nil, $0) }) { [domain] core, progress in
            guard let manager = NSFileProviderManager(for: domain) else { throw EngineError.other("no manager") }
            let directory = try manager.temporaryDirectoryURL()
            let (url, item) = try await core.fetchContents(for: itemIdentifier, into: directory, progress: progress)
            completionHandler(url, item, nil)
        }
    }

    func createItem(
        basedOn itemTemplate: NSFileProviderItem, fields: NSFileProviderItemFields, contents url: URL?,
        options: NSFileProviderCreateItemOptions = [], request: NSFileProviderRequest,
        completionHandler: @escaping (NSFileProviderItem?, NSFileProviderItemFields, Bool, Error?) -> Void
    ) -> Progress {
        run(completion: { completionHandler(nil, [], false, $0) }) { core, progress in
            let outcome = try await core.create(template: itemTemplate, fields: fields, contents: url, options: options, progress: progress)
            completionHandler(outcome.item, outcome.stillPending, outcome.shouldFetchContent, nil)
        }
    }

    func modifyItem(
        _ item: NSFileProviderItem, baseVersion version: NSFileProviderItemVersion,
        changedFields: NSFileProviderItemFields, contents newContents: URL?,
        options: NSFileProviderModifyItemOptions = [], request: NSFileProviderRequest,
        completionHandler: @escaping (NSFileProviderItem?, NSFileProviderItemFields, Bool, Error?) -> Void
    ) -> Progress {
        run(completion: { completionHandler(nil, [], false, $0) }) { core, progress in
            let outcome = try await core.modify(
                item: item, baseVersion: version, changedFields: changedFields, contents: newContents, progress: progress
            )
            completionHandler(outcome.item, outcome.stillPending, outcome.shouldFetchContent, nil)
        }
    }

    func deleteItem(
        identifier: NSFileProviderItemIdentifier, baseVersion version: NSFileProviderItemVersion,
        options: NSFileProviderDeleteItemOptions = [], request: NSFileProviderRequest,
        completionHandler: @escaping (Error?) -> Void
    ) -> Progress {
        run(completion: completionHandler) { core, _ in
            try await core.delete(identifier: identifier, baseVersion: version)
            completionHandler(nil)
        }
    }

    func enumerator(for containerItemIdentifier: NSFileProviderItemIdentifier, request: NSFileProviderRequest) throws -> NSFileProviderEnumerator {
        guard let core else { throw setupError ?? FileProviderErrors.map(EngineError.notAuthenticated) }
        switch containerItemIdentifier {
        case .workingSet:
            return WorkingSetEnumerator(core: core)
        case .trashContainer:
            // Deletes go to Otterflo's version history, not a trash here: the trash is always empty.
            return EmptyEnumerator()
        default:
            guard let id = core.ids.engine(containerItemIdentifier) else {
                throw NSError(domain: NSFileProviderErrorDomain, code: NSFileProviderError.Code.noSuchItem.rawValue)
            }
            return FolderEnumerator(core: core, folderId: id)
        }
    }

    // MARK: Badges

    func materializedItemsDidChange(completionHandler: @escaping () -> Void) {
        refreshMaterializedItems(then: completionHandler)
    }

    /// Reads which items have their content on this Mac, for the On this Mac badge.
    private func refreshMaterializedItems(then done: (() -> Void)? = nil) {
        guard let core, let manager = NSFileProviderManager(for: domain) else {
            done?()
            return
        }
        MaterializedItems.read(from: manager.enumeratorForMaterializedItems()) { identifiers in
            core.materializedItemsChanged(to: identifiers)
            done?()
        }
    }

    // MARK: Finder actions

    func performAction(
        identifier actionIdentifier: NSFileProviderExtensionActionIdentifier,
        onItemsWithIdentifiers itemIdentifiers: [NSFileProviderItemIdentifier],
        completionHandler: @escaping (Error?) -> Void
    ) -> Progress {
        log.info("action \(actionIdentifier.rawValue, privacy: .public) on \(itemIdentifiers.count) items")
        return run(completion: completionHandler) { [prefix] core, _ in
            guard let action = DriveAction(identifier: actionIdentifier, prefix: prefix) else {
                throw NSError(domain: NSCocoaErrorDomain, code: NSFeatureUnsupportedError)
            }
            try await core.perform(action: action, on: itemIdentifiers)
            completionHandler(nil)
        }
    }

    // MARK: Plumbing

    /// Runs `body` with the core, reporting a missing core or a thrown error through `completion`,
    /// and cancels it when the system cancels the returned progress.
    private func run(completion: @escaping (NSError) -> Void, _ body: @escaping (DriveCore, Progress) async throws -> Void) -> Progress {
        let progress = Progress(totalUnitCount: 1)
        guard let core else {
            completion(setupError ?? FileProviderErrors.map(EngineError.notAuthenticated))
            return progress
        }
        let task = Task {
            do {
                try await body(core, progress)
            } catch {
                let mapped = FileProviderErrors.map(error)
                log.error("\(String(describing: error), privacy: .public) → \(mapped.domain, privacy: .public) \(mapped.code)")
                completion(mapped)
            }
            progress.completedUnitCount = progress.totalUnitCount
        }
        progress.cancellationHandler = { task.cancel() }
        return progress
    }
}

/// Lists nothing.
private final class EmptyEnumerator: NSObject, NSFileProviderEnumerator {
    func invalidate() {}
    func enumerateItems(for observer: NSFileProviderEnumerationObserver, startingAt page: NSFileProviderPage) {
        observer.finishEnumerating(upTo: nil)
    }
}

/// Collects the identifiers the system's materialized-items enumerator lists.
private final class MaterializedItems: NSObject, NSFileProviderEnumerationObserver {
    private let enumerator: NSFileProviderEnumerator
    private let done: (Set<NSFileProviderItemIdentifier>) -> Void
    private var identifiers = Set<NSFileProviderItemIdentifier>()
    private var keepAlive: MaterializedItems?

    private init(enumerator: NSFileProviderEnumerator, done: @escaping (Set<NSFileProviderItemIdentifier>) -> Void) {
        self.enumerator = enumerator
        self.done = done
    }

    static func read(from enumerator: NSFileProviderEnumerator, done: @escaping (Set<NSFileProviderItemIdentifier>) -> Void) {
        let reader = MaterializedItems(enumerator: enumerator, done: done)
        reader.keepAlive = reader
        enumerator.enumerateItems(for: reader, startingAt: NSFileProviderPage(NSFileProviderPage.initialPageSortedByName as Data))
    }

    func didEnumerate(_ updatedItems: [NSFileProviderItemProtocol]) {
        for item in updatedItems { identifiers.insert(item.itemIdentifier) }
    }

    func finishEnumerating(upTo nextPage: NSFileProviderPage?) {
        if let nextPage {
            enumerator.enumerateItems(for: self, startingAt: nextPage)
        } else {
            finish()
        }
    }

    func finishEnumeratingWithError(_ error: Error) { finish() }

    private func finish() {
        enumerator.invalidate()
        done(identifiers)
        keepAlive = nil
    }
}
