import Darwin
import Foundation

/// "Keep on this Mac": the items a person kept, per drive, in `pins.json`.
///
/// Items are named by their File Provider identifier: the node id, or
/// `NSFileProviderRootContainerItemIdentifier` for the whole drive, so the app can keep a drive
/// without knowing its root's node id.
///
/// A kept item gets the content policy "download eagerly and keep downloaded", and everything
/// inside a kept folder inherits it. Finder's actions write here from the extension, and the
/// app's Drives page writes here through the drives module, so every read-modify-write holds an
/// exclusive `flock(2)` on `pins.lock`. The format is `{ "version": 1, "kept": ["<identifier>", …] }`.
public final class PinStore: @unchecked Sendable {
    public let file: URL
    public let lockFile: URL
    private let queue = DispatchQueue(label: "com.otterflo.drive.pins")
    private var cached: Set<String>?
    private var cachedStamp: Date?

    public init(file: URL, lockFile: URL) {
        self.file = file
        self.lockFile = lockFile
    }

    struct Contents: Codable {
        var version: Int
        var kept: [String]
    }

    /// The kept ids, read again when the file changed since the last read.
    public func kept() -> Set<String> {
        queue.sync {
            let stamp = modificationDate()
            if let cached, stamp == cachedStamp { return cached }
            let ids = (try? withLock { try read() }) ?? []
            cached = ids
            cachedStamp = stamp
            return ids
        }
    }

    public func isKept(_ id: String) -> Bool { kept().contains(id) }

    /// Keeps or stops keeping the ids. Returns the ids whose state changed.
    @discardableResult
    public func setKept(_ ids: [String], _ on: Bool) throws -> [String] {
        try queue.sync {
            try withLock {
                var current = try read()
                var changed: [String] = []
                for id in ids where current.contains(id) != on {
                    if on { current.insert(id) } else { current.remove(id) }
                    changed.append(id)
                }
                if !changed.isEmpty { try write(current) }
                cached = current
                cachedStamp = modificationDate()
                return changed
            }
        }
    }

    private func read() throws -> Set<String> {
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        let data = try Data(contentsOf: file)
        if data.isEmpty { return [] }
        return Set(try JSONDecoder().decode(Contents.self, from: data).kept)
    }

    private func write(_ ids: Set<String>) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let data = try encoder.encode(Contents(version: 1, kept: ids.sorted()))
        try data.write(to: file, options: .atomic)
    }

    private func modificationDate() -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date
    }

    private func withLock<T>(_ body: () throws -> T) throws -> T {
        try FileManager.default.createDirectory(at: lockFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        let fd = open(lockFile.path, O_RDWR | O_CREAT | O_CLOEXEC, 0o644)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        defer { close(fd) }
        while flock(fd, LOCK_EX) != 0 {
            if errno != EINTR { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        }
        defer { flock(fd, LOCK_UN) }
        return try body()
    }
}
