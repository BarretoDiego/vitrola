// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "DiscotecaMac",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "DiscotecaMac", targets: ["DiscotecaMac"])],
    targets: [
        .target(name: "DiscotecaCore"),
        .executableTarget(name: "DiscotecaMac", dependencies: ["DiscotecaCore"]),
        .testTarget(name: "DiscotecaCoreTests", dependencies: ["DiscotecaCore"]),
    ]
)
