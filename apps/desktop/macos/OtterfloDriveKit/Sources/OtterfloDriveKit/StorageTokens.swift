import Foundation
import Security

/// An account's session token (contracts/desktop.md, "Signing in"): a Better Auth session made by
/// desktop sign-in, which the app keeps in the Keychain.
public protocol SessionTokenProvider: Sendable {
    func sessionToken(userId: String) throws -> String
}

/// Reads the session token the app stored: a generic password in the data protection keychain,
/// service `com.otterflo.desktop.session`, account = the user id, in the shared access group.
public struct KeychainSessionTokens: SessionTokenProvider {
    public let accessGroup: String?
    public init(accessGroup: String?) { self.accessGroup = accessGroup }

    public func sessionToken(userId: String) throws -> String {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: SessionKeychainItem.service,
            kSecAttrAccount as String: userId,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecUseDataProtectionKeychain as String: true,
        ]
        if let accessGroup, !accessGroup.isEmpty { query[kSecAttrAccessGroup as String] = accessGroup }
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data, let token = String(data: data, encoding: .utf8),
              !token.isEmpty
        else { throw EngineError.notAuthenticated }
        return token
    }
}

/// Mints storage tokens for one drive with `POST /v1/workspaces/:id/storage-token`, labeled with
/// this Mac's name, and for Claude Code when the engine asks. Each label's token is kept until a
/// minute before it expires (contracts/product-api.md, "Storage access tokens").
public final class StorageTokenClient: StorageTokenSource, @unchecked Sendable {
    public static let refreshMargin: TimeInterval = 60
    /// The API accepts device names up to 64 characters.
    public static let maxDevice = 64

    private let apiUrl: URL
    private let workspaceId: String
    private let userId: String
    private let device: String
    private let sessions: SessionTokenProvider
    private let urlSession: URLSession
    private let now: @Sendable () -> Date
    private let cache = TokenCache()

    public init(
        apiUrl: URL, workspaceId: String, userId: String, device: String, sessions: SessionTokenProvider,
        urlSession: URLSession = .shared, now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.apiUrl = apiUrl
        self.workspaceId = workspaceId
        self.userId = userId
        self.device = String(device.prefix(Self.maxDevice))
        self.sessions = sessions
        self.urlSession = urlSession
        self.now = now
    }

    public func storageToken(label: StorageTokenLabel) async throws -> StorageToken {
        let at = now()
        if let cached = await cache.token(for: label), cached.expiresAt.timeIntervalSince(at) > Self.refreshMargin {
            return cached
        }
        let token = try await mint(label: label)
        await cache.set(token, for: label)
        return token
    }

    /// Forgets every token, after the account signed in again.
    public func reset() async { await cache.clear() }

    /// A ticket to move a node into another team folder (`POST /v1/workspaces/:id/move-tickets`).
    public func moveTicket(nodeId: String, parentId: String) async throws -> String {
        let url = apiUrl.appendingPathComponent("v1/workspaces").appendingPathComponent(workspaceId)
            .appendingPathComponent("move-tickets")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(try sessions.sessionToken(userId: userId))", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["nodeId": nodeId, "parentId": parentId], options: [.sortedKeys])
        let data = try await send(request)
        guard let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let ticket = body["ticket"] as? String else {
            throw EngineError.other("move-tickets answered an unexpected body")
        }
        return ticket
    }

    /// Sends a request to the API; errors as `EngineError`.
    private func send(_ request: URLRequest) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await urlSession.data(for: request)
        } catch {
            throw EngineError.offline
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch status {
        case 200..<300: return data
        case 401: throw EngineError.notAuthenticated
        case 403, 404: throw EngineError.forbidden
        case 500...: throw EngineError.offline
        default: throw EngineError.other("\(request.url?.lastPathComponent ?? "the API") answered \(status)")
        }
    }

    func request(label: StorageTokenLabel, session: String) throws -> URLRequest {
        let url = apiUrl.appendingPathComponent("v1/workspaces").appendingPathComponent(workspaceId)
            .appendingPathComponent("storage-token")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(session)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        var body: [String: String] = ["device": device]
        if label == .claudeCode { body["agent"] = "claude-code" }
        request.httpBody = try JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
        return request
    }

    private func mint(label: StorageTokenLabel) async throws -> StorageToken {
        let session = try sessions.sessionToken(userId: userId)
        return try Self.decode(try await send(request(label: label, session: session)))
    }

    struct Body: Decodable {
        var token: String
        var expiresAt: String
        var storageUrl: String
    }

    static func decode(_ data: Data) throws -> StorageToken {
        guard let body = try? JSONDecoder().decode(Body.self, from: data),
              let expiresAt = parseDate(body.expiresAt), let storageUrl = URL(string: body.storageUrl)
        else { throw EngineError.other("storage-token answered an unexpected body") }
        return StorageToken(token: body.token, expiresAt: expiresAt, storageUrl: storageUrl)
    }

    /// `2026-11-25T09:41:00.000Z`, with or without fractions of a second.
    static func parseDate(_ text: String) -> Date? {
        let withFractions = ISO8601DateFormatter()
        withFractions.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFractions.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }
}

private actor TokenCache {
    private var tokens: [StorageTokenLabel: StorageToken] = [:]
    func token(for label: StorageTokenLabel) -> StorageToken? { tokens[label] }
    func set(_ token: StorageToken, for label: StorageTokenLabel) { tokens[label] = token }
    func clear() { tokens = [:] }
}
