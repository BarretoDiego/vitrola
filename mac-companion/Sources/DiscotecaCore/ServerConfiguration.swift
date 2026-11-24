import CryptoKit
import Foundation

public struct ServerConfiguration: Sendable {
    public let root: URL
    public let music: URL
    public let port: UInt16

    public init(root: URL, music: URL, port: UInt16 = 4534) {
        self.root = root
        self.music = music.resolvingSymlinksInPath().standardizedFileURL
        self.port = port
    }

    public var data: URL {
        let key = SHA256.hash(data: Data(music.path.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appending(path: key, directoryHint: .isDirectory)
    }

    public var localURL: URL { URL(string: "http://127.0.0.1:\(port)")! }
    public var serveCommand: String { "tailscale serve --bg --https=\(port) \(port)" }

    public var environment: [String: String] {
        [
            "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
            "ND_ADDRESS": "127.0.0.1",
            "ND_PORT": String(port),
            "ND_MUSICFOLDER": music.path,
            "ND_DATAFOLDER": data.path,
            "ND_ENABLEEXTERNALSERVICES": "false",
            "ND_ENABLELOGREDACTING": "true",
            "ND_ENABLESHARING": "false",
            "ND_LOGLEVEL": "warn",
        ]
    }
}
