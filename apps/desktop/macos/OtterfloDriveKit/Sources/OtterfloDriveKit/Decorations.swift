import FileProvider

/// Finder's badges for drive items (board D12): On this Mac, Syncing, Conflict, and the labels
/// "Kept on this Mac" and "Changed here and in Otterflo" beside the name. Online-only items need
/// none: Finder shows its own cloud for them.
///
/// Each identifier is `<extension bundle id>.<name>` and is declared under `NSFileProviderDecorations`
/// in the extension's Info.plist (`Config/Extension-Info.plist`), with the system badge it shows.
/// Finder shows only the first badge and the first label, so the order below is the priority.
public enum Decoration: String, CaseIterable, Sendable {
    /// Badge: the system's warning triangle.
    case conflict
    /// Label beside the name.
    case conflictLabel
    /// Badge: the system's syncing arrows.
    case syncing
    /// Badge: the system's checkmark.
    case onThisMac
    /// Label beside the name of a kept folder or file.
    case keptLabel

    public func identifier(prefix: String) -> NSFileProviderItemDecorationIdentifier {
        NSFileProviderItemDecorationIdentifier(rawValue: "\(prefix).\(rawValue)")
    }
}

/// What decides an item's badges.
public struct BadgeState: Equatable, Sendable {
    public var syncState: EngineItem.SyncState
    /// Kept on this Mac by itself (not only through a folder above it).
    public var isKept: Bool
    /// Its content is on this Mac (the system told us it is materialized).
    public var isOnThisMac: Bool

    public init(syncState: EngineItem.SyncState, isKept: Bool, isOnThisMac: Bool) {
        self.syncState = syncState
        self.isKept = isKept
        self.isOnThisMac = isOnThisMac
    }

    /// The decorations for these states, most important first.
    public var decorations: [Decoration] {
        switch syncState {
        case .conflict:
            return [.conflict, .conflictLabel]
        case .uploading, .downloading:
            return isKept ? [.syncing, .keptLabel] : [.syncing]
        case .error:
            // Finder shows the upload or download error itself.
            return isKept ? [.keptLabel] : []
        case .upToDate:
            var result: [Decoration] = []
            if isKept || isOnThisMac { result.append(.onThisMac) }
            if isKept { result.append(.keptLabel) }
            return result
        }
    }
}
