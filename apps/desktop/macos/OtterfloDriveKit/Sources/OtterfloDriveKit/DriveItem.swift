import FileProvider
import UniformTypeIdentifiers

/// Engine ids ↔ File Provider identifiers. The root's node id is the system's root container.
public struct ItemIdentifiers: Sendable {
    public let rootId: String
    public init(rootId: String) { self.rootId = rootId }

    public func fileProvider(_ engineId: String) -> NSFileProviderItemIdentifier {
        engineId == rootId ? .rootContainer : NSFileProviderItemIdentifier(engineId)
    }

    /// nil for the trash and the working set, which have no node.
    public func engine(_ identifier: NSFileProviderItemIdentifier) -> String? {
        switch identifier {
        case .rootContainer: return rootId
        case .trashContainer, .workingSet: return nil
        default: return identifier.rawValue
        }
    }
}

/// An engine item as File Provider sees it.
public final class DriveItem: NSObject, NSFileProviderItemProtocol, NSFileProviderItemDecorating {
    public let item: EngineItem
    public let badges: BadgeState
    private let ids: ItemIdentifiers
    private let decorationPrefix: String

    public init(_ item: EngineItem, ids: ItemIdentifiers, isKept: Bool, isOnThisMac: Bool, decorationPrefix: String) {
        self.item = item
        self.ids = ids
        self.decorationPrefix = decorationPrefix
        badges = BadgeState(syncState: item.syncState, isKept: isKept, isOnThisMac: isOnThisMac,
                            mark: item.kind == .folder ? item.mark : nil)
    }

    public var isRoot: Bool { item.id == ids.rootId }
    /// A top-level folder: a team folder, made and named in Otterflo only.
    public var isTeamFolder: Bool { item.parentId == ids.rootId }

    public var itemIdentifier: NSFileProviderItemIdentifier { ids.fileProvider(item.id) }

    public var parentItemIdentifier: NSFileProviderItemIdentifier {
        guard let parentId = item.parentId else { return .rootContainer }
        return ids.fileProvider(parentId)
    }

    /// File Provider needs a name for the root too: the workspace's.
    public var filename: String { item.name.isEmpty ? "Otterflo" : item.name }

    public var contentType: UTType { Self.contentType(name: item.name, kind: isRoot ? .folder : item.kind) }

    /// Every folder is a plain folder: a design is one too, marked by its `design.json` and drawn
    /// with the design glyph (contracts/desktop.md, "Marks and locks on the drive").
    public static func contentType(name: String, kind: EngineItem.Kind) -> UTType {
        let ext = (name as NSString).pathExtension.lowercased()
        switch kind {
        case .folder:
            return .folder
        case .file:
            if ext.isEmpty { return .data }
            return UTType(filenameExtension: ext) ?? .data
        }
    }

    public var capabilities: NSFileProviderItemCapabilities {
        if let given = item.capabilities { return Self.capabilities(given, kind: isRoot ? .folder : item.kind) }
        var caps: NSFileProviderItemCapabilities = [.allowsReading]
        if item.kind == .folder || isRoot { caps.insert(.allowsContentEnumerating) }
        if isRoot { return caps }
        guard item.canWrite else { return caps }
        // Writing a folder means adding to it.
        caps.insert(.allowsWriting)
        if !isTeamFolder { caps.formUnion([.allowsRenaming, .allowsReparenting, .allowsDeleting]) }
        return caps
    }

    static func capabilities(_ given: EngineCapabilities, kind: EngineItem.Kind) -> NSFileProviderItemCapabilities {
        var caps: NSFileProviderItemCapabilities = []
        if given.read { caps.insert(kind == .folder ? [.allowsReading, .allowsContentEnumerating] : .allowsReading) }
        if kind == .folder ? given.addChildren : given.write { caps.insert(.allowsWriting) }
        if given.rename { caps.insert(.allowsRenaming) }
        if given.reparent { caps.insert(.allowsReparenting) }
        if given.delete { caps.insert(.allowsDeleting) }
        return caps
    }

    /// A hidden item's flags: the system's own for any item (read and write; execute, to open a
    /// folder), and hidden. Only a hidden item answers (`responds(to:)`): every other item keeps
    /// the system's defaults, as before. Its capabilities are as they were.
    public var fileSystemFlags: NSFileProviderFileSystemFlags {
        var flags: NSFileProviderFileSystemFlags = [.userReadable, .userWritable]
        if item.kind == .folder || isRoot { flags.insert(.userExecutable) }
        if item.hidden { flags.insert(.hidden) }
        return flags
    }

    override public func responds(to aSelector: Selector!) -> Bool {
        if aSelector == #selector(getter: NSFileProviderItemProtocol.fileSystemFlags) { return item.hidden }
        return super.responds(to: aSelector)
    }

    public var documentSize: NSNumber? { item.kind == .file ? item.size.map { NSNumber(value: $0) } : nil }
    public var childItemCount: NSNumber? { item.childCount.map { NSNumber(value: $0) } }
    /// Otterflo doesn't always know when a file was made; its last change stands in.
    public var creationDate: Date? { item.created ?? item.modified }
    public var contentModificationDate: Date? { item.modified }

    public var itemVersion: NSFileProviderItemVersion {
        NSFileProviderItemVersion(contentVersion: Data(item.version.utf8), metadataVersion: Data(item.metadataVersion.utf8))
    }

    public var mostRecentEditorNameComponents: PersonNameComponents? {
        guard let editor = item.lastEditor, !editor.isEmpty else { return nil }
        var components = PersonNameComponents()
        components.nickname = editor
        let parts = editor.split(separator: " ", maxSplits: 1).map(String.init)
        components.givenName = parts.first
        if parts.count > 1 { components.familyName = parts[1] }
        return components
    }

    /// Read by the actions' activation rules (`NSExtensionFileProviderActions`): `kept` on the item
    /// itself, and `kept.inherited`, which reaches everything inside it as `resolvedUserInfo`.
    public var userInfo: [AnyHashable: Any]? {
        badges.isKept ? [UserInfoKeys.kept: true, UserInfoKeys.keptInherited: true] : [:]
    }

    public var contentPolicy: NSFileProviderContentPolicy {
        if badges.isKept { return .downloadEagerlyAndKeepDownloaded }
        return isRoot ? .downloadLazily : .inherited
    }

    public var decorations: [NSFileProviderItemDecorationIdentifier]? {
        badges.decorations.map { $0.identifier(prefix: decorationPrefix) }
    }
}

public enum UserInfoKeys {
    public static let kept = "kept"
    public static let keptInherited = "kept.inherited"
}
