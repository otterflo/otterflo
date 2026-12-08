import Darwin
import Foundation

/// A stand-in for the sync engine, for Debug builds and tests only: a folder plays the server.
///
/// It lets the drive be tried in Finder before `crates/otterflo-sync` is wired in, and it lets the
/// extension's behavior be tested without a network. A drive uses it when its record in
/// `drives.json` says `"engine": "dev"`. Its folder (`<engine dir>/server`) holds `files/` (the
/// workspace: top-level folders are team folders), `index.json` (ids, versions and the change
/// sequence) and `trash/`. Editing a file under `files/` from outside acts as a change in
/// Otterflo: the next scan gives it a new version and the feed fires. Like the real engine, it
/// leaves repo folders out (contracts/desktop.md, "Repo folders on a drive"), and marks folders
/// and puts Otterflo's own back ("Marks and locks on the drive").
public final class DevEngine: SyncEngine, @unchecked Sendable {
    public let rootId = "root"
    public let serverDirectory: URL
    private let device: String
    private var files: URL { serverDirectory.appendingPathComponent("files", isDirectory: true) }
    private var trash: URL { serverDirectory.appendingPathComponent("trash", isDirectory: true) }
    private var indexFile: URL { serverDirectory.appendingPathComponent("index.json") }
    private var lockFile: URL { serverDirectory.appendingPathComponent("index.lock") }
    private let queue = DispatchQueue(label: "com.otterflo.drive.dev-engine")
    private var timer: DispatchSourceTimer?
    /// Held until `stopFeed`: the core's relay has no other owner.
    private var listener: EngineFeedListener?
    private var lastNotifiedSeq = -1
    private let reposLock = NSLock()
    private var repoFolders: [String] = []

    public init(serverDirectory: URL, device: String) throws {
        self.serverDirectory = serverDirectory
        self.device = device
        try FileManager.default.createDirectory(at: files, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: trash, withIntermediateDirectories: true)
    }

    // MARK: Index

    struct Node: Codable {
        var path: String
        var kind: EngineItem.Kind.RawValue
        var version: Int
        var changedSeq: Int
        var deleted: Bool
        var size: Int64
        var modified: Double
        var conflict: Bool?
        /// This Mac's copy, beside it, while the conflict is open.
        var conflictCopy: String?
        var conflictAt: Double?
    }

    struct Index: Codable {
        var seq: Int
        var nodes: [String: Node]
    }

