import XCTest
@testable import OtterfloDriveKit

final class SignalsTests: XCTestCase {
    func testABurstOfFeedEventsSignalsOnce() async throws {
        let fired = expectation(description: "fired")
        fired.expectedFulfillmentCount = 1
        fired.assertForOverFulfill = true
        let coalescer = SignalCoalescer(delay: 0.1) { fired.fulfill() }
        for _ in 0..<50 { coalescer.poke() }
        await fulfillment(of: [fired], timeout: 2)
        // And again for the next burst.
        let again = expectation(description: "again")
        let second = SignalCoalescer(delay: 0.05) { again.fulfill() }
        second.poke()
        await fulfillment(of: [again], timeout: 2)
    }

    func testTheReportQueueKeepsOrderWithoutDuplicates() {
        let queue = ReportQueue()
        queue.add(["b", "a", "b"])
        queue.add(["c", "a"])
        XCTAssertEqual(queue.drain(), ["b", "a", "c"])
        XCTAssertTrue(queue.isEmpty)
        queue.add(["a"])
        XCTAssertEqual(queue.drain(), ["a"], "seen again after a drain")
    }

    func testTheMaterializedSetReportsWhatCameAndWent() {
        let set = MaterializedSet()
        XCTAssertEqual(set.replace(with: ["a", "b"]), ["a", "b"])
        XCTAssertEqual(set.replace(with: ["b", "c"]), ["a", "c"])
        XCTAssertTrue(set.contains("c"))
    }

    func testTransfersReportOnTheSystemsProgress() {
        let progress = Progress(totalUnitCount: 1)
        let report = DriveCore.reporter(progress)!
        XCTAssertTrue(report(0, 2_000))
        XCTAssertEqual(progress.totalUnitCount, 2_000)
        XCTAssertTrue(report(1_500, 2_000))
        XCTAssertEqual(progress.completedUnitCount, 1_500)
        progress.cancel()
        XCTAssertFalse(report(1_600, 2_000), "cancelled in Finder: the engine stops")
        XCTAssertNil(DriveCore.reporter(nil))
    }

    func testEngineErrorsBecomeFileProviderErrors() {
        XCTAssertEqual(FileProviderErrors.map(EngineError.notAuthenticated).code, -1000)
        XCTAssertEqual(FileProviderErrors.map(EngineError.cursorExpired).code, -1002)
        XCTAssertEqual(FileProviderErrors.map(EngineError.offline).code, -1004)
        XCTAssertEqual(FileProviderErrors.map(EngineError.notFound).code, -1005)
        XCTAssertEqual(FileProviderErrors.map(EngineError.neverSynced).code, -2010)
        XCTAssertEqual(FileProviderErrors.map(EngineError.forbidden).domain, NSCocoaErrorDomain)
        XCTAssertEqual(FileProviderErrors.map(EngineError.deletionRejected).code, -1006)
        XCTAssertEqual(FileProviderErrors.map(EngineError.cancelled).code, NSUserCancelledError)
        XCTAssertEqual(FileProviderErrors.map(URLError(.timedOut)).code, -1004, "anything else is retried")
    }
}
