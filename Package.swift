// swift-tools-version:5.7
// SPDX-License-Identifier: MIT
import PackageDescription

let package = Package(
    name: "BellrooMessenger",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "BellrooMessenger", targets: ["BellrooMessenger"]),
    ],
    targets: [
        .target(name: "BellrooMessenger", path: "ios/Sources/BellrooMessenger"),
        .testTarget(name: "BellrooMessengerTests", dependencies: ["BellrooMessenger"], path: "ios/Tests/BellrooMessengerTests"),
    ]
)
