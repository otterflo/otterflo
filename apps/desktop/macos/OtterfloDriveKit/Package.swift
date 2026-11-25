// swift-tools-version: 6.0
//
// The logic of the Otterflo drive extension (contracts/desktop.md, "Drives"), kept apart from the
// extension's target so `swift test` can run it on the host: the engine protocol, the item mapping,
// badges, Finder actions, links, the files shared with the app in the App Group, storage tokens and
// the enumerators. `OtterfloDrive.xcodeproj` links it into the extension.
import PackageDescription

let package = Package(
    name: "OtterfloDriveKit",
    platforms: [.macOS(.v13)],
    products: [
        .library(name: "OtterfloDriveKit", targets: ["OtterfloDriveKit"]),
    ],
    targets: [
        .target(
            name: "OtterfloDriveKit",
            path: "Sources/OtterfloDriveKit",
            exclude: ["__tests__"]
        ),
        // Tests sit in `__tests__` beside the files they test (AGENTS.md, "Tests").
        .testTarget(
            name: "OtterfloDriveKitTests",
            dependencies: ["OtterfloDriveKit"],
            path: "Sources/OtterfloDriveKit/__tests__"
        ),
    ],
    swiftLanguageModes: [.v5]
)
