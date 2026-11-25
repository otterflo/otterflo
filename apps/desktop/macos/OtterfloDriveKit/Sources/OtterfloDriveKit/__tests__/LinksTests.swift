import XCTest
@testable import OtterfloDriveKit

final class LinksTests: XCTestCase {
    let id = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b"
    let hex = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b"

    // The same examples as apps/web/src/lib/__tests__/links.test.ts.
    func testReadableSlugMatchesTheWebApp() {
        XCTAssertEqual(Links.readableSlug("Launch plan"), "launch-plan")
        XCTAssertEqual(Links.readableSlug("Café Northwind!"), "cafe-northwind")
        XCTAssertEqual(Links.readableSlug("  Q4 — renewals  "), "q4-renewals")
        XCTAssertEqual(Links.readableSlug("Ünïcödé"), "unicode")
        XCTAssertEqual(Links.readableSlug("東京"), "")
        XCTAssertEqual(Links.readableSlug("---"), "")
        XCTAssertEqual(Links.readableSlug(String(repeating: "a", count: 70)), String(repeating: "a", count: 60))
        XCTAssertEqual(Links.readableSlug(String(repeating: "word ", count: 15)), String(String(repeating: "word-", count: 12).dropLast()))
        XCTAssertEqual(Links.readableSlug(nil), "")
    }

    func testSlugWithIdAndFileText() {
        XCTAssertEqual(Links.slugWithId("Launch plan", id), "launch-plan-\(hex)")
        XCTAssertEqual(Links.slugWithId("", id), hex)
        XCTAssertEqual(Links.slugWithId("東京", id), hex)
        XCTAssertEqual(Links.fileSlugText("Notes.MD"), "Notes")
        XCTAssertEqual(Links.fileSlugText("Report.pdf"), "Report.pdf")
        XCTAssertEqual(Links.compactId(id.uppercased()), hex)
        XCTAssertEqual(Links.compactId("MKT-12"), "MKT-12")
    }

    func testWebLinkOfAFileAndOfTheRoot() {
        let item = EngineItem(id: id, parentId: "team", name: "Launch plan.md", kind: .file, version: "1")
        XCTAssertEqual(
            Links.webLink(webUrl: "https://app.otterflo.com/", workspaceSlug: "fernway", item: item, isRoot: false)?.absoluteString,
            "https://app.otterflo.com/w/fernway/files/launch-plan-\(hex)"
        )
        let pdf = EngineItem(id: id, parentId: "team", name: "Report.pdf", kind: .file, version: "1")
        XCTAssertEqual(
            Links.webLink(webUrl: "https://app.otterflo.com", workspaceSlug: "fernway", item: pdf, isRoot: false)?.absoluteString,
            "https://app.otterflo.com/w/fernway/files/report-pdf-\(hex)"
        )
        XCTAssertEqual(
            Links.webLink(webUrl: "https://app.otterflo.com", workspaceSlug: "fernway", item: item, isRoot: true)?.absoluteString,
            "https://app.otterflo.com/w/fernway"
        )
    }

    func testDeepLinksCarryTheAccountWorkspaceAndNode() {
        XCTAssertEqual(
            Links.openInOtterflo(path: "/w/fernway/files/plan-\(hex)", userId: "u7Qm2Kx9", workspaceId: "ws1", nodeId: "n 1").absoluteString,
            "otterflo://open?path=/w/fernway/files/plan-\(hex)&user=u7Qm2Kx9&ws=ws1&node=n%201"
        )
        XCTAssertEqual(
            Links.openInClaudeCode(userId: "u7Qm2Kx9", workspaceId: "ws1", nodeId: "n1").absoluteString,
            "otterflo://claude-code?user=u7Qm2Kx9&ws=ws1&node=n1"
        )
    }
}
