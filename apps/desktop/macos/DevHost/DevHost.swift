import FileProvider
import Foundation
import OtterfloDriveKit
import Security

// Otterflo Drive Dev: a stand-in for the Tauri app while developing the drive extension. It
// embeds the extension, so macOS lets it add drives, and it plays the server for drives that use
// the dev engine. Run its executable from a terminal:
//
//   OtterfloDriveDev.app/Contents/MacOS/OtterfloDriveDev <command> …
//
//   add <user id> <workspace id> <name> [email] [slug]  Adds a dev drive with sample files
//   add-real <user id> <workspace id> <name> <email> <slug> [api url] [web url]
//                                                      Adds a drive on the sync engine, against the
//                                                      dev stack by default
//   session <user id>                                  Stores a desktop session token, read from
//                                                      stdin, as the app does (Keychain)
//   remove <domain id>                                 Removes a drive and its local files
//   list                                               Drives with their folders and status
//   write <domain id> <path> <text> [--no-signal]      Changes a file "in Otterflo"
//   read <domain id> <path>                            Prints a file as Otterflo has it
//   resolve <domain id> <path>                         Marks a conflict resolved
//   keep <domain id> <path> on|off                     Keep on this Mac, as the app does
//   signal <domain id>                                 Asks the system for changes now
//   server <domain id>                                 Prints the dev server's folder
//   keychain-check                                     Adds, reads and deletes a dummy item in
//                                                      the shared Keychain group, as the app does

@main
enum DevHost {
    static func main() async {
        let args = Array(CommandLine.arguments.dropFirst())
        do {
            guard let container = SharedContainer.current() else {
                throw Failure("No App Group container: build with a team in Signing.local.xcconfig.")
            }
            try await run(args, container: container)
        } catch {
            FileHandle.standardError.write(Data("error: \(error)\n".utf8))
            exit(1)
        }
    }

    struct Failure: Error, CustomStringConvertible {
        let description: String
        init(_ description: String) { self.description = description }
    }

    static func run(_ args: [String], container: SharedContainer) async throws {
        switch args.first {
        case "add" where args.count >= 4:
            try await add(userId: args[1], workspaceId: args[2], name: args[3],
                          email: args.count > 4 ? args[4] : "alex@acme.example",
                          slug: args.count > 5 ? args[5] : Links.readableSlug(args[3]), container: container)
        case "add-real" where args.count >= 6:
            try await add(userId: args[1], workspaceId: args[2], name: args[3], email: args[4], slug: args[5], container: container,
                          engine: nil, apiUrl: args.count > 6 ? args[6] : "http://api.otterflo.localhost:4300",
                          webUrl: args.count > 7 ? args[7] : "http://app.otterflo.localhost:4300")
        case "session" where args.count == 2:
            try storeSession(userId: args[1])
        case "remove" where args.count == 2:
            try await remove(domainId: args[1], container: container)
        case "list":
            try await list(container: container)
        case "write" where args.count == 4 || (args.count == 5 && args[4] == "--no-signal"):
            let url = try serverFiles(args[1], container: container).appendingPathComponent(args[2])
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(args[3].utf8).write(to: url)
            if args.count == 4 { try await signal(domainId: args[1]) }
        case "read" where args.count == 3:
            let url = try serverFiles(args[1], container: container).appendingPathComponent(args[2])
            print(try String(contentsOf: url, encoding: .utf8), terminator: "")
        case "resolve" where args.count == 3:
            let engine = try devEngine(args[1], container: container)
            guard let id = try engine.id(atPath: args[2]) else { throw Failure("No item at \(args[2])") }
            try engine.resolveConflict(id: id)
            try await signal(domainId: args[1])
        case "keep" where args.count == 4:
            let engine = try devEngine(args[1], container: container)
            guard let id = args[2] == "/" ? NSFileProviderItemIdentifier.rootContainer.rawValue : try engine.id(atPath: args[2]) else {
                throw Failure("No item at \(args[2])")
            }
            let pins = PinStore(file: container.pinsFile(domainId: args[1]), lockFile: container.pinsLock(domainId: args[1]))
            try pins.setKept([id], args[3] == "on")
            try await signal(domainId: args[1])
        case "signal" where args.count == 2:
            try await signal(domainId: args[1])
        case "keychain-check":
            try keychainCheck()
        case "server" where args.count == 2:
            print(try serverFiles(args[1], container: container).path)
        default:
            print("usage: OtterfloDriveDev add|remove|list|write|read|resolve|keep|signal|server|keychain-check … (see DevHost/DevHost.swift)")
        }
    }

    static func add(
        userId: String, workspaceId: String, name: String, email: String, slug: String, container: SharedContainer,
        engine: String? = "dev", apiUrl: String = "http://api.otterflo.localhost:4300", webUrl: String = "http://app.otterflo.localhost:4300"
    ) async throws {
        let domainId = "\(userId).\(workspaceId)"
        var file = try container.readDrives()
        file.drives.removeAll { $0.domainId == domainId }
        file.drives.append(DriveRecord(
            domainId: domainId, userId: userId, email: email, workspaceId: workspaceId, workspaceName: name,
            workspaceSlug: slug, displayName: name, apiUrl: apiUrl, webUrl: webUrl,
            device: Host.current().localizedName ?? "This Mac", engine: engine
        ))
        try container.writeDrives(file)
        if engine == "dev" { try seed(serverFiles(domainId, container: container)) }
        let domain = NSFileProviderDomain(identifier: NSFileProviderDomainIdentifier(domainId), displayName: name)
        try await NSFileProviderManager.add(domain)
        let url = try await NSFileProviderManager(for: domain)?.getUserVisibleURL(for: .rootContainer)
        print("added \(domainId) at \(url?.path ?? "?")")
    }

