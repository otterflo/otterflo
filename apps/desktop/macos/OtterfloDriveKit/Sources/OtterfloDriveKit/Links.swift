import Foundation

/// Links the Finder actions make: deep links into the app (`otterflo://`) and the web address of a
/// file (contracts/web-addresses.md). The readable slug matches `readableSlug` in
/// `apps/web/src/lib/links.ts`, with the same examples in the tests.
public enum Links {
    public static let maxSlug = 60

    /// "Café Northwind!" → "cafe-northwind": accents dropped, lowercase, a dash for each run of
    /// other characters, at most 60 characters. Empty when nothing readable is left.
    public static func readableSlug(_ text: String?) -> String {
        let decomposed = (text ?? "").decomposedStringWithCompatibilityMapping
        let scalars = decomposed.unicodeScalars.filter { !(0x300...0x36F).contains($0.value) }
        let lowered = String(String.UnicodeScalarView(scalars)).lowercased()
        var slug = ""
        var pendingDash = false
        for scalar in lowered.unicodeScalars {
            let isReadable = ("a"..."z").contains(scalar) || ("0"..."9").contains(scalar)
            if isReadable {
                if pendingDash && !slug.isEmpty { slug.append("-") }
                pendingDash = false
                slug.unicodeScalars.append(scalar)
            } else {
                pendingDash = true
            }
        }
        if slug.count > maxSlug { slug = String(slug.prefix(maxSlug)) }
        while slug.hasSuffix("-") { slug.removeLast() }
        return slug
    }

    /// A UUID without its dashes, lowercase; anything else as it is.
    public static func compactId(_ id: String) -> String {
        let hex = id.replacingOccurrences(of: "-", with: "")
        let isUUID = UUID(uuidString: id) != nil || (hex.count == 32 && hex.allSatisfy(\.isHexDigit))
        return isUUID ? hex.lowercased() : id
    }

    /// "Launch plan", id → "launch-plan-4f0e…"; the id alone when the text leaves nothing.
    public static func slugWithId(_ text: String?, _ id: String) -> String {
        let slug = readableSlug(text)
        return slug.isEmpty ? compactId(id) : "\(slug)-\(compactId(id))"
    }

    /// A file's readable text: its name without a final `.md`.
    public static func fileSlugText(_ name: String) -> String {
        name.lowercased().hasSuffix(".md") ? String(name.dropLast(3)) : name
    }

    /// The web address of an item: the workspace's home for the root, else its Files page.
    public static func webLink(webUrl: String, workspaceSlug: String, item: EngineItem, isRoot: Bool) -> URL? {
        var base = webUrl
        while base.hasSuffix("/") { base.removeLast() }
        return URL(string: base + webPath(workspaceSlug: workspaceSlug, item: item, isRoot: isRoot))
    }

    /// `/w/fernway/files/launch-plan-4f0e…`, or `/w/fernway` for the root.
    public static func webPath(workspaceSlug: String, item: EngineItem, isRoot: Bool) -> String {
        let workspace = "/w/\(workspaceSlug)"
        return isRoot ? workspace : "\(workspace)/files/\(slugWithId(fileSlugText(item.name), item.id))"
    }

    /// `otterflo://open?path=/w/…&user=&ws=&node=`: the app opens the item's page in its window
    /// (`path`, a page of the web app), as the account and workspace given.
    public static func openInOtterflo(path: String, userId: String, workspaceId: String, nodeId: String) -> URL {
        var components = URLComponents()
        components.scheme = "otterflo"
        components.host = "open"
        components.queryItems = [URLQueryItem(name: "path", value: path)] + ids(userId, workspaceId, nodeId)
        return components.url!
    }

    /// `otterflo://claude-code?user=&ws=&node=`: the app opens the person's chosen app for Claude
    /// Code in the item's folder (contracts/desktop.md, "Claude Code", "Opening").
    public static func openInClaudeCode(userId: String, workspaceId: String, nodeId: String) -> URL {
        var components = URLComponents()
        components.scheme = "otterflo"
        components.host = "claude-code"
        components.queryItems = ids(userId, workspaceId, nodeId)
        return components.url!
    }

    private static func ids(_ userId: String, _ workspaceId: String, _ nodeId: String) -> [URLQueryItem] {
        [URLQueryItem(name: "user", value: userId), URLQueryItem(name: "ws", value: workspaceId), URLQueryItem(name: "node", value: nodeId)]
    }
}
