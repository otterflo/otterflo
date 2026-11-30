import Foundation

/// Turns bursts of "something changed" into one call. The live feed can fire many times a second
/// while a folder uploads; the system needs one `signalEnumerator(for: .workingSet)` per burst.
public final class SignalCoalescer: @unchecked Sendable {
    private let delay: TimeInterval
    private let queue: DispatchQueue
    private let fire: @Sendable () -> Void
    private var scheduled = false
    private let lock = NSLock()

    public init(delay: TimeInterval = 0.25, queue: DispatchQueue = DispatchQueue(label: "com.otterflo.drive.signal"),
                fire: @escaping @Sendable () -> Void) {
        self.delay = delay
        self.queue = queue
        self.fire = fire
    }

    public func poke() {
        lock.lock()
        defer { lock.unlock() }
        if scheduled { return }
        scheduled = true
        queue.asyncAfter(deadline: .now() + delay) { [self] in
            lock.lock()
            scheduled = false
            lock.unlock()
            fire()
        }
    }
}

/// Items to report again through the working set although Otterflo didn't change them: their
/// badges or content policy changed here (kept, downloaded, a conflict copy appeared).
public final class ReportQueue: @unchecked Sendable {
    private var ids: [String] = []
    private var seen: Set<String> = []
    private let lock = NSLock()

    public init() {}

    public func add<S: Sequence>(_ new: S) where S.Element == String {
        lock.lock()
        defer { lock.unlock() }
        for id in new where seen.insert(id).inserted { ids.append(id) }
    }

    /// The queued ids in the order they came, and an empty queue.
    public func drain() -> [String] {
        lock.lock()
        defer { lock.unlock() }
        let out = ids
        ids = []
        seen = []
        return out
    }

    public var isEmpty: Bool {
        lock.lock()
        defer { lock.unlock() }
        return ids.isEmpty
    }
}

/// The items whose content is on this Mac, as the system last told us, for the On this Mac badge.
public final class MaterializedSet: @unchecked Sendable {
    private var ids: Set<String> = []
    private let lock = NSLock()

    public init() {}

    public func contains(_ id: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return ids.contains(id)
    }

    /// Replaces the set and returns the ids that came or went.
    public func replace(with new: Set<String>) -> Set<String> {
        lock.lock()
        defer { lock.unlock() }
        let changed = ids.symmetricDifference(new)
        ids = new
        return changed
    }
}
