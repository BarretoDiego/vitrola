import AVFoundation
import Foundation
import Testing
@testable import DiscotecaCore

private let navidromeFixture = ProcessInfo.processInfo.environment["DISCOTECA_MAC_NAVIDROME_TEST_BINARY"]

@Test(.enabled(if: navidromeFixture != nil, "Defina o caminho de um binário de teste Navidrome."))
@MainActor
func originalFLACPlaysFromNavidromeAndAfterShutdown() async throws {
    let binary = try #require(navidromeFixture)
    let root = URL.temporaryDirectory.appending(path: "discoteca-native-test-\(UUID().uuidString)", directoryHint: .isDirectory)
    let folder = root.appending(path: "Music", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let original = folder.appending(path: "Sinal.flac")

    let audio = Process()
    audio.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    audio.arguments = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=5",
        "-metadata", "title=Sinal de teste", "-metadata", "artist=Discoteca QA", "-metadata", "album=Validação local",
        "-metadata", "lyrics=[00:00.000]Início\n[00:02.000]Segunda linha", original.path,
    ]
    try audio.run()
    audio.waitUntilExit()
    try #require(audio.terminationStatus == 0)

    let config = ServerConfiguration(root: root.appending(path: "Data"), music: folder, port: 45_436)
    let ping = config.localURL.appending(path: "ping")
    try #require((try? await URLSession.shared.data(from: ping)) == nil, "A porta de teste já está ocupada")
    try FileManager.default.createDirectory(at: config.data, withIntermediateDirectories: true)

    let server = Process()
    server.executableURL = URL(fileURLWithPath: binary)
    server.currentDirectoryURL = config.data
    server.environment = config.environment
    server.standardOutput = FileHandle.nullDevice
    server.standardError = FileHandle.nullDevice
    try server.run()
    defer {
        if server.isRunning { server.terminate(); server.waitUntilExit() }
    }

    let heartbeat = await retry { try await URLSession.shared.data(from: ping).0 }
    #expect(heartbeat.flatMap { String(data: $0, encoding: .utf8) } == ".")
    let credentials = try LibraryConnection(server: config.localURL.absoluteString, username: "discoteca-qa", password: UUID().uuidString)
    var create = URLRequest(url: config.localURL.appending(path: "auth/createAdmin"))
    create.httpMethod = "POST"
    create.setValue("application/json", forHTTPHeaderField: "Content-Type")
    create.httpBody = try JSONEncoder().encode(["username": credentials.username, "password": credentials.password])
    let (_, response) = try await URLSession.shared.data(for: create)
    try #require((response as? HTTPURLResponse)?.statusCode == 200)

    let client = SubsonicClient(connection: credentials)
    try await client.ping()
    let title = "Sinal de teste"
    let song = try #require(await retry {
        try await client.songs().first { $0.title == title }
    })
    #expect(song.artist == "Discoteca QA")
    #expect(song.suffix == "flac")
    let lyrics = try #require(try await client.lyrics(song.id))
    #expect(lyrics.synced)
    #expect(lyrics.line.contains { $0.value == "Segunda linha" && $0.start == 2000 })

    let stream = client.stream(song.id)
    let (bytes, http) = try await URLSession.shared.data(from: stream)
    #expect((http as? HTTPURLResponse)?.statusCode == 200)
    let originalBytes = try Data(contentsOf: original)
    #expect(bytes == originalBytes)
    try await plays(stream)

    let temporary = try await client.download(song.id)
    let offline = root.appending(path: "Offline.flac")
    defer { try? FileManager.default.removeItem(at: temporary) }
    try FileManager.default.moveItem(at: temporary, to: offline)
    #expect(try Data(contentsOf: offline) == originalBytes)
    server.terminate()
    server.waitUntilExit()
    try await plays(offline)
}

@MainActor
private func plays(_ url: URL) async throws {
    let player = AVPlayer(url: url)
    player.volume = 0
    player.play()
    defer { player.pause() }
    let advanced = await retry { player.currentTime().seconds > 0.5 ? true : nil }
    #expect(advanced == true)
}

@MainActor
private func retry<T>(_ operation: () async throws -> T?) async -> T? {
    for _ in 0..<40 {
        if let value = try? await operation() { return value }
        try? await Task.sleep(for: .milliseconds(250))
    }
    return nil
}