    /// Reads the index, brings it up to date with `files/`, runs `body` and writes it back, all
    /// under a lock shared with other processes using the same folder.
    private func withIndex<T>(_ body: (inout Index) throws -> T) throws -> T {
        try queue.sync {
            let fd = open(lockFile.path, O_RDWR | O_CREAT | O_CLOEXEC, 0o644)
            guard fd >= 0 else { throw EngineError.other("dev engine: cannot open the lock") }
            defer { close(fd) }
            flock(fd, LOCK_EX)
            defer { flock(fd, LOCK_UN) }
            var index = (try? JSONDecoder().decode(Index.self, from: Data(contentsOf: indexFile))) ?? Index(seq: 0, nodes: [:])
            scan(&index)
            let result = try body(&index)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys]
            try encoder.encode(index).write(to: indexFile, options: .atomic)
            return result
        }
    }

    private func scan(_ index: inout Index) {
        var byPath: [String: String] = [:]
        for (id, node) in index.nodes where !node.deleted { byPath[node.path] = id }
        var seen = Set<String>()
        let keys: [URLResourceKey] = [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey]
        if let walker = FileManager.default.enumerator(at: files, includingPropertiesForKeys: keys) {
            for case let url as URL in walker {
                let path = relativePath(url)
                let values = try? url.resourceValues(forKeys: Set(keys))
                let isFolder = values?.isDirectory ?? false
                let size = Int64(values?.fileSize ?? 0)
                let modified = values?.contentModificationDate?.timeIntervalSince1970 ?? 0
                seen.insert(path)
                if let id = byPath[path] {
                    var node = index.nodes[id]!
                    if !isFolder && (node.size != size || abs(node.modified - modified) > 0.000_5) {
                        index.seq += 1
                        node.version += 1
                        node.changedSeq = index.seq
                        node.size = size
                        node.modified = modified
                        index.nodes[id] = node
                    }
                } else {
                    index.seq += 1
                    index.nodes[UUID().uuidString.lowercased()] = Node(
                        path: path, kind: isFolder ? "folder" : "file", version: 1, changedSeq: index.seq,
                        deleted: false, size: isFolder ? 0 : size, modified: modified
                    )
                    if !isFolder { touchMarkedFolder(of: path, in: &index) }
                }
            }
        }
        for (path, id) in byPath where !seen.contains(path) {
            index.seq += 1
            index.nodes[id]?.deleted = true
            index.nodes[id]?.changedSeq = index.seq
            touchMarkedFolder(of: path, in: &index)
        }
    }

    /// A `design.json` or `project.md` came or went: its folder (and a design's `index.html`
    /// beside it) is reported again, with its new mark and locks.
    private func touchMarkedFolder(of path: String, in index: inout Index) {
        guard Marks.marksItsFolder((path as NSString).lastPathComponent) else { return }
        let folder = (path as NSString).deletingLastPathComponent
        for (id, node) in index.nodes where !node.deleted {
            let parent = (node.path as NSString).deletingLastPathComponent
            let name = (node.path as NSString).lastPathComponent
            if node.path == folder || (parent == folder && Marks.isDesignFileName(name)) {
                index.seq += 1
                index.nodes[id]?.changedSeq = index.seq
            }
        }
    }

    /// What directly in the folder at `path` marks it.
    private func holds(_ path: String, in index: Index) -> Marks.Holds {
        Marks.Holds(fileNames: index.nodes.values.filter {
            !$0.deleted && $0.kind == EngineItem.Kind.file.rawValue && ($0.path as NSString).deletingLastPathComponent == path
        }.map { ($0.path as NSString).lastPathComponent })
    }

    private func relativePath(_ url: URL) -> String {
        let base = files.standardizedFileURL.path
        let full = url.standardizedFileURL.path
        return full.hasPrefix(base + "/") ? String(full.dropFirst(base.count + 1)) : ""
    }

    private func url(of path: String) -> URL {
        path.isEmpty ? files : files.appendingPathComponent(path)
    }

    private func path(of id: String, in index: Index) throws -> String {
        if id == rootId { return "" }
        guard let node = index.nodes[id], !node.deleted else { throw EngineError.notFound }
        return node.path
    }

    private func item(id: String, in index: Index) throws -> EngineItem {
        if id == rootId {
            return EngineItem(id: rootId, parentId: nil, name: "", kind: .folder, version: "1",
                              childCount: children(of: "", in: index).count)
        }
        guard let node = index.nodes[id], !node.deleted else { throw EngineError.notFound }
        let parentPath = (node.path as NSString).deletingLastPathComponent
        let parentId = parentPath.isEmpty ? rootId : index.nodes.first { !$0.value.deleted && $0.value.path == parentPath }?.key
        let kind = EngineItem.Kind(rawValue: node.kind) ?? .file
        let name = (node.path as NSString).lastPathComponent
        let repos = reposLock.withLock { repoFolders }
        let mark = kind == .folder ? Marks.folderMark(path: node.path, holds: holds(node.path, in: index)) : nil
        let parentIsDesign = kind == .file && Marks.isDesignFileName(name)
            && Marks.folderMark(path: parentPath, holds: holds(parentPath, in: index)) == .design
        let lock = Marks.lock(path: node.path, kind: kind, parentIsDesign: parentIsDesign)
        let repoCapabilities = RepoPlace.of(node.path, repos: repos).capabilities(kind: kind)
        return EngineItem(
            id: id, parentId: parentId, name: name, kind: kind,
            size: kind == .file ? node.size : nil, version: String(node.version),
            metadataVersion: String(node.version) + Marks.versionTag(mark: mark, lock: lock),
            modified: node.modified > 0 ? Date(timeIntervalSince1970: node.modified) : nil,
            childCount: kind == .folder ? children(of: node.path, in: index).count : nil,
            syncState: node.conflict == true ? .conflict : .upToDate,
            capabilities: parentId == rootId ? nil : repoCapabilities ?? lock.map(Marks.capabilities),
            lastEditor: "Dev server", mark: mark, lock: lock
        )
    }

    private func children(of path: String, in index: Index) -> [String] {
        let repos = reposLock.withLock { repoFolders }
        return index.nodes.filter {
            !$0.value.deleted && ($0.value.path as NSString).deletingLastPathComponent == path
                && RepoPlace.of($0.value.path, repos: repos) != .inside
        }
        .sorted { $0.value.path < $1.value.path }.map(\.key)
    }

    /// Whether the drive leaves the item at `path` out: a repo folder, or in one.
    private func leftOut(_ path: String) -> Bool {
        let repos = reposLock.withLock { repoFolders }
        return RepoPlace.of(path, repos: repos) == .inside
    }

    // MARK: SyncEngine

    public func item(id: String) async throws -> EngineItem {
        try withIndex { index in
            // A repo folder is not found, so the system drops it and the app's link takes its path.
            if id != rootId, let node = index.nodes[id], leftOut(node.path) { throw EngineError.notFound }
            return try item(id: id, in: index)
        }
    }

    public func children(of parentId: String, page: String?) async throws -> EnginePage {
        try withIndex { index in
            let parentPath = try path(of: parentId, in: index)
            if leftOut(parentPath) { throw EngineError.notFound }
            let ids = children(of: parentPath, in: index)
            let start = Int(page ?? "0") ?? 0
            let end = min(start + 200, ids.count)
            let items = try ids[min(start, ids.count)..<end].map { try item(id: $0, in: index) }
            return EnginePage(items: items, next: end < ids.count ? String(end) : nil)
        }
    }

    public func workingSet(page: String?) async throws -> EnginePage {
        try withIndex { index in
            let ids = index.nodes.filter { !$0.value.deleted && !leftOut($0.value.path) }
                .sorted { $0.value.path < $1.value.path }.map(\.key)
            let start = Int(page ?? "0") ?? 0
            let end = min(start + 500, ids.count)
            let items = try ids[min(start, ids.count)..<end].map { try item(id: $0, in: index) }
            return EnginePage(items: items, next: end < ids.count ? String(end) : nil)
        }
    }

    public func currentCursor() async throws -> String {
        try withIndex { String($0.seq) }
    }

    public func changes(since cursor: String) async throws -> EngineChanges {
        try withIndex { index in
            guard let since = Int(cursor), since <= index.seq else { throw EngineError.cursorExpired }
            var updated: [EngineItem] = []
            var deleted: [String] = []
            for (id, node) in index.nodes where node.changedSeq > since {
                // A repo folder, or anything in one, is reported gone.
                if node.deleted || leftOut(node.path) {
                    deleted.append(id)
                } else if let item = try? item(id: id, in: index) {
                    updated.append(item)
                }
            }
            // Parents before children.
            updated.sort { (index.nodes[$0.id]?.path.count ?? 0) < (index.nodes[$1.id]?.path.count ?? 0) }
            return EngineChanges(updated: updated, deleted: deleted, cursor: String(index.seq), hasMore: false)
        }
    }

    public func download(id: String, to destination: URL, progress: EngineProgress?) async throws -> EngineItem {
        try withIndex { index in
            let item = try item(id: id, in: index)
            guard item.kind == .file else { throw EngineError.other("dev engine: folders have no content") }
            try FileManager.default.copyItem(at: url(of: try path(of: id, in: index)), to: destination)
            return item
        }
    }

    public func create(parentId: String, name: String, kind: EngineItem.Kind, contents: URL?, modified: Date?,
                       progress: EngineProgress?) async throws -> EngineWriteResult {
        try withIndex { index in
            let parentPath = try path(of: parentId, in: index)
            let path = parentPath.isEmpty ? name : "\(parentPath)/\(name)"
            let target = url(of: path)
            if FileManager.default.fileExists(atPath: target.path) { throw EngineError.nameCollision }
            if kind == .folder {
                try FileManager.default.createDirectory(at: target, withIntermediateDirectories: false)
            } else if let contents {
                try FileManager.default.copyItem(at: contents, to: target)
            } else {
                FileManager.default.createFile(atPath: target.path, contents: Data())
            }
            scan(&index)
            guard let id = index.nodes.first(where: { !$0.value.deleted && $0.value.path == path })?.key else {
                throw EngineError.other("dev engine: the new item is missing")
            }
            return EngineWriteResult(item: try item(id: id, in: index))
        }
    }

    public func modify(id: String, baseVersion: EngineVersion, change: EngineChange, progress: EngineProgress?) async throws -> EngineWriteResult {
        try withIndex { index in
            var path = try path(of: id, in: index)
            guard var node = index.nodes[id] else { throw EngineError.notFound }
            // Otterflo's own: the change is put back, as the real engine does.
            let current = try item(id: id, in: index)
            if let lock = current.lock {
                let moves = (change.newName.map { $0 != current.name } ?? false)
                    || (change.newParentId.map { $0 != current.parentId } ?? false)
                if moves || (lock == .otterflosFile && change.contents != nil) {
                    return EngineWriteResult(item: current, refetchContent: change.contents != nil && current.kind == .file)
                }
            }
            if let contents = change.contents {
                if String(node.version) != baseVersion.content {
                    // Changed here and in Otterflo: keep Otterflo's, save this Mac's beside it.
                    let copyPath = conflictCopyPath(for: path, in: index)
                    try FileManager.default.copyItem(at: contents, to: url(of: copyPath))
                    index.nodes[id]?.conflict = true
                    index.nodes[id]?.conflictCopy = copyPath
                    index.nodes[id]?.conflictAt = Date().timeIntervalSince1970
                    index.seq += 1
                    index.nodes[id]?.changedSeq = index.seq
                    scan(&index)
                    let copyId = index.nodes.first { !$0.value.deleted && $0.value.path == copyPath }?.key
                    return EngineWriteResult(
                        item: try item(id: id, in: index), refetchContent: true,
                        conflictCopyId: copyId
                    )
                }
                let target = url(of: path)
                _ = try FileManager.default.replaceItemAt(target, withItemAt: try stagedCopy(of: contents))
            }
            if change.newName != nil || change.newParentId != nil {
                let parentPath = try change.newParentId.map { try self.path(of: $0, in: index) } ?? (path as NSString).deletingLastPathComponent
                let name = change.newName ?? (path as NSString).lastPathComponent
                let newPath = parentPath.isEmpty ? name : "\(parentPath)/\(name)"
                if newPath != path {
                    if FileManager.default.fileExists(atPath: url(of: newPath).path) { throw EngineError.nameCollision }
                    try FileManager.default.moveItem(at: url(of: path), to: url(of: newPath))
                    for (otherId, other) in index.nodes where !other.deleted && other.path.hasPrefix(path + "/") {
                        index.nodes[otherId]?.path = newPath + other.path.dropFirst(path.count)
                    }
                    node.path = newPath
                    path = newPath
                }
            }
            index.seq += 1
            node.version += 1
            node.changedSeq = index.seq
            let values = try? url(of: path).resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
            node.size = Int64(values?.fileSize ?? 0)
            node.modified = values?.contentModificationDate?.timeIntervalSince1970 ?? node.modified
            index.nodes[id] = node
            return EngineWriteResult(item: try item(id: id, in: index))
        }
    }

    public func delete(id: String, baseVersion: EngineVersion) async throws {
        try withIndex { index in
            let path = try path(of: id, in: index)
            // Otterflo's own stays: the system puts it back. A design goes as a whole.
            if try item(id: id, in: index).lock != nil { throw EngineError.deletionRejected }
            let target = trash.appendingPathComponent("\(UUID().uuidString)-\((path as NSString).lastPathComponent)")
            try FileManager.default.moveItem(at: url(of: path), to: target)
            for (otherId, other) in index.nodes where other.path == path || other.path.hasPrefix(path + "/") {
                index.seq += 1
                index.nodes[otherId]?.deleted = true
                index.nodes[otherId]?.changedSeq = index.seq
            }
        }
    }

    /// On the list, or at a repo folder's path or in one (contracts/desktop.md, "Repo folders on a drive"),
    /// or the app's Favorites folder at the top (contracts/side-panel.md, "Favorites"), as the real engine.
    public func isNeverSynced(parentId: String, name: String) async -> Bool {
        if parentId == rootId, name.caseInsensitiveCompare("Favorites") == .orderedSame { return true }
        let parentPath = try? withIndex { index in try path(of: parentId, in: index) }
        if let parentPath, leftOut(parentPath.isEmpty ? name : "\(parentPath)/\(name)") { return true }
        return Self.neverSynced(parentName: ((parentPath ?? "") as NSString).lastPathComponent, name: name)
    }

    /// The contract's list (contracts/desktop.md, "Never synced"). The real engine keeps its own.
    static func neverSynced(parentName: String, name: String) -> Bool {
        if [".DS_Store", ".localized", ".Trashes", "Icon\r"].contains(name) { return true }
        if name.hasPrefix("._") || name.hasPrefix(".#") || name.hasSuffix(".swp") || name.hasSuffix("~") { return true }
        return parentName == ".claude" && name == "settings.local.json"
    }

    public func startFeed(listener: EngineFeedListener) {
        self.listener = listener
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
        timer.schedule(deadline: .now() + 1, repeating: 1)
        timer.setEventHandler { [weak self] in self?.poll() }
        timer.resume()
        self.timer = timer
    }

    public func stopFeed() {
        timer?.cancel()
        timer = nil
        listener = nil
    }

    private func poll() {
        guard let seq = try? withIndex({ $0.seq }) else { return }
        if seq != lastNotifiedSeq {
            let first = lastNotifiedSeq < 0
            lastNotifiedSeq = seq
            if !first { listener?.engineDidChange() }
        }
    }

    public func setRepoFolders(_ paths: [String]) -> Bool {
        let paths = Array(Set(paths.map { $0.lowercased() })).sorted()
        return reposLock.withLock {
            defer { repoFolders = paths }
            return repoFolders != paths
        }
    }

    public func status() async -> EngineStatus {
        let conflicts = (try? withIndex { index in
            index.nodes.values.filter { !$0.deleted && $0.conflict == true }.sorted { $0.path < $1.path }.map {
                EngineConflict(path: $0.path, copy: $0.conflictCopy ?? $0.path, at: $0.conflictAt.map(Date.init(timeIntervalSince1970:)))
            }
        }) ?? []
        return EngineStatus(state: .upToDate, pending: 0, conflicts: conflicts)
    }

    // MARK: Dev tools

    /// Marks a conflict resolved (what picking a version on D15 does).
    public func resolveConflict(id: String) throws {
        try withIndex { index in
            index.nodes[id]?.conflict = nil
            index.nodes[id]?.conflictCopy = nil
            index.nodes[id]?.conflictAt = nil
            index.seq += 1
            index.nodes[id]?.changedSeq = index.seq
        }
    }

    /// The id of the item at a path under `files/`.
    public func id(atPath path: String) throws -> String? {
        try withIndex { index in index.nodes.first { !$0.value.deleted && $0.value.path == path }?.key }
    }

    /// `<name> (<device>).<ext>`, numbered when that is taken too.
    private func conflictCopyPath(for path: String, in index: Index) -> String {
        let folder = (path as NSString).deletingLastPathComponent
        let name = (path as NSString).lastPathComponent
        let ext = (name as NSString).pathExtension
        let stem = ext.isEmpty ? name : (name as NSString).deletingPathExtension
        var attempt = 1
        while true {
            let suffix = attempt == 1 ? " (\(device))" : " (\(device) \(attempt))"
            let candidate = ext.isEmpty ? "\(stem)\(suffix)" : "\(stem)\(suffix).\(ext)"
            let full = folder.isEmpty ? candidate : "\(folder)/\(candidate)"
            if !FileManager.default.fileExists(atPath: url(of: full).path) { return full }
            attempt += 1
        }
    }

    private func stagedCopy(of contents: URL) throws -> URL {
        let staged = serverDirectory.appendingPathComponent(".staging-\(UUID().uuidString)")
        try FileManager.default.copyItem(at: contents, to: staged)
        return staged
    }
}
