import XCTest
@testable import OtterfloDriveKit

/// Answers requests from a handler, and records them.
final class StubProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) -> (Int, Data))?
    nonisolated(unsafe) static var requests: [URLRequest] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var request = self.request
        if request.httpBody == nil, let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let n = stream.read(&buffer, maxLength: buffer.count)
                if n <= 0 { break }
                data.append(buffer, count: n)
            }
            stream.close()
            request.httpBody = data
        }
        Self.requests.append(request)
        let (status, body) = Self.handler?(request) ?? (500, Data())
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

struct FixedSession: SessionTokenProvider {
    var token: String?
    func sessionToken(userId: String) throws -> String {
        guard let token else { throw EngineError.notAuthenticated }
        return token
    }
}

final class Clock: @unchecked Sendable {
    var now = Date(timeIntervalSince1970: 1_795_600_000)
}

final class StorageTokensTests: XCTestCase {
    var urlSession: URLSession!
    let clock = Clock()

    override func setUp() {
        StubProtocol.requests = []
        StubProtocol.handler = nil
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        urlSession = URLSession(configuration: config)
    }

    func client(session: String? = "sess-123", device: String = "Priya’s Mac") -> StorageTokenClient {
        let clock = self.clock
        return StorageTokenClient(
            apiUrl: URL(string: "http://api.otterflo.localhost:4300")!, workspaceId: "ws1", userId: "u7Qm2Kx9",
            device: device, sessions: FixedSession(token: session), urlSession: urlSession, now: { clock.now }
        )
    }

    func answer(expiresIn seconds: TimeInterval, token: String = "jwt") {
        let expires = ISO8601DateFormatter.string(
            from: clock.now.addingTimeInterval(seconds), timeZone: TimeZone(identifier: "UTC")!,
            formatOptions: [.withInternetDateTime, .withFractionalSeconds]
        )
        StubProtocol.handler = { _ in
            (200, Data(#"{"token":"\#(token)","expiresAt":"\#(expires)","storageUrl":"http://storage.otterflo.localhost:4300"}"#.utf8))
        }
    }

    func body(_ request: URLRequest) throws -> [String: String] {
        try XCTUnwrap(try JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: String])
    }

    func testMintsWithTheSessionTokenAndTheDevice() async throws {
        answer(expiresIn: 600)
        let token = try await client().storageToken(label: .person)
        XCTAssertEqual(token.token, "jwt")
        XCTAssertEqual(token.storageUrl.absoluteString, "http://storage.otterflo.localhost:4300")
        let request = try XCTUnwrap(StubProtocol.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "http://api.otterflo.localhost:4300/v1/workspaces/ws1/storage-token")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer sess-123")
        XCTAssertEqual(try body(request), ["device": "Priya’s Mac"])
    }

    func testClaudeCodesTokenIsLabeled() async throws {
        answer(expiresIn: 600)
        _ = try await client().storageToken(label: .claudeCode)
        XCTAssertEqual(try body(XCTUnwrap(StubProtocol.requests.first)), ["agent": "claude-code", "device": "Priya’s Mac"])
    }

    func testLongDeviceNamesAreCut() async throws {
        answer(expiresIn: 600)
        _ = try await client(device: String(repeating: "M", count: 80)).storageToken(label: .person)
        XCTAssertEqual(try body(XCTUnwrap(StubProtocol.requests.first))["device"]?.count, 64)
    }

    func testKeepsATokenUntilAMinuteBeforeItExpires() async throws {
        answer(expiresIn: 600)
        let tokens = client()
        _ = try await tokens.storageToken(label: .person)
        clock.now = clock.now.addingTimeInterval(500)
        _ = try await tokens.storageToken(label: .person)
        XCTAssertEqual(StubProtocol.requests.count, 1, "still 100 s left")
        clock.now = clock.now.addingTimeInterval(50)
        answer(expiresIn: 600, token: "jwt2")
        let fresh = try await tokens.storageToken(label: .person)
        XCTAssertEqual(StubProtocol.requests.count, 2, "50 s left: refreshed")
        XCTAssertEqual(fresh.token, "jwt2")
        _ = try await tokens.storageToken(label: .claudeCode)
        XCTAssertEqual(StubProtocol.requests.count, 3, "each label has its own token")
    }

    func testErrors() async throws {
        do {
            _ = try await client(session: nil).storageToken(label: .person)
            XCTFail("expected an error")
        } catch { XCTAssertEqual(error as? EngineError, .notAuthenticated, "signed out: no Keychain item") }
        XCTAssertTrue(StubProtocol.requests.isEmpty)

        for (status, expected) in [(401, EngineError.notAuthenticated), (404, .forbidden), (503, .offline)] {
            StubProtocol.handler = { _ in (status, Data(#"{"error":"x"}"#.utf8)) }
            do {
                _ = try await client().storageToken(label: .person)
                XCTFail("expected an error for \(status)")
            } catch { XCTAssertEqual(error as? EngineError, expected) }
        }
    }

    func testMoveTickets() async throws {
        StubProtocol.handler = { _ in (200, Data(#"{"ticket":"tkt","expiresAt":"2026-11-25T09:43:00.000Z"}"#.utf8)) }
        let ticket = try await client().moveTicket(nodeId: "n1", parentId: "team-2")
        XCTAssertEqual(ticket, "tkt")
        let request = try XCTUnwrap(StubProtocol.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "http://api.otterflo.localhost:4300/v1/workspaces/ws1/move-tickets")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer sess-123")
        XCTAssertEqual(try body(request), ["nodeId": "n1", "parentId": "team-2"])
    }

    func testParsesTheApisDates() {
        XCTAssertEqual(StorageTokenClient.parseDate("2026-11-25T09:41:00.000Z")?.timeIntervalSince1970, 1_795_599_660)
        XCTAssertEqual(StorageTokenClient.parseDate("2026-11-25T09:41:00Z")?.timeIntervalSince1970, 1_795_599_660)
        XCTAssertNil(StorageTokenClient.parseDate("tomorrow"))
    }
}
