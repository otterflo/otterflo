import CryptoKit
import Foundation

// The files Otterflo writes for agents at a drive's top (contracts/agents-anywhere.md, "The
// generated files", "Locking and restoring"): AGENTS.md, CLAUDE.md, the workspace's MEMORY.md
// (contracts/memory.md, "The workspace's file"), .otterflo/MAP.md and each
// connected agent's pointer file (`.mcp.json`, `.codex/config.toml`, …). The app writes them into
// `Drives/<domain id>/generated/` in the App Group, with their record
// (`.otterflo-sync/generated.json`), and signals the working set; here they become items at the
// drive's root with no write, rename, move or delete capability, so Finder and every app refuse
// to change them. A change that still reaches the extension is put back: a modify answers with
// the item as it is and its content fetched again, a delete is rejected (the system puts the item
// back). They never reach the sync engine or Otterflo. The ones the record marks `hidden` (the
// top's AGENTS.md and CLAUDE.md, changed 2026-12-18) are hidden in Finder; agents open them by name.
//
// The person's skills are copied there too (`.claude/skills/<name>/`, `.agents/skills/<name>/`, and
// the workspace's own in `Skills/<title>/`; contracts/skills.md, "On a Mac"). Their paths change
// with the skills, so the record also names the copies removed lately (`gone`): they are reported
// gone even by an extension that started after it listed them.
//
// The repo folders the app shares beside them (`repos.json`) go to the engine, which leaves them
// out of the drive so the app's link to each repo's clone can take its path (contracts/desktop.md,
// "Repo folders on a drive"); when they change, the working set's anchor expires, so the system
// lists the drive again: new repo folders go, and ones no longer repos come back.

/// Generated items' ids: `generated:<path>` (`generated:.codex/config.toml`), never a node id.
public enum GeneratedIds {
    public static let prefix = "generated:"

    public static func id(_ path: String) -> String { prefix + path }

    public static func path(of id: String) -> String? {
        id.hasPrefix(prefix) ? String(id.dropFirst(prefix.count)) : nil
    }

    /// Every path the app writes today, and their folders: a working set that was told of one
    /// hears when it goes, even from an extension that started since. The skills' folders are
    /// here; the copies in them come and go by name, through the record's `gone`.
    public static let known: [String] = [
        "AGENTS.md", "CLAUDE.md", "MEMORY.md", ".otterflo", ".otterflo/MAP.md", ".mcp.json", ".codex", ".codex/config.toml",
        ".cursor", ".cursor/mcp.json", ".gemini", ".gemini/settings.json", "opencode.json", ".agents",
        ".agents/mcp_config.json", ".kiro", ".kiro/settings", ".kiro/settings/mcp.json",
        ".claude", ".claude/skills", ".agents/skills", "Skills",
    ]
}

/// What a drive's `generated/` folder holds now: the items (folders before what is in them) and
/// where each file's content is.
public struct GeneratedSnapshot: Equatable, Sendable {
    public var items: [EngineItem]
    public var files: [String: URL]
    /// Changes whenever a file does; empty when there are none.
    public var fingerprint: String
    /// The ids of the skill copies the app removed lately, and of the folders they left empty.
    public var gone: [String] = []

    public static let empty = GeneratedSnapshot(items: [], files: [:], fingerprint: "")

    public func item(_ id: String) -> EngineItem? { items.first { $0.id == id } }

    public func children(of parentId: String) -> [EngineItem] { items.filter { $0.parentId == parentId } }
}

/// Reads a drive's generated files as the app left them.
public struct GeneratedFiles: Sendable {
    public static let record = ".otterflo-sync/generated.json"

    public let directory: URL
    public let rootId: String

    public init(directory: URL, rootId: String) {
        self.directory = directory
        self.rootId = rootId
    }

    private struct Record: Decodable {
        struct Entry: Decodable {
            var sha256: String
            /// Hidden in Finder; missing before 2026-12-18.
            var hidden: Bool?
        }
        var files: [String: Entry]
        /// Skill copies removed lately (`skills.rs`); missing before skills.
        var gone: [String]?
    }

    /// A path in the folder: relative, no empty part, `.` or `..`.
    static func isPlain(_ path: String) -> Bool {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        return !path.hasPrefix("/") && !parts.isEmpty && !parts.contains(where: { $0.isEmpty || $0 == ".." || $0 == "." })
    }

