import Foundation

// The sync engine as the extension sees it (contracts/desktop.md, "The sync engine").
//
// The real engine is `crates/otterflo-sync` (`DriveEngine`, README in that crate), reached through
// the Swift bindings UniFFI generates into `apps/desktop/macos/Generated/`. The extension talks to
// this protocol only; `UniFFIEngine` in the extension's target adapts `DriveEngine` to it, and
// `DevEngine` stands in for it in Debug builds and tests. Every File Provider call goes through one
// of these methods.

/// A file or folder in a drive. Its id is the node id; the root is the workspace.
public struct EngineItem: Equatable, Sendable {
    public enum Kind: String, Sendable { case file, folder }

    /// Where an item is in syncing, for its badge.
    public enum SyncState: Equatable, Sendable {
        case upToDate
        /// A local change waits to upload, or is uploading.
        case uploading
        /// A newer version is downloading.
        case downloading
        /// The file changed here and in Otterflo (a `409` on commit). The engine kept both.
        case conflict
        case error(String)
    }

    public var id: String
    /// nil for the root.
    public var parentId: String?
    public var name: String
    public var kind: Kind
    /// Bytes, for files.
    public var size: Int64?
    /// The node's version; for a folder, its change counter.
    public var version: String
    /// Changes when only the name or the parent changes. Defaults to `version`.
    public var metadataVersion: String
    public var created: Date?
    public var modified: Date?
    public var childCount: Int?
    public var syncState: SyncState
    /// False when the person's token can only read this item's team folder.
    public var canWrite: Bool
    /// What the engine allows; when nil, worked out from `canWrite` and where the item is.
    public var capabilities: EngineCapabilities?
    /// The display name of whoever changed it last, for Finder's "Last modified by".
    public var lastEditor: String?
    /// The glyph Finder draws on a folder (contracts/desktop.md, "Marks and locks on the drive").
    public var mark: FolderMark?
    /// Otterflo's own: `capabilities` leave out what it can't do, and a change that reaches the
    /// extension anyway is put back.
    public var lock: ItemLock?
    /// Left out of Finder (`NSFileProviderFileSystemFlags.hidden`): the generated AGENTS.md and
    /// CLAUDE.md at the drive's top, which agents open by name.
    public var hidden: Bool

    public init(
        id: String, parentId: String?, name: String, kind: Kind, size: Int64? = nil,
        version: String, metadataVersion: String? = nil, created: Date? = nil, modified: Date? = nil,
        childCount: Int? = nil, syncState: SyncState = .upToDate, canWrite: Bool = true,
        capabilities: EngineCapabilities? = nil, lastEditor: String? = nil, mark: FolderMark? = nil,
        lock: ItemLock? = nil, hidden: Bool = false
    ) {
        self.id = id
        self.parentId = parentId
        self.name = name
        self.kind = kind
        self.size = size
        self.version = version
        self.metadataVersion = metadataVersion ?? version
        self.created = created
        self.modified = modified
        self.childCount = childCount
        self.syncState = syncState
        self.canWrite = canWrite
        self.capabilities = capabilities
        self.lastEditor = lastEditor
        self.mark = mark
        self.lock = lock
        self.hidden = hidden
    }

    public var fullVersion: EngineVersion { EngineVersion(content: version, metadata: metadataVersion) }
}

/// An item's version as File Provider holds it: content and metadata, each UTF-8 in
/// `NSFileProviderItemVersion`.
public struct EngineVersion: Equatable, Sendable {
    public var content: String
    public var metadata: String
    public init(content: String, metadata: String) {
        self.content = content
        self.metadata = metadata
    }
}

public struct EngineCapabilities: Equatable, Sendable {
    public var read: Bool
    public var write: Bool
    public var rename: Bool
    public var reparent: Bool
    public var delete: Bool
    public var addChildren: Bool
    public init(read: Bool, write: Bool, rename: Bool, reparent: Bool, delete: Bool, addChildren: Bool) {
        self.read = read
        self.write = write
        self.rename = rename
        self.reparent = reparent
        self.delete = delete
        self.addChildren = addChildren
    }
}

