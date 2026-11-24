import Foundation
import Testing
@testable import DiscotecaCore

@Test func remoteConnectionRequiresHTTPSAndSeparatesAccounts() throws {
    let first = try LibraryConnection(server: "HTTPS://Music.example.net/library/", username: "diego", password: "fixture")
    let second = try LibraryConnection(server: "https://music.example.net/library", username: "friend", password: "fixture")
    let sameFirst = try LibraryConnection(server: "https://music.example.net/library", username: "diego", password: "different")
    #expect(first.server.absoluteString == "https://music.example.net/library")
    #expect(first.identity != second.identity)
    #expect(first.identity == sameFirst.identity)
    for url in ["http://music.example.net", "https://someone@music.example.net", "https://music.example.net?password=x"] {
        #expect(throws: LibraryError.invalidServerURL) {
            try LibraryConnection(server: url, username: "diego", password: "fixture")
        }
    }
    #expect(try LibraryConnection(server: "http://127.0.0.1:4534", username: "diego", password: "fixture").server.port == 4534)
}

@Test func streamRequestsOriginalAudioUsingSubsonicToken() throws {
    let connection = try LibraryConnection(server: "https://music.example.net/library/", username: "name+test", password: "fixture")
    let client = SubsonicClient(connection: connection)
    let components = try #require(URLComponents(url: client.stream("a/b&c"), resolvingAgainstBaseURL: false))
    let query = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).map { ($0.name, $0.value) })
    #expect(components.path == "/library/rest/stream.view")
    #expect(components.percentEncodedQuery?.contains("name%2Btest") == true)
    #expect(query["id"] == "a/b&c")
    #expect(query["format"] == "raw")
    #expect(query["p"] == nil)
    #expect(query["t"]??.count == 32)
    #expect(query["s"]??.isEmpty == false)
}

@Test func hostedLibraryBindsLoopbackAndSeparatesLibraryData() throws {
    let root = URL(fileURLWithPath: "/tmp/Discoteca")
    let rock = ServerConfiguration(root: root, music: URL(fileURLWithPath: "/music/rock"))
    let rap = ServerConfiguration(root: root, music: URL(fileURLWithPath: "/music/rap"))
    #expect(rock.environment["ND_ADDRESS"] == "127.0.0.1")
    #expect(rock.environment["ND_ENABLESHARING"] == "false")
    #expect(rock.environment["ND_DATAFOLDER"] != rap.environment["ND_DATAFOLDER"])
    #expect(rock.environment["ND_MUSICFOLDER"] == "/music/rock")
    #expect(rock.serveCommand == "tailscale serve --bg --https=4534 4534")
}
