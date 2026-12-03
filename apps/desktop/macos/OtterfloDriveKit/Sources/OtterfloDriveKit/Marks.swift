import Foundation

// Marks and locks on the drive (contracts/desktop.md, "Marks and locks on the drive"): the folders
// Finder draws with Otterflo's glyphs, and the items that are Otterflo's own, which the drive
// gives no write, rename, move or delete capability.
//
// A special folder is marked by the plain file inside it, never by a file ending
// (contracts/design.md, "Marked by design.json"; contracts/tasks-api.md):
//
// - a folder named `tasks` anywhere below a team folder: the board glyph;
// - the team's `projects` folder, and a folder holding `project.md`: the project glyph;
// - a folder holding `design.json`, or still named `<name>.design` from before the one-time
//   rename: the design glyph.
//
// The sync engine works these out from its tree (crates/otterflo-sync, `marks.rs`) and hands
// them over with each item; this is the same rule for the dev engine, which has a folder for a
// tree. Names compare without regard to ASCII case. Team folders keep their own look.

/// A folder drawn with one of Otterflo's glyphs (a `FolderBadge` decoration).
public enum FolderMark: String, Equatable, Sendable, CaseIterable {
    /// A `tasks` folder below a team folder: the board glyph.
    case tasks
    /// The team's `projects` folder: the project glyph.
    case projects
    /// A folder holding `project.md`: the project glyph.
    case project
    /// A folder holding `design.json`: the shapes glyph.
    case design
}

/// What the drive keeps from changing, because Otterflo owns it.
public enum ItemLock: String, Equatable, Sendable {
    /// A design's `design.json` or `index.html`: no write, rename, move or delete.
    case otterflosFile
    /// A team's `tasks` or `projects` folder: no rename, move or delete. What is in it is the person's.
    case fixedFolder
}

public enum Marks {
    public static let projectFile = "project.md"
    public static let designFile = "design.json"
    public static let designIndex = "index.html"

    /// What a folder holds directly that marks it.
    public struct Holds: Equatable, Sendable {
        public var design: Bool
        public var project: Bool
        public init(design: Bool = false, project: Bool = false) {
            self.design = design
            self.project = project
        }

        /// From the names directly in the folder (files only).
        public init(fileNames: [String]) {
            self.init(
                design: fileNames.contains { $0.caseInsensitiveCompare(Marks.designFile) == .orderedSame },
                project: fileNames.contains { $0.caseInsensitiveCompare(Marks.projectFile) == .orderedSame }
            )
        }
    }

    static func parts(_ path: String) -> [Substring] {
        path.split(separator: "/", omittingEmptySubsequences: true)
    }

    static func same(_ name: Substring, _ other: String) -> Bool {
        name.caseInsensitiveCompare(other) == .orderedSame
    }

    /// The mark of the folder at `path` (`Marketing/Social posts`, relative to the drive or with a
    /// leading slash), from what it holds.
    public static func folderMark(path: String, holds: Holds) -> FolderMark? {
        let parts = parts(path)
        guard parts.count >= 2, let name = parts.last else { return nil }
        if parts.count == 2 && same(name, "tasks") { return .tasks }
        if parts.count == 2 && same(name, "projects") { return .projects }
        if holds.design || hasLegacyDesignEnding(name) { return .design }
        if holds.project { return .project }
        if same(name, "tasks") { return .tasks }
        return nil
    }

    static func hasLegacyDesignEnding(_ name: Substring) -> Bool {
        let ending = ".design"
        return name.count > ending.count && name.lowercased().hasSuffix(ending)
    }

    /// Whether the folder at `path` is a team's `tasks` or `projects` folder.
    public static func isFixedFolder(path: String) -> Bool {
        let parts = parts(path)
        return parts.count == 2 && (same(parts[1], "tasks") || same(parts[1], "projects"))
    }

    /// Whether a file of this name is Otterflo's when its folder is a design.
    public static func isDesignFileName(_ name: String) -> Bool {
        name.caseInsensitiveCompare(designFile) == .orderedSame || name.caseInsensitiveCompare(designIndex) == .orderedSame
    }

    /// The lock of the item at `path`: a fixed folder, or a design's own file (`parentIsDesign`).
    public static func lock(path: String, kind: EngineItem.Kind, parentIsDesign: Bool) -> ItemLock? {
        switch kind {
        case .folder:
            return isFixedFolder(path: path) ? .fixedFolder : nil
        case .file:
            let name = parts(path).last.map(String.init) ?? ""
            return parentIsDesign && isDesignFileName(name) ? .otterflosFile : nil
        }
    }

    /// Whether a file of this name, added or removed, changes its folder's mark.
    public static func marksItsFolder(_ name: String) -> Bool {
        name.caseInsensitiveCompare(designFile) == .orderedSame || name.caseInsensitiveCompare(projectFile) == .orderedSame
    }

    /// Added to an item's metadata version, so the system reads a mark or a lock that changed
    /// without a rename as new metadata (the engine's `marks::version_tag`).
    public static func versionTag(mark: FolderMark?, lock: ItemLock?) -> String {
        switch (mark, lock) {
        case (.tasks?, _?): return ".tl"
        case (.projects?, _?): return ".pl"
        case (.tasks?, nil): return ".t"
        case (.projects?, nil): return ".s"
        case (.project?, _): return ".p"
        case (.design?, _): return ".d"
        case (nil, .otterflosFile?): return ".o"
        case (nil, .fixedFolder?): return ".f"
        case (nil, nil): return ""
        }
    }

    /// What a locked item may do, for a person who can write its team folder: a fixed folder
    /// still takes new files; a design's own file is read only.
    public static func capabilities(_ lock: ItemLock) -> EngineCapabilities {
        switch lock {
        case .fixedFolder:
            return EngineCapabilities(read: true, write: false, rename: false, reparent: false, delete: false, addChildren: true)
        case .otterflosFile:
            return EngineCapabilities(read: true, write: false, rename: false, reparent: false, delete: false, addChildren: false)
        }
    }
}
