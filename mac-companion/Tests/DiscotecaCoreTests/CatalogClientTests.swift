import DiscotecaCore
import Foundation
import Testing

@Test func curatedCatalogUsesWebAlbumStateAndPagedTrackIdentity() async throws {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [CatalogFixture.self]
    let session = URLSession(configuration: configuration)
    defer { session.invalidateAndCancel() }
    let client = try CatalogClient(address: "https://homelab.example:8475/discoteca", session: session)

    let records = try await client.records()
    let first = try #require(records.first)
    let album = try #require(first.albums.first)
    #expect(first.isDiscography)
    #expect(album.title == "Primeiro disco")
    #expect(album.artist == "Artista + convidado")
    #expect(album.coverArtist == "Coletânea")
    #expect(album.year == "1996")
    #expect(!album.selected && album.status == "salvo" && album.size?.sizeBytes == 100_000_000)
    #expect(first.albums.last?.status == "a_baixar")
    #expect(client.cover(for: album)?.absoluteString.contains("album=Primeiro%20disco%20(Artista%20%2B%20convidado,%201996)") == true)
    #expect(client.mediaURL("//other.example/cover.jpg") == nil)

    let page = try await client.tracks(search: "A+B", sort: "title", page: 2, album: album)
    #expect(page.page == 2 && page.pageCount == 3 && page.total == 5)
    #expect(page.tracks.first?.year == "1996")
    #expect(page.tracks.first?.isrc?.value == "A01, A02")
    #expect(page.coverage?.resolved == 1)
}

private final class CatalogFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url else { return }
        let status: Int
        let json: String
        switch url.path {
        case "/discoteca/api/catalog":
            status = 200
            json = """
                {"items":[{"id":"record","artist":"Coletânea","title":"Discografia","year":"1996–1999","tier":"Pilar",
                  "selected":true,"status":"salvo","highlights":["Primeiro disco (Artista + convidado, 1996)","Segundo disco (1999)"],
                  "albumStates":{"primeiro-disco":{"selected":false,"status":"salvo"}},
                  "albumSizes":{"Primeiro disco (Artista + convidado, 1996)":{"sizeBytes":100000000}}}]}
                """
        case "/discoteca/api/tracks":
            let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
            let known = Dictionary(uniqueKeysWithValues: (query ?? []).map { ($0.name, $0.value ?? "") })
            status = known == ["source":"catalog", "q":"A+B", "page":"2", "sort":"album",
                               "item":"record", "album":"Primeiro disco (Artista + convidado, 1996)"] ? 200 : 400
            json = """
                {"tracks":[{"id":"track","title":"Faixa","year":"1996","isrc":["A01","A02"]}],
                 "total":5,"page":2,"pageSize":2,"coverage":{"resolved":1,"total":2}}
                """
        default:
            status = 404
            json = "{}"
        }
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
