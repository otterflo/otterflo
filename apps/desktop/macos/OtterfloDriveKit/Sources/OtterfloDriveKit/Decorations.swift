import FileProvider

/// Finder's badges for drive items (board D12): On this Mac, Syncing, Conflict, and the labels
/// "Kept on this Mac" and "Changed here and in Otterflo" beside the name. Online-only items need
/// none: Finder shows its own cloud for them. Marked folders get Otterflo's glyph embossed on the
/// folder icon (contracts/desktop.md, "Marks and locks on the drive").
///
/// Each identifier is `<extension bundle id>.<name>` and is declared under `NSFileProviderDecorations`
/// in the extension's Info.plist (`Config/Extension-Info.plist`), with the badge it shows: the
/// system's, or for a folder glyph a type of the extension's own (`<bundle id>.badge.<glyph>`,
/// declared under `UTExportedTypeDeclarations` with its icon file in `Extension/`). Finder shows
/// only the first of each category (badge, label, folder badge), so the order below is the priority.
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
    /// Folder badge: the board glyph, on a `tasks` folder.
    case tasksFolder
    /// Folder badge: the project glyph (a folder with a tick), on the team's `projects` folder and
    /// on each project's.
    case projectFolder
    /// Folder badge: the shapes glyph, on a design.
    case designFolder

    /// The folder badge for a mark.
    public static func folderBadge(_ mark: FolderMark) -> Decoration {
        switch mark {
        case .tasks: return .tasksFolder
        case .projects, .project: return .projectFolder
        case .design: return .designFolder
        }
    }

    /// The glyph's badge type, for the folder badges: `<bundle id>.badge.<glyph>`.
    public var glyph: String? {
        switch self {
        case .tasksFolder: return "tasks"
        case .projectFolder: return "project"
        case .designFolder: return "design"
        default: return nil
        }
    }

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
    /// A folder's glyph.
    public var mark: FolderMark?

    public init(syncState: EngineItem.SyncState, isKept: Bool, isOnThisMac: Bool, mark: FolderMark? = nil) {
        self.syncState = syncState
        self.isKept = isKept
        self.isOnThisMac = isOnThisMac
        self.mark = mark
    }

    /// The decorations for these states, most important first. A folder's glyph is a category of
    /// its own, so it never hides a badge or a label.
    public var decorations: [Decoration] {
        let glyph = mark.map { [Decoration.folderBadge($0)] } ?? []
        return glyph + states
    }

    private var states: [Decoration] {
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