/// One page of a folder's children (`GET /v1/tree?under=&depth=1`).
public struct EnginePage: Equatable, Sendable {
    public var items: [EngineItem]
    /// nil on the last page.
    public var next: String?
    public init(items: [EngineItem], next: String?) {
        self.items = items
        self.next = next
    }
}

/// Changes since a cursor (`GET /v1/tree?since=<cursor>`).
public struct EngineChanges: Equatable, Sendable {
    public var updated: [EngineItem]
    public var deleted: [String]
    public var cursor: String
    public var hasMore: Bool
    public init(updated: [EngineItem], deleted: [String], cursor: String, hasMore: Bool) {
        self.updated = updated
        self.deleted = deleted
        self.cursor = cursor
        self.hasMore = hasMore
    }
}

/// What a write did. On a conflict the engine keeps Otterflo's version as the item, so the system
/// must fetch its content again, and uploads the local one beside it as `<name> (<device>).<ext>`.
public struct EngineWriteResult: Equatable, Sendable {
    public var item: EngineItem
    public var refetchContent: Bool
    /// The copy with this Mac's content, when there was a conflict.
    public var conflictCopyId: String?
    public init(item: EngineItem, refetchContent: Bool = false, conflictCopyId: String? = nil) {
        self.item = item
        self.refetchContent = refetchContent
        self.conflictCopyId = conflictCopyId
    }
}

/// What changed in a modify. Only the fields set are applied.
public struct EngineChange: Equatable, Sendable {
    public var newName: String?
    public var newParentId: String?
    public var contents: URL?
    public var modified: Date?
    public init(newName: String? = nil, newParentId: String? = nil, contents: URL? = nil, modified: Date? = nil) {
        self.newName = newName
        self.newParentId = newParentId
        self.contents = contents
        self.modified = modified
    }
    public var isEmpty: Bool { newName == nil && newParentId == nil && contents == nil && modified == nil }
}

/// A file changed here and in Otterflo (board D15): the engine kept Otterflo's version as the
/// file and this Mac's beside it. Paths are relative to the drive's folder.
public struct EngineConflict: Equatable, Sendable, Codable {
    public var path: String
    public var copy: String
    public var at: Date?
    public init(path: String, copy: String, at: Date? = nil) {
        self.path = path
        self.copy = copy
        self.at = at
    }
}

/// The drive's state for the menu bar and Settings › This Mac (`syncStatus()` in the bridge).
public struct EngineStatus: Equatable, Sendable, Codable {
    public enum State: String, Sendable, Codable { case upToDate, syncing, offline, signedOut, error }
    public var state: State
    public var pending: Int
    public var conflicts: [EngineConflict]
    public var message: String?
    public init(state: State, pending: Int = 0, conflicts: [EngineConflict] = [], message: String? = nil) {
        self.state = state
        self.pending = pending
        self.conflicts = conflicts
        self.message = message
    }
}

public enum EngineError: Error, Equatable, Sendable {
    case notFound
    /// The account's session is gone (signed out, revoked or expired).
    case notAuthenticated
    case offline
    /// The tree cursor is too old: enumerate again from the start.
    case cursorExpired
    /// Another item already has this name in the folder.
    case nameCollision
    /// The token doesn't allow this (`403`).
    case forbidden
    case quotaExceeded
    /// A name that never syncs (contracts/desktop.md, "Never synced").
    case neverSynced
    /// A delete based on an older version than Otterflo's: the file stays.
    case deletionRejected
    case canceled
    case other(String)
}

/// Storage tokens for the drive's workspace (`POST /v1/workspaces/:id/storage-token`). The extension
/// implements it; the engine asks for a token labeled for Claude Code when it commits a change the
/// hook reported (contracts/desktop.md, "Agent and device labels").
public protocol StorageTokenSource: AnyObject, Sendable {
    func storageToken(label: StorageTokenLabel) async throws -> StorageToken
}

public enum StorageTokenLabel: String, Sendable, Hashable {
    /// The person on this Mac: `{ device }`.
    case person
    /// Claude Code on this Mac: `{ agent: "claude-code", device }`.
    case claudeCode
}

