import Foundation
import Testing
@testable import DiscotecaCore

/// Servidor falso: devolve JSON fixo e guarda a última URL pedida.
private final class StubProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var body = "{}"
    nonisolated(unsafe) static var lastURL: URL?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lastURL = request.url
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil,
                                       headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(Self.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

private func client(returning json: String) throws -> SubsonicClient {
    StubProtocol.body = #"{"subsonic-response":{"status":"ok","version":"1.16.1",\#(json)}}"#
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [StubProtocol.self]
    let connection = try LibraryConnection(server: "https://music.example.net", username: "u", password: "p")
    return SubsonicClient(connection: connection, session: URLSession(configuration: config))
}

private func query(_ name: String) -> String? {
    StubProtocol.lastURL.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) }?
        .queryItems?.first { $0.name == name }?.value
}

@Suite(.serialized) struct LibraryBrowseTests {
    @Test func albumListUsesTheRequestedTypeAndDecodesOpenSubsonicFields() async throws {
        let api = try client(returning: """
        "albumList2":{"album":[
          {"id":"a1","name":"24K Magic","artist":"Bruno Mars","artistId":"r1","coverArt":"al-a1","songCount":9,"duration":2040,"year":2016,"genre":"Pop","recordLabels":[{"name":"Atlantic"}]},
          {"id":"a2","title":"Sem name","coverArt":"al-a2"}
        ]}
        """)
        let albums = try await api.albums(.newest, size: 40, offset: 80)
        #expect(query("type") == "newest" && query("size") == "40" && query("offset") == "80")
        #expect(albums.map(\.name) == ["24K Magic", "Sem name"])
        #expect(albums[0].recordLabels == ["Atlantic"] && albums[0].year == 2016 && albums[0].artistId == "r1")
        #expect(albums[1].artist == nil)
    }

    @Test func artistsAreFlattenedAcrossIndexes() async throws {
        let api = try client(returning: """
        "artists":{"index":[{"name":"A","artist":[{"id":"1","name":"2Pac","albumCount":3}]},
                            {"name":"B","artist":[{"id":"2","name":"Bruno Mars"},{"id":"3","name":"Bob Marley"}]}]}
        """)
        let artists = try await api.artists()
        #expect(artists.map(\.name) == ["2Pac", "Bruno Mars", "Bob Marley"])
        #expect(artists[0].albumCount == 3)
    }

    @Test func artistAlbumsComeInChronologicalOrder() async throws {
        let api = try client(returning: """
        "artist":{"id":"1","name":"Eminem","albumCount":3,"album":[
          {"id":"c","name":"Recovery","year":2010},{"id":"a","name":"The Slim Shady LP","year":1999},{"id":"x","name":"Sem ano"},{"id":"b","name":"The Eminem Show","year":2002}]}
        """)
        let detail = try await api.artist("1")
        #expect(query("id") == "1")
        #expect(detail.albums.map(\.id) == ["a", "b", "c", "x"])
    }

    @Test func albumTracksAreOrderedByDiscThenTrack() async throws {
        let api = try client(returning: """
        "album":{"id":"al","name":"Duplo","artist":"X","song":[
          {"id":"s3","title":"C","track":1,"discNumber":2},{"id":"s2","title":"B","track":2,"discNumber":1},{"id":"s1","title":"A","track":1,"discNumber":1}]}
        """)
        let detail = try await api.album("al")
        #expect(detail.album.name == "Duplo")
        #expect(detail.songs.map(\.id) == ["s1", "s2", "s3"])
    }

    @Test func searchGroupsArtistsAlbumsAndSongs() async throws {
        let api = try client(returning: """
        "searchResult3":{"artist":[{"id":"1","name":"Daft Punk"}],"album":[{"id":"a","name":"Discovery"}],
                         "song":[{"id":"s","title":"One More Time","isrc":["FRZ039800212"],"path":"Daft Punk/Discovery/01.flac"}]}
        """)
        let results = try await api.search("daft", limit: 10)
        #expect(query("query") == "daft" && query("artistCount") == "10" && query("songCount") == "20")
        #expect(results.artists.count == 1 && results.albums.count == 1 && results.songs.count == 1)
        #expect(results.songs[0].isrc == ["FRZ039800212"] && results.songs[0].path == "Daft Punk/Discovery/01.flac")
        #expect(!results.isEmpty)
    }

    @Test func scrobbleReportsNowPlayingAndFinishedPlays() async throws {
        let api = try client(returning: "")
        await api.scrobble("song-1", submission: false)
        #expect(query("id") == "song-1" && query("submission") == "false")
        await api.scrobble("song-1", submission: true)
        #expect(query("submission") == "true" && query("time") != nil)
        #expect(StubProtocol.lastURL?.path.hasSuffix("/rest/scrobble.view") == true)
    }

    @Test func coverArtRequestsTheWantedSize() async throws {
        let api = try client(returning: "")
        _ = await api.artwork("al-1", size: 800)
        #expect(query("id") == "al-1" && query("size") == "800")
        #expect(StubProtocol.lastURL?.path.hasSuffix("/rest/getCoverArt.view") == true)
    }
}