    /// The files in the record that are there now. A path with `..`, an empty part or a leading
    /// slash is left out.
    public func snapshot() -> GeneratedSnapshot {
        let recordURL = directory.appendingPathComponent(Self.record)
        guard let data = try? Data(contentsOf: recordURL), let record = try? JSONDecoder().decode(Record.self, from: data) else {
            return .empty
        }
        let gone = (record.gone ?? []).filter(Self.isPlain).map(GeneratedIds.id)
        var files: [(path: String, sha: String, url: URL, size: Int64, modified: Date?, hidden: Bool)] = []
        for (path, entry) in record.files.sorted(by: { $0.key < $1.key }) {
            guard Self.isPlain(path) else { continue }
            let url = directory.appendingPathComponent(path)
            guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]),
                  values.isRegularFile == true
            else { continue }
            files.append((path, entry.sha256, url, Int64(values.fileSize ?? 0), values.contentModificationDate, entry.hidden ?? false))
        }
        if files.isEmpty { return GeneratedSnapshot(items: [], files: [:], fingerprint: "", gone: gone) }

        var folders: [String: [String]] = [:]
        var fileItems: [EngineItem] = []
        var contents: [String: URL] = [:]
        for file in files {
            let id = GeneratedIds.id(file.path)
            let parent = (file.path as NSString).deletingLastPathComponent
            // A hidden item's metadata version differs, so one listed before it was hidden takes the flag.
            fileItems.append(EngineItem(
                id: id, parentId: parent.isEmpty ? rootId : GeneratedIds.id(parent), name: (file.path as NSString).lastPathComponent,
                kind: .file, size: file.size, version: file.sha, metadataVersion: file.hidden ? "1h" : "1", created: file.modified,
                modified: file.modified, canWrite: false, capabilities: Self.readOnly, lastEditor: "Otterflo", hidden: file.hidden
            ))
            contents[id] = file.url
            // Each folder on the way, with what is in it, for its version.
            var child = file.path
            var folder = parent
            while !folder.isEmpty {
                folders[folder, default: []].append("\((child as NSString).lastPathComponent):\(file.sha)")
                child = folder
                folder = (folder as NSString).deletingLastPathComponent
            }
        }
        // What each folder holds, counted once: a root may have thousands of skill copies.
        var childCounts: [String: Int] = [:]
        for path in Set(files.map(\.path)).union(folders.keys) {
            childCounts[(path as NSString).deletingLastPathComponent, default: 0] += 1
        }
        let folderItems = folders.keys.sorted { ($0.split(separator: "/").count, $0) < ($1.split(separator: "/").count, $1) }.map { path in
            let parent = (path as NSString).deletingLastPathComponent
            return EngineItem(
                id: GeneratedIds.id(path), parentId: parent.isEmpty ? rootId : GeneratedIds.id(parent),
                name: (path as NSString).lastPathComponent, kind: .folder, version: Self.digest(folders[path]!.sorted().joined(separator: "\n")),
                metadataVersion: "1", childCount: childCounts[path] ?? 0,
                canWrite: false, capabilities: Self.readOnly, lastEditor: "Otterflo"
            )
        }
        let fingerprint = Self.digest(files.map { "\($0.path):\($0.sha)\($0.hidden ? ":hidden" : "")" }.joined(separator: "\n"))
        return GeneratedSnapshot(items: folderItems + fileItems, files: contents, fingerprint: fingerprint, gone: gone)
    }

    /// Read, and for a folder list what is in it; nothing else.
    public static let readOnly = EngineCapabilities(read: true, write: false, rename: false, reparent: false, delete: false, addChildren: false)

    /// 16 hex characters of SHA-256.
    static func digest(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
    }
}

/// The working set's anchor with what the generated files and the repo folders were when it was
/// handed out: `g2.<generated>.<repos>.<engine cursor>`. An anchor without them (from before)
/// counts as having seen no generated file and no repo folder. `g2` says its items came with their
/// marks and locks (contracts/desktop.md, "Marks and locks on the drive"); an anchor from before
/// them (`g1`, or none) expires once, so the system lists the drive again and every item takes them.
public struct GeneratedAnchor: Equatable, Sendable {
    public var generated: String?
    public var repos: String
    public var inner: String
    /// Handed out with marks and locks.
    public var marked: Bool

