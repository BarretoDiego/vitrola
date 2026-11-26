import Foundation
import Testing
@testable import DiscotecaCore

private final class AnnotationStubProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var body = #"{"subsonic-response":{"status":"ok","version":"1.16.1"}}"#
    nonisolated(unsafe) static var lastURL: URL?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lastURL = request.url
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: 200,
            httpVersion: nil,
            headerFields: ["Content-Type": "application/json"]
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(Self.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

private func annotationClient(returning innerJSON: String = "") throws -> SubsonicClient {
    let suffix = innerJSON.isEmpty ? "" : ",\(innerJSON)"
    AnnotationStubProtocol.body = #"{"subsonic-response":{"status":"ok","version":"1.16.1"\#(suffix)}}"#
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [AnnotationStubProtocol.self]
    let connection = try LibraryConnection(server: "https://music.example.net", username: "u", password: "p")
    return SubsonicClient(connection: connection, session: URLSession(configuration: config))
}

private func queryItems() -> [URLQueryItem] {
    AnnotationStubProtocol.lastURL
        .flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems } ?? []
}

@Suite(.serialized) struct AnnotationTests {
    @Test func optimisticStarAndRollbackRestoresPreviousState() {
        var state = AnnotationState()
        let song = Song(id: "s1", title: "So What", starred: nil, userRating: 0)

        let mutation = state.beginToggleStar(for: song)
        #expect(state.isStarred(song) == true)
        #expect(state.isInFlight("s1") == true)
        #expect(mutation.syncPlan.starAction == .star)
        #expect(mutation.syncPlan.ratingToSet == nil)

        let rolledBack = state.rollback(mutation)
        #expect(rolledBack == true)
        #expect(state.isStarred(song) == false)
        #expect(state.isInFlight("s1") == false)
    }

    @Test func mutualExclusionBetweenStarredAndRatingOne() {
        var state = AnnotationState()
        let disliked = Song(id: "s1", title: "Track", starred: nil, userRating: 1)

        let starMutation = state.beginSetStarred(true, for: disliked)
        #expect(state.isStarred(disliked) == true)
        #expect(state.rating(disliked) == 0)
        #expect(starMutation.syncPlan.starAction == .star)
        #expect(starMutation.syncPlan.ratingToSet == 0)
        state.commit(starMutation)

        let dislikeMutation = state.beginSetRating(1, for: disliked)
        #expect(state.isStarred(disliked) == false)
        #expect(state.rating(disliked) == 1)
        #expect(dislikeMutation.syncPlan.starAction == .unstar)
        #expect(dislikeMutation.syncPlan.ratingToSet == 1)
        state.commit(dislikeMutation)
    }

    @Test func rapidClicksCoalesceAndIgnoreStaleResponses() {
        var state = AnnotationState()
        let song = Song(id: "s1", title: "Rapid", starred: nil, userRating: nil)

        let m1 = state.beginToggleStar(for: song)
        let m2 = state.beginToggleStar(for: song)
        let m3 = state.beginToggleStar(for: song)

        #expect(m1.generation == 1 && m2.generation == 2 && m3.generation == 3)
        #expect(state.isStarred(song) == true)
        #expect(m3.syncPlan.starAction == .star)

        #expect(state.rollback(m1) == false)
        #expect(state.isStarred(song) == true)
        #expect(state.isInFlight("s1") == true)

        #expect(state.commit(m2) == false)
        #expect(state.isInFlight("s1") == true)

        #expect(state.rollback(m3) == true)
        #expect(state.isStarred(song) == false)
        #expect(state.isInFlight("s1") == false)
    }

    @Test func reconcileUpdatesSyncedStarredWithoutClobberingInFlight() {
        var state = AnnotationState()
        let s1 = Song(id: "s1", title: "One")
        let s2 = Song(id: "s2", title: "Two", starred: "2026-01-01T00:00:00Z")
        let s3 = Song(id: "s3", title: "Three")

        let pending = state.beginSetStarred(true, for: s3)
        state.reconcile(starredSongIDs: ["s1"], ratings: ["s1": 5])

        #expect(state.isStarred(s1) == true)
        #expect(state.rating(s1) == 5)
        #expect(state.isStarred(s2) == false)
        #expect(state.isStarred(s3) == true)

        state.commit(pending)
        #expect(state.isStarred(s3) == true)
    }