public struct StorageToken: Equatable, Sendable {
    public var token: String
    public var expiresAt: Date
    public var storageUrl: URL
    public init(token: String, expiresAt: Date, storageUrl: URL) {
        self.token = token
        self.expiresAt = expiresAt
        self.storageUrl = storageUrl
    }
}

/// Bytes done of a download or upload, and the total. Returning false cancels it.
public typealias EngineProgress = @Sendable (_ completed: Int64, _ total: Int64) -> Bool

/// The live feed (`/v1/feed`): called when something in the workspace changed.
public protocol EngineFeedListener: AnyObject, Sendable {
    func engineDidChange()
}

public protocol SyncEngine: AnyObject, Sendable {
    /// The root's node id: the workspace.
    var rootId: String { get }

    func item(id: String) async throws -> EngineItem
    func children(of parentId: String, page: String?) async throws -> EnginePage
    /// Every item of the drive, a page at a time; the first page sets the cursor to match.
    func workingSet(page: String?) async throws -> EnginePage
    func currentCursor() async throws -> String
    func changes(since cursor: String) async throws -> EngineChanges

    /// Downloads the item's current version to `destination` (a file, or a folder's package root).
    func download(id: String, to destination: URL, progress: EngineProgress?) async throws -> EngineItem
    func create(parentId: String, name: String, kind: EngineItem.Kind, contents: URL?, modified: Date?,
                progress: EngineProgress?) async throws -> EngineWriteResult
    /// `baseVersion` is the version the change was made on; a newer one in Otterflo is a conflict.
    func modify(id: String, baseVersion: EngineVersion, change: EngineChange, progress: EngineProgress?) async throws -> EngineWriteResult
    /// A soft delete in Otterflo, restorable from version history.
    func delete(id: String, baseVersion: EngineVersion) async throws

    /// Whether a new item never syncs (`.DS_Store`, `.claude/settings.local.json`, swap files…), or
    /// is at a repo folder's path or in one, such as the app's link to the repo's clone.
    func isNeverSynced(parentId: String, name: String) async -> Bool

    /// Keeps `listener` until `stopFeed`: the caller may hold no other reference to it.
    func startFeed(listener: EngineFeedListener)
    func stopFeed()
    func status() async -> EngineStatus

    /// The workspace's repo folders (`/Development/web`): the drive leaves them out, with everything
    /// in them, so the app's link to a clone outside the drive can take each one's path; a folder
    /// holding one can't be renamed, moved or deleted (contracts/desktop.md, "Repo folders on a
    /// drive"). Returns whether they changed.
    func setRepoFolders(_ paths: [String]) -> Bool
}

public extension SyncEngine {
    /// An engine without repo folders of its own (a test's) keeps every item as it is.
    func setRepoFolders(_ paths: [String]) -> Bool { false }
}

/// Where an item is against the repo folders, as `crates/otterflo-sync` (`repo_place`) works it out.
public enum RepoPlace: Equatable, Sendable {
    case outside
    /// A folder with a repo folder inside it: it can't be renamed, moved or deleted.
    case holds
    /// A repo folder, or in one: left out of the drive (and nothing could change there).
    case inside

    /// `path` and `repos` are workspace paths (`/Development/web`), compared without regard to case.
    public static func of(_ path: String, repos: [String]) -> RepoPlace {
        let path = "/" + path.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if path == "/" { return .outside }
        var place = RepoPlace.outside
        for repo in repos {
            let repo = "/" + repo.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if repo == "/" { continue }
            if path == repo || path.hasPrefix(repo + "/") { return .inside }
            if repo.hasPrefix(path + "/") { place = .holds }
        }
        return place
    }

    /// What an item there may do, for a person who can write its team folder.
    public func capabilities(kind: EngineItem.Kind) -> EngineCapabilities? {
        switch self {
        case .outside:
            return nil
        case .holds:
            return EngineCapabilities(read: true, write: kind == .file, rename: false, reparent: false, delete: false, addChildren: kind == .folder)
        case .inside:
            return EngineCapabilities(read: true, write: false, rename: false, reparent: false, delete: false, addChildren: false)
        }
    }
}
