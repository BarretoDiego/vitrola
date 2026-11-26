import Foundation
import Testing
@testable import DiscotecaCore

private final class LyricsStubProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var handler: (@Sendable (URLRequest) -> (Int, String))?
    nonisolated(unsafe) static var requestedURLs: [URL] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        Self.requestedURLs.append(url)
        let (status, body) = Self.handler?(request) ?? (404, "{}")
        let response = HTTPURLResponse(
            url: url,
            statusCode: status,
            httpVersion: nil,
            headerFields: ["Content-Type": "application/json"]
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

private func makeStubSession() -> URLSession {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [LyricsStubProtocol.self]
    return URLSession(configuration: config)
}

private func makeTempDir() throws -> URL {
    let dir = URL.temporaryDirectory.appending(path: "vitrola-lyrics-test-\(UUID().uuidString)", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
}

@Suite(.serialized) struct LyricsResolverTests {
    @Test func lrcParserHandlesOffsetMultipleTimestampsAndMetadata() throws {
        let raw = """
        [ar:Daft Punk]
        [ti:Instant Crush]
        [offset:+500]
        [00:10.00][01:00.50]Refrão repetido
        [00:20.250]Linha intermediária <00:20.50>limpa
        """
        let parsed = try #require(LRCParser.parse(raw, source: .lrclib))
        #expect(parsed.synced == true)
        #expect(parsed.source == .lrclib)
        #expect(parsed.line.count == 3)
        #expect(parsed.line[0].start == 9500)
        #expect(parsed.line[0].value == "Refrão repetido")
        #expect(parsed.line[1].start == 19750)
        #expect(parsed.line[1].value == "Linha intermediária limpa")
        #expect(parsed.line[2].start == 60000)
        #expect(parsed.line[2].value == "Refrão repetido")
    }

    @Test func normalizeTitleStripsRemasteredDeluxeFeatAndLive() {
        #expect(LRCParser.normalizeTitle("So What (2013 Remastered)") == "So What")
        #expect(LRCParser.normalizeTitle("Get Lucky (feat. Pharrell Williams) [Live]") == "Get Lucky")
        #expect(LRCParser.normalizeTitle("Time - 2011 Remastered Version") == "Time")
        #expect(LRCParser.normalizeTitle("Billie Jean (Deluxe Edition)") == "Billie Jean")
    }

    @Test func openSubsonicAppliesOffsetPreservesMultipleLanguagesAndCaches() async throws {
        LyricsStubProtocol.requestedURLs = []
        let cacheDir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: cacheDir) }

        let session = makeStubSession()
        let connection = try LibraryConnection(server: "https://music.example.net", username: "u", password: "p")
        let client = SubsonicClient(connection: connection, session: session)

        LyricsStubProtocol.handler = { req in
            if req.url?.path.hasSuffix("/rest/getLyricsBySongId.view") == true {
                return (200, """
                {"subsonic-response":{"status":"ok","version":"1.16.1","lyricsList":{"structuredLyrics":[
                  {"synced":true,"offset":500,"lang":"en","displayArtist":"Artist","displayTitle":"Song",
                   "line":[{"start":1000,"value":"First"},{"start":4000,"value":"Second"}]},
                  {"synced":true,"offset":0,"lang":"pt","line":[{"start":1000,"value":"Primeira"}]}
                ]}}}
                """)
            }
            return (404, "{}")
        }

        let resolver = LyricsResolver(session: session, cacheDirectory: cacheDir)
        let song = Song(id: "song-os", title: "Song", artist: "Artist", duration: 180)
        let first = try #require(await resolver.resolve(song: song, client: client, identity: "id1"))

        #expect(first.source == .subsonic)
        #expect(first.tracks.count == 2)
        #expect(first.tracks.map(\.lang) == ["en", "pt"])
        #expect(first.primary.line[0].start == 500)
        #expect(first.primary.line[1].start == 3500)
        #expect(LyricsStubProtocol.requestedURLs.count == 1)

        let second = try #require(await resolver.resolve(song: song, client: client, identity: "id1"))
        #expect(second.primary == first.primary)
        #expect(LyricsStubProtocol.requestedURLs.count == 1)
    }

    @Test func fallsBackToLegacySubsonicThenLRCLIBSearchWithDurationValidation() async throws {
        LyricsStubProtocol.requestedURLs = []
        let cacheDir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: cacheDir) }

        let session = makeStubSession()
        let connection = try LibraryConnection(server: "https://music.example.net", username: "u", password: "p")
        let client = SubsonicClient(connection: connection, session: session)

        LyricsStubProtocol.handler = { req in
            let url = req.url!
            if url.path.hasSuffix("/rest/getLyricsBySongId.view") {
                return (200, #"{"subsonic-response":{"status":"ok","version":"1.16.1","lyricsList":{"structuredLyrics":[]}}}"#)
            }
            if url.path.hasSuffix("/rest/getLyrics.view") {
                return (200, #"{"subsonic-response":{"status":"ok","version":"1.16.1","lyrics":{}}}"#)
            }
            if url.host == "lrclib.net", url.path == "/api/get" {
                return (404, #"{"statusCode":404}"#)
            }
            if url.host == "lrclib.net", url.path == "/api/search" {
                return (200, """
                [
                  {"trackName":"My Song","artistName":"Artist","duration":210,"syncedLyrics":"[00:05.00]Wrong sync","plainLyrics":"Plain fallback"},
                  {"trackName":"My Song","artistName":"Artist","duration":182,"syncedLyrics":"[00:02.00]Right sync"}
                ]
                """)
            }
            return (404, "{}")
        }

        let resolver = LyricsResolver(session: session, cacheDirectory: cacheDir)
        let song = Song(id: "song-lrc", title: "My Song (Remastered 2020)", artist: "Artist", album: "Album", duration: 180)
        let resolved = try #require(await resolver.resolve(song: song, client: client, identity: "id1"))

        #expect(resolved.source == .lrclib)
        #expect(resolved.primary.synced == true)
        #expect(resolved.primary.line.first?.value == "Right sync")
        let searchReq = try #require(LyricsStubProtocol.requestedURLs.last)
        let query = URLComponents(url: searchReq, resolvingAgainstBaseURL: false)?.queryItems
        #expect(query?.first(where: { $0.name == "track_name" })?.value == "My Song")
    }

    @Test func searchFallsBackToPlainLyricsWhenDurationDiffersBeyondThreeSeconds() async throws {
        LyricsStubProtocol.requestedURLs = []
        let cacheDir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: cacheDir) }
        let session = makeStubSession()

        LyricsStubProtocol.handler = { req in
            let url = req.url!
            if url.path == "/api/get" { return (404, "{}") }
            if url.path == "/api/search" {
                return (200, """
                [{"trackName":"Song","artistName":"Artist","duration":240,"syncedLyrics":"[00:05.00]Too long","plainLyrics":"Line one\\nLine two"}]
                """)
            }
            return (404, "{}")
        }

        let resolver = LyricsResolver(session: session, cacheDirectory: cacheDir)
        let song = Song(id: "song-plain", title: "Song", artist: "Artist", duration: 180)
        let resolved = try #require(await resolver.resolve(song: song, client: nil, identity: "id1"))

        #expect(resolved.source == .lrclib)
        #expect(resolved.primary.synced == false)
        #expect(resolved.primary.line.map(\.value) == ["Line one", "Line two"])
    }

    @Test func networkErrorsAreNeverCachedAndManualOffsetShiftsActiveAndSeek() async throws {
        LyricsStubProtocol.requestedURLs = []
        let cacheDir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: cacheDir) }
        let session = makeStubSession()

        LyricsStubProtocol.handler = { _ in (503, "{}") }
        let resolver = LyricsResolver(session: session, cacheDirectory: cacheDir)
        let song = Song(id: "song-retry", title: "Retry", artist: "Artist", duration: 100)
        let failed = await resolver.resolve(song: song, client: nil, identity: "id1")
        #expect(failed == nil)

        LyricsStubProtocol.handler = { req in
            if req.url?.path == "/api/get" {
                return (200, #"{"syncedLyrics":"[00:10.00]Chorus"}"#)
            }
            return (404, "{}")
        }
        let recovered = try #require(await resolver.resolve(song: song, client: nil, identity: "id1"))
        #expect(recovered.primary.line.first?.start == 10_000)

        let offset = await resolver.adjustOffset(for: song.id, byMs: 500)
        #expect(offset == 500)
        #expect(recovered.primary.activeLineIndex(at: 9.4, offsetAdjustmentMs: offset) == nil)
        #expect(recovered.primary.activeLineIndex(at: 9.6, offsetAdjustmentMs: offset) == 0)
        #expect(recovered.primary.seekSeconds(forLineAt: 0, offsetAdjustmentMs: offset) == 9.5)
    }

    @Test func cacheExpiresAfter30DaysTTL() async throws {
        LyricsStubProtocol.requestedURLs = []
        let cacheDir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: cacheDir) }
        let session = makeStubSession()

        let baseDate = Date(timeIntervalSince1970: 1_700_000_000)
        LyricsStubProtocol.handler = { req in
            if req.url?.path == "/api/get" {
                return (200, #"{"syncedLyrics":"[00:01.00]Fresh"}"#)
            }
            return (404, "{}")
        }

        let song = Song(id: "song-ttl", title: "TTL", artist: "Artist")
        let writer = LyricsResolver(session: session, cacheDirectory: cacheDir, now: { baseDate })
        _ = try #require(await writer.resolve(song: song, client: nil, identity: "id1"))
        #expect(LyricsStubProtocol.requestedURLs.count == 1)

        let expiredDate = baseDate.addingTimeInterval(31 * 24 * 60 * 60)
        let reader = LyricsResolver(session: session, cacheDirectory: cacheDir, now: { expiredDate })
        _ = try #require(await reader.resolve(song: song, client: nil, identity: "id1"))
        #expect(LyricsStubProtocol.requestedURLs.count == 2)
    }
}
