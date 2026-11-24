import CryptoKit
import Foundation

/// Cache em disco das capas, separado por conexão, para a biblioteca abrir rápido e funcionar offline.
actor CoverDisk {
    private let files = FileManager.default
    private var root: URL {
        URL.cachesDirectory.appending(path: "Discoteca/Covers", directoryHint: .isDirectory)
    }

    private func location(identity: String, id: String, pixels: Int) -> URL {
        let name = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appending(path: identity, directoryHint: .isDirectory).appending(path: "\(name)-\(pixels)")
    }

    func read(identity: String, id: String, pixels: Int) -> Data? {
        try? Data(contentsOf: location(identity: identity, id: id, pixels: pixels))
    }

    func write(_ data: Data, identity: String, id: String, pixels: Int) {
        let file = location(identity: identity, id: id, pixels: pixels)
        try? files.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: file, options: .atomic)
    }
}
