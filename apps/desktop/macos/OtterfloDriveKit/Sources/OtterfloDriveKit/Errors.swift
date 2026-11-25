import FileProvider

/// File Provider accepts errors from its own domain and Cocoa's only. Anything else counts as
/// transient and is retried.
public enum FileProviderErrors {
    public static func map(_ error: Error) -> NSError {
        if let engine = error as? EngineError { return map(engine) }
        let ns = error as NSError
        if ns.domain == NSFileProviderErrorDomain || ns.domain == NSCocoaErrorDomain { return ns }
        if error is CancellationError { return NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError) }
        return NSError(domain: NSFileProviderErrorDomain, code: NSFileProviderError.Code.serverUnreachable.rawValue)
    }

    public static func map(_ error: EngineError) -> NSError {
        let code: NSFileProviderError.Code
        switch error {
        case .notFound: code = .noSuchItem
        case .notAuthenticated: code = .notAuthenticated
        case .offline: code = .serverUnreachable
        case .cursorExpired: code = .syncAnchorExpired
        case .nameCollision: code = .filenameCollision
        case .forbidden:
            return NSError(domain: NSCocoaErrorDomain, code: NSFileWriteNoPermissionError)
        case .quotaExceeded: code = .insufficientQuota
        case .neverSynced: code = .excludedFromSync
        case .deletionRejected: code = .deletionRejected
        case .cancelled:
            return NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError)
        case .other(let message):
            return NSError(
                domain: NSFileProviderErrorDomain, code: NSFileProviderError.Code.cannotSynchronize.rawValue,
                userInfo: [NSLocalizedDescriptionKey: message]
            )
        }
        return NSError(domain: NSFileProviderErrorDomain, code: code.rawValue)
    }
}
