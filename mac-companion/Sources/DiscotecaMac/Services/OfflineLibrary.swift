import CryptoKit
import DiscotecaCore
import Foundation

struct OfflineItem: Sendable {
    let song: Song
    let audio: URL
}

actor OfflineLibrary {
    private let files = FileManager.default

    private var root: URL {
        URL.applicationSupportDirectory.appending(path: "Discoteca/Offline", directoryHint: .isDirectory)
    }

    func items(identity: String) -> [OfflineItem] {
        let profile = root.appending(path: identity, directoryHint: .isDirectory)
        let directories = (try? files.contentsOfDirectory(at: profile, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? []
        return directories.compactMap { directory in
            guard let data = try? Data(contentsOf: directory.appending(path: "song.json")),
                  let song = try? JSONDecoder().decode(Song.self, from: data) else { return nil }
            let audio = directory.appending(path: filename(song))
            guard files.isReadableFile(atPath: audio.path) else { return nil }
            let bytes = try? audio.resourceValues(forKeys: [.fileSizeKey]).fileSize
            return OfflineItem(song: bytes.map { song.withFileSize(Int64($0)) } ?? song, audio: audio)
        }
    }

    func lyrics(for song: Song, identity: String) -> Lyrics? {
        let path = directory(song, identity: identity).appending(path: "lyrics.json")
        guard let data = try? Data(contentsOf: path) else { return nil }
        return try? JSONDecoder().decode(Lyrics.self, from: data)
    }

    func remove(_ song: Song, identity: String) throws {
        let path = directory(song, identity: identity)
        if files.fileExists(atPath: path.path) { try files.removeItem(at: path) }
    }

    func save(_ song: Song, from source: URL, lyrics: Lyrics?, identity: String) throws -> URL {
        defer { try? files.removeItem(at: source) }
        if let expected = song.size, expected > 0,
           let actual = try? source.resourceValues(forKeys: [.fileSizeKey]).fileSize,
           expected != Int64(actual) {
            throw LibraryError.invalidResponse
        }
        let directory = directory(song, identity: identity)
        let audio = directory.appending(path: filename(song))
        if files.isReadableFile(atPath: audio.path), files.isReadableFile(atPath: directory.appending(path: "song.json").path) {
            return audio
        }
        let stage = directory.deletingLastPathComponent().appending(path: ".\(UUID().uuidString)", directoryHint: .isDirectory)
        try files.createDirectory(at: stage, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        defer { try? files.removeItem(at: stage) }
        try files.moveItem(at: source, to: stage.appending(path: filename(song)))
        try JSONEncoder().encode(song).write(to: stage.appending(path: "song.json"), options: .atomic)
        if let lyrics {
            try JSONEncoder().encode(lyrics).write(to: stage.appending(path: "lyrics.json"), options: .atomic)
        }
        if files.fileExists(atPath: directory.path) {
            _ = try files.replaceItemAt(directory, withItemAt: stage)
        } else {
            try files.moveItem(at: stage, to: directory)
        }
        return audio
    }

    private func directory(_ song: Song, identity: String) -> URL {
        let id = SHA256.hash(data: Data(song.id.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appending(path: identity, directoryHint: .isDirectory).appending(path: id, directoryHint: .isDirectory)
    }

    private func filename(_ song: Song) -> String {
        let supported = ["flac", "alac", "m4a", "mp3", "wav", "aif", "aiff", "aac", "ogg", "opus", "m4b"]
        let suffix = song.suffix?.lowercased() ?? ""
        return supported.contains(suffix) ? "track.\(suffix)" : "track"
    }
}
