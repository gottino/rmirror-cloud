// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "RMirror",
    platforms: [.macOS(.v13)],
    products: [
        .library(name: "RMirrorKit", targets: ["RMirrorKit"]),
        .executable(name: "RMirrorApp", targets: ["RMirrorApp"]),
    ],
    dependencies: [
        .package(url: "https://github.com/sparkle-project/Sparkle", from: "2.10.1"),
    ],
    targets: [
        // No UI. Local API client, core supervisor, app state, user-facing copy.
        .target(name: "RMirrorKit", path: "Sources/RMirrorKit"),
        // AppKit lifecycle hosting SwiftUI views.
        .executableTarget(
            name: "RMirrorApp",
            dependencies: ["RMirrorKit", .product(name: "Sparkle", package: "Sparkle")],
            path: "Sources/RMirrorApp"),
        .testTarget(name: "RMirrorKitTests", dependencies: ["RMirrorKit"], path: "Tests/RMirrorKitTests"),
        // AppKit views that can be checked without a window server session (the notebook outline's cells).
        .testTarget(name: "RMirrorAppTests", dependencies: ["RMirrorApp", "RMirrorKit"], path: "Tests/RMirrorAppTests"),
    ],
    swiftLanguageVersions: [.v5]
)
