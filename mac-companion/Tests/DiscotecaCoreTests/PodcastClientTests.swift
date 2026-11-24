import DiscotecaCore
import Foundation
import Testing

@Test func podcastCatalogAndDownloadUseTheConfiguredHomelab() async throws {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [PodcastFixture.self]
    let session = URLSession(configuration: config)
    defer { session.invalidateAndCancel() }
    let client = try PodcastClient(address: " https://homelab.example:8475/discoteca ", session: session)

    let shows = try await client.catalog()
    let show = try #require(shows.first)
    #expect(show.title == "Programa de teste")
    #expect(show.episodes.map(\.status) == [.ready, .available])
    let ready = try #require(show.episodes.first)
    #expect(ready.durationSeconds == 150)
    #expect(ready.track(in: show).id == "podcast/programa/100")
    #expect(client.mediaURL(ready.audioUrl)?.absoluteString == "https://homelab.example:8475/api/podcasts/audio/programa/100")
    #expect(client.mediaURL(show.coverUrl)?.absoluteString == "https://homelab.example:8475/discoteca/covers/programa.jpg")
    #expect(client.mediaURL("https://other.example/audio") == nil)
    #expect(client.mediaURL("//homelab.example:8480/audio") == nil)
    try await client.requestDownload(showID: show.id, episodeID: "1")
    await #expect(throws: PodcastError.requestFailed) {
        try await client.requestDownload(showID: show.id, episodeID: "unknown")
    }
}

@Test func podcastAddressDefaultsToThePairedDiscotecaServiceOnly() throws {
    let server = try #require(URL(string: "https://homelab.example:8470"))
    #expect(PodcastClient.companionAddress(for: server) == "https://homelab.example:8475")
    #expect(PodcastClient.companionAddress(for: URL(string: "https://example.com:8470/navidrome")) == nil)
    #expect(throws: PodcastError.invalidAddress) { try PodcastClient(address: "http://homelab.example:8475") }
    #expect(throws: PodcastError.invalidAddress) { try PodcastClient(address: "https://user:password@homelab.example") }
}

private final class PodcastFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url else { return }
        let status: Int
        var body = Data()
        switch (request.httpMethod, url.path) {
        case ("GET", "/discoteca/api/podcasts"):
            status = 200
            body = Data("""
                {"shows":[{"id":"programa","title":"Programa de teste","coverUrl":"covers/programa.jpg","episodes":[
                  {"id":"100","title":"Mais recente","status":"ready","publishedAt":"2026-10-20","durationSeconds":150,
                   "audioUrl":"/api/podcasts/audio/programa/100"},
                  {"id":"1","title":"Estreia","status":"available","publishedAt":null,"durationSeconds":null,"audioUrl":null}
                ]}]}
                """.utf8)
        case ("POST", "/discoteca/api/podcasts/download"):
            let stream = request.httpBodyStream
            stream?.open()
            defer { stream?.close() }
            var buffer = [UInt8](repeating: 0, count: 512)
            let size = stream?.read(&buffer, maxLength: buffer.count) ?? 0
            let payload = size > 0 ? try? JSONDecoder().decode([String: String].self, from: Data(buffer.prefix(size))) : nil
            status = payload == ["showId": "programa", "episodeId": "1"]
                && request.value(forHTTPHeaderField: "Content-Type") == "application/json" ? 202 : 400
        default:
            status = 404
        }
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }
}