    public init(generated: String?, repos: String, inner: String, marked: Bool = true) {
        self.generated = generated
        self.repos = repos
        self.inner = inner
        self.marked = marked
    }

    public init(decoding text: String) {
        let parts = text.split(separator: ".", maxSplits: 3, omittingEmptySubsequences: false)
        if parts.count == 4, parts[0] == "g2" || parts[0] == "g1", parts[1].allSatisfy(\.isHexDigit), parts[2].allSatisfy(\.isHexDigit) {
            self.init(generated: String(parts[1]), repos: String(parts[2]), inner: String(parts[3]), marked: parts[0] == "g2")
        } else {
            self.init(generated: nil, repos: "", inner: text, marked: false)
        }
    }

    public var encoded: String { "\(marked ? "g2" : "g1").\(generated ?? "").\(repos).\(inner)" }
}

/// The sync engine with the generated items added at the drive's root, and the repo folders the
/// app shares passed on to it. Everything else goes to the engine as it is.
public final class GeneratedEngine: SyncEngine, @unchecked Sendable {
    public let inner: SyncEngine
    public let generated: GeneratedFiles
    private let reposFile: URL?
    private let lock = NSLock()
    private var appliedRepos: [String]?
    /// Generated ids this extension has listed, so their going is reported too.
    private var listed: Set<String> = []

    public init(inner: SyncEngine, generatedDirectory: URL, reposFile: URL?) {
        self.inner = inner
        generated = GeneratedFiles(directory: generatedDirectory, rootId: inner.rootId)
        self.reposFile = reposFile
    }

    public var rootId: String { inner.rootId }

    private func snapshot() -> GeneratedSnapshot {
        let snapshot = generated.snapshot()
        lock.withLock { listed.formUnion(snapshot.items.map(\.id)) }
        return snapshot
    }

    /// What the drive does with repo folders, in their fingerprint: when it changes, an anchor from
    /// before counts as having seen other repo folders, so the system lists the drive again. `linked`
    /// (0.7.0): left out of the drive for a link to a clone ("Repo folders on a drive"); before it,
    /// read-only folders, whose anchors held the paths alone. Without it, a drive whose repos
    /// didn't change kept the old empty folders after the upgrade, and the links never came.
    static let repoFoldersMode = "linked"

    /// The fingerprint of `repos` (sorted, lowercased) in this mode; empty for none.
    static func repoFingerprint(_ repos: [String]) -> String {
        repos.isEmpty ? "" : GeneratedFiles.digest(([repoFoldersMode] + repos).joined(separator: "\n"))
    }

    /// Hands the app's repo folders to the engine when they changed; their fingerprint, empty for none.
    @discardableResult
    func applyRepoFolders() -> String {
        guard let reposFile else { return "" }
        let repos = Array(Set(RepoFoldersFile.read(from: reposFile).map { $0.lowercased() })).sorted()
        let changed = lock.withLock { () -> Bool in
            defer { appliedRepos = repos }
            return appliedRepos != repos
        }
        if changed { _ = inner.setRepoFolders(repos) }
        return Self.repoFingerprint(repos)
    }

    // MARK: Items

    public func item(id: String) async throws -> EngineItem {
        guard GeneratedIds.path(of: id) != nil else { return try await inner.item(id: id) }
        guard let item = snapshot().item(id) else { throw EngineError.notFound }
        return item
    }

    public func children(of parentId: String, page: String?) async throws -> EnginePage {
        if GeneratedIds.path(of: parentId) != nil {
            let snapshot = snapshot()
            guard snapshot.item(parentId) != nil else { throw EngineError.notFound }
            return EnginePage(items: snapshot.children(of: parentId), next: nil)
        }
        if parentId == rootId && page == nil { applyRepoFolders() }
        var result = try await inner.children(of: parentId, page: page)
        if parentId == rootId && result.next == nil {
            // A team folder of the same name wins.
            let taken = Set(result.items.map { $0.name.lowercased() })
            result.items += snapshot().children(of: rootId).filter { !taken.contains($0.name.lowercased()) }
        }
        return result
    }