    @Test func subsonicEndpointsStarUnstarSetRatingAndStarred2() async throws {
        let api = try annotationClient()

        try await api.star(songIDs: ["s1", "s2"], albumIDs: ["a1"], artistIDs: ["ar1"])
        #expect(AnnotationStubProtocol.lastURL?.path.hasSuffix("/rest/star.view") == true)
        let starParams = queryItems()
        #expect(starParams.filter { $0.name == "id" }.map(\.value) == ["s1", "s2"])
        #expect(starParams.first { $0.name == "albumId" }?.value == "a1")
        #expect(starParams.first { $0.name == "artistId" }?.value == "ar1")

        try await api.unstar(songIDs: ["s1"])
        #expect(AnnotationStubProtocol.lastURL?.path.hasSuffix("/rest/unstar.view") == true)
        #expect(queryItems().first { $0.name == "id" }?.value == "s1")

        try await api.setRating(id: "s1", rating: 4)
        #expect(AnnotationStubProtocol.lastURL?.path.hasSuffix("/rest/setRating.view") == true)
        #expect(queryItems().first { $0.name == "id" }?.value == "s1")
        #expect(queryItems().first { $0.name == "rating" }?.value == "4")

        let richAPI = try annotationClient(returning: """
        "starred2":{
          "artist":[{"id":"ar1","name":"Miles Davis","starred":"2026-01-01T10:00:00Z","userRating":5}],
          "album":[{"id":"al1","name":"Kind of Blue","starred":"2026-01-01T10:00:00Z","userRating":5,"recordLabels":[{"name":"Columbia"}]}],
          "song":[{
            "id":"s1","title":"So What","artist":"Miles Davis","displayArtist":"Miles Davis",
            "displayComposer":"Miles Davis","starred":"2026-01-01T10:00:00Z","userRating":5,
            "playCount":42,"created":"2025-05-01T00:00:00Z","played":"2026-05-01T00:00:00Z",
            "bpm":136,"channelCount":2,"bitDepth":24,"samplingRate":96000,"suffix":"flac",
            "replayGain":{"trackGain":-4.2,"albumGain":-3.8,"trackPeak":0.95,"albumPeak":0.98},
            "contributors":[{"role":"producer","artist":{"id":"c1","name":"Teo Macero"}}],
            "genres":[{"name":"Jazz"},{"name":"Modal Jazz"}],
            "moods":["Cool","Late Night"]
          }]
        }
        """)
        let starred = try await richAPI.starred()
        #expect(AnnotationStubProtocol.lastURL?.path.hasSuffix("/rest/getStarred2.view") == true)
        #expect(starred.artists.first?.starred == "2026-01-01T10:00:00Z")
        #expect(starred.albums.first?.userRating == 5)
        #expect(starred.albums.first?.recordLabelTags == [NamedTag(name: "Columbia")])

        let song = try #require(starred.songs.first)
        #expect(song.starred == "2026-01-01T10:00:00Z")
        #expect(song.userRating == 5)
        #expect(song.playCount == 42)
        #expect(song.created == "2025-05-01T00:00:00Z")
        #expect(song.played == "2026-05-01T00:00:00Z")
        #expect(song.bpm == 136)
        #expect(song.channelCount == 2)
        #expect(song.displayArtist == "Miles Davis")
        #expect(song.displayComposer == "Miles Davis")
        #expect(song.replayGain?.trackGain == -4.2)
        #expect(song.contributors?.first?.role == "producer")
        #expect(song.contributors?.first?.artist.name == "Teo Macero")
        #expect(song.genres?.map(\.name) == ["Jazz", "Modal Jazz"])
        #expect(song.moods == ["Cool", "Late Night"])
    }
}