    static func remove(domainId: String, container: SharedContainer) async throws {
        let domains = try await NSFileProviderManager.domains()
        if let domain = domains.first(where: { $0.identifier.rawValue == domainId }) {
            _ = try await NSFileProviderManager.remove(domain, mode: .removeAll)
        }
        var file = try container.readDrives()
        file.drives.removeAll { $0.domainId == domainId }
        try container.writeDrives(file)
        print("removed \(domainId)")
    }

    static func list(container: SharedContainer) async throws {
        for domain in try await NSFileProviderManager.domains() {
            let url = try? await NSFileProviderManager(for: domain)?.getUserVisibleURL(for: .rootContainer)
            let status = try? DriveStatusFile.read(from: container.statusFile(domainId: domain.identifier.rawValue))
            print("\(domain.identifier.rawValue)\t\(domain.displayName)\t\(url?.path ?? "?")\t\(status.map { "\($0.state.rawValue) pending \($0.pending) conflicts \($0.conflicts)" } ?? "no status")")
        }
    }

    /// Stores a session token the way the app does (apps/desktop/src-tauri/src/accounts/keychain.rs).
    static func storeSession(userId: String) throws {
        guard let group = Bundle.main.object(forInfoDictionaryKey: InfoKeys.keychainGroup) as? String else {
            throw Failure("No OtterfloKeychainGroup in Info.plist")
        }
        guard let token = readLine(strippingNewline: true), !token.isEmpty else { throw Failure("No token on stdin") }
        let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: SessionKeychainItem.service,
            kSecAttrAccount as String: userId,
            kSecUseDataProtectionKeychain as String: true,
            kSecAttrAccessGroup as String: group,
        ]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = Data(token.utf8)
        add[kSecAttrLabel as String] = "Otterflo (dev host)"
        let status = SecItemAdd(add as CFDictionary, nil)
        guard status == errSecSuccess else { throw Failure("Keychain write failed (\(status))") }
        print("stored the session for \(userId)")
    }

    /// What the app does with session tokens, with a dummy value: the extension reads such items.
    static func keychainCheck() throws {
        guard let group = Bundle.main.object(forInfoDictionaryKey: InfoKeys.keychainGroup) as? String else {
            throw Failure("No OtterfloKeychainGroup in Info.plist")
        }
        let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: SessionKeychainItem.service,
            kSecAttrAccount as String: "keychain-check",
            kSecUseDataProtectionKeychain as String: true,
            kSecAttrAccessGroup as String: group,
        ]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = Data("dummy".utf8)
        let added = SecItemAdd(add as CFDictionary, nil)
        let read = Result { try KeychainSessionTokens(accessGroup: group).sessionToken(userId: "keychain-check") }
        let deleted = SecItemDelete(base as CFDictionary)
        print("keychain group \(group): add \(added), read \((try? read.get()) == "dummy" ? "ok" : "failed"), delete \(deleted)")
    }

    static func signal(domainId: String) async throws {
        let domain = NSFileProviderDomain(identifier: NSFileProviderDomainIdentifier(domainId), displayName: "")
        try await NSFileProviderManager(for: domain)?.signalEnumerator(for: .workingSet)
    }

    static func devEngine(_ domainId: String, container: SharedContainer) throws -> DevEngine {
        try DevEngine(serverDirectory: container.engineDirectory(domainId: domainId).appendingPathComponent("dev-server", isDirectory: true), device: "dev")
    }

    static func serverFiles(_ domainId: String, container: SharedContainer) throws -> URL {
        try devEngine(domainId, container: container).serverDirectory.appendingPathComponent("files", isDirectory: true)
    }

    /// Team folders with a few files, tasks, a project and a design, as on board D12, so every
    /// folder glyph shows (contracts/desktop.md, "Marks and locks on the drive"). Sample data only.
    static func seed(_ files: URL) throws {
        let existing = (try? FileManager.default.contentsOfDirectory(atPath: files.path)) ?? []
        guard existing.isEmpty else { return }
        let samples: [String: String] = [
            "General/welcome.md": "# Welcome\n\nThis drive is a dev drive: its server is a folder on this Mac.\n",
            "Marketing/launch-plan.md": "# Launch plan\n\n- Draft the announcement\n- Brief the team\n",
            "Marketing/spring-roadmap.md": "# Spring roadmap\n",
            "Marketing/tasks/MKT-1 Draft the announcement.md": "---\nid: MKT-1\n---\n# Draft the announcement\n",
            "Marketing/projects/Spring launch/project.md": "---\nname: Spring launch\nstatus: active\n---\n",
            "Marketing/projects/Spring launch/tasks/MKT-2 Brief the team.md": "---\nid: MKT-2\n---\n# Brief the team\n",
            "Marketing/Spring campaign/design.json": "{ \"order\": [\"hero\"], \"files\": { \"hero\": \"hero.html\" } }\n",
            "Marketing/Spring campaign/index.html": "<main><section>Spring campaign</section></main>\n",
            "Marketing/Spring campaign/artboards/hero.html": "<section>Spring campaign</section>\n",
            "Sales/pricing-faq.md": "# Pricing FAQ\n",
            "Sales/leads.csv": "name,company\nJordan Vale,Globex\n",
            "Development/Tasks/DEV-212 Fix export timeout.md": "---\nid: DEV-212\n---\n# Fix export timeout\n",
        ]
        for (path, text) in samples {
            let url = files.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: url)
        }
    }
}