    public func workingSet(page: String?) async throws -> EnginePage {
        if page == nil { applyRepoFolders() }
        var result = try await inner.workingSet(page: page)
        if result.next == nil { result.items += snapshot().items }
        return result
    }

    public func currentCursor() async throws -> String {
        let repos = applyRepoFolders()
        let cursor = try await inner.currentCursor()
        return GeneratedAnchor(generated: snapshot().fingerprint, repos: repos, inner: cursor).encoded
    }

    public func changes(since cursor: String) async throws -> EngineChanges {
        let anchor = GeneratedAnchor(decoding: cursor)
        let repos = applyRepoFolders()
        // New repo folders change what the drive holds, and items listed before marks and locks
        // lack them: the system lists the drive again.
        guard anchor.repos == repos, anchor.marked else { throw EngineError.cursorExpired }
        var changes = try await inner.changes(since: anchor.inner)
        let snapshot = snapshot()
        if anchor.generated != snapshot.fingerprint {
            let current = Set(snapshot.items.map(\.id))
            let reported = Set(changes.updated.map(\.id))
            changes.updated += snapshot.items.filter { !reported.contains($0.id) }
            let maybeGone = lock.withLock { listed }.union(GeneratedIds.known.map(GeneratedIds.id)).union(snapshot.gone)
            changes.deleted += maybeGone.subtracting(current).sorted()
            lock.withLock { listed = current }
        }
        changes.cursor = GeneratedAnchor(generated: snapshot.fingerprint, repos: repos, inner: changes.cursor).encoded
        return changes
    }

    // MARK: Content and changes

    public func download(id: String, to destination: URL, progress: EngineProgress?) async throws -> EngineItem {
        guard GeneratedIds.path(of: id) != nil else { return try await inner.download(id: id, to: destination, progress: progress) }
        let snapshot = snapshot()
        guard let item = snapshot.item(id) else { throw EngineError.notFound }
        if item.kind == .folder {
            try? FileManager.default.removeItem(at: destination)
            try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
            return item
        }
        guard let source = snapshot.files[id] else { throw EngineError.notFound }
        // The bytes only: the app's copy is locked (`uchg`), and a copy of its flags would lock the system's file too.
        let data = try Data(contentsOf: source)
        try? FileManager.default.removeItem(at: destination)
        try data.write(to: destination)
        _ = progress?(Int64(data.count), Int64(data.count))
        return item
    }

    public func create(parentId: String, name: String, kind: EngineItem.Kind, contents: URL?, modified: Date?,
                       progress: EngineProgress?) async throws -> EngineWriteResult {
        // Nothing is made inside a generated folder: it is Otterflo's.
        if GeneratedIds.path(of: parentId) != nil { throw EngineError.forbidden }
        return try await inner.create(parentId: parentId, name: name, kind: kind, contents: contents, modified: modified, progress: progress)
    }

    /// A generated item doesn't change: the answer is the item as it is, with its content fetched
    /// again when that was what changed, so the system puts it back.
    public func modify(id: String, baseVersion: EngineVersion, change: EngineChange, progress: EngineProgress?) async throws -> EngineWriteResult {
        guard GeneratedIds.path(of: id) != nil else {
            return try await inner.modify(id: id, baseVersion: baseVersion, change: change, progress: progress)
        }
        guard let item = snapshot().item(id) else { throw EngineError.notFound }
        return EngineWriteResult(item: item, refetchContent: change.contents != nil && item.kind == .file)
    }

    public func delete(id: String, baseVersion: EngineVersion) async throws {
        guard GeneratedIds.path(of: id) != nil else { return try await inner.delete(id: id, baseVersion: baseVersion) }
        // The system puts it back.
        throw EngineError.deletionRejected
    }

    public func isNeverSynced(parentId: String, name: String) async -> Bool {
        // The app may have just listed a repo folder, and makes its link next.
        applyRepoFolders()
        return await inner.isNeverSynced(parentId: parentId, name: name)
    }

    public func startFeed(listener: EngineFeedListener) { inner.startFeed(listener: listener) }
    public func stopFeed() { inner.stopFeed() }
    public func status() async -> EngineStatus { await inner.status() }
    public func setRepoFolders(_ paths: [String]) -> Bool { inner.setRepoFolders(paths) }
}
