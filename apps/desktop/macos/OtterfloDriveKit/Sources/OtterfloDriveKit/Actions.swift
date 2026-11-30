import FileProvider

/// Finder's right-click actions on drive items (board D12). Each is declared under
/// `NSExtensionFileProviderActions` in the extension's Info.plist, with an activation rule that
/// decides when Finder shows it; the identifier there is `<extension bundle id>.<raw value>`.
public enum DriveAction: String, CaseIterable, Sendable {
    case openInOtterflo = "action.open-in-otterflo"
    case openInClaudeCode = "action.open-in-claude-code"
    case keepOnThisMac = "action.keep-on-this-mac"
    case removeDownload = "action.remove-download"
    case copyLink = "action.copy-link"

    public func identifier(prefix: String) -> NSFileProviderExtensionActionIdentifier {
        NSFileProviderExtensionActionIdentifier(rawValue: "\(prefix).\(rawValue)")
    }

    public init?(identifier: NSFileProviderExtensionActionIdentifier, prefix: String) {
        let raw = identifier.rawValue
        guard raw.hasPrefix(prefix + ".") else { return nil }
        self.init(rawValue: String(raw.dropFirst(prefix.count + 1)))
    }
}

/// What an action does, worked out before anything happens, so it can be tested.
public enum ActionEffect: Equatable, Sendable {
    /// Open a URL: a deep link into the app.
    case open(URL)
    case copyToPasteboard(String)
    /// Change "Keep on this Mac" for these items, then tell the system their content policy changed.
    case setKept([String], Bool)
    /// Let the system remove these items' downloaded content.
    case evict([String])
}

public enum ActionPlanError: Error, Equatable {
    case noItems
    case noLink
}

public enum ActionPlanner {
    /// The effects of `action` on `items` (in Finder's order) in `drive`.
    public static func effects(
        of action: DriveAction, items: [EngineItem], rootId: String, drive: DriveRecord
    ) throws -> [ActionEffect] {
        guard let first = items.first else { throw ActionPlanError.noItems }
        switch action {
        case .openInOtterflo:
            let path = Links.webPath(workspaceSlug: drive.workspaceSlug, item: first, isRoot: first.id == rootId)
            return [.open(Links.openInOtterflo(path: path, userId: drive.userId, workspaceId: drive.workspaceId, nodeId: first.id))]
        case .openInClaudeCode:
            return [.open(Links.openInClaudeCode(userId: drive.userId, workspaceId: drive.workspaceId, nodeId: first.id))]
        case .copyLink:
            let links = items.compactMap {
                Links.webLink(webUrl: drive.webUrl, workspaceSlug: drive.workspaceSlug, item: $0, isRoot: $0.id == rootId)
            }
            guard !links.isEmpty else { throw ActionPlanError.noLink }
            return [.copyToPasteboard(links.map(\.absoluteString).joined(separator: "\n"))]
        case .keepOnThisMac:
            return [.setKept(items.map(\.id), true)]
        case .removeDownload:
            let ids = items.map(\.id)
            return [.setKept(ids, false), .evict(ids)]
        }
    }
}
