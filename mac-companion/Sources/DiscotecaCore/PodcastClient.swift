import Foundation

public struct PodcastShow: Decodable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let coverUrl: String?
    public let sizeBytes: Int64?
    public let sizeEstimated: Bool?
    public let sizedCount: Int?
    public let episodes: [PodcastEpisode]
}

public struct PodcastEpisode: Decodable, Identifiable, Sendable {
    public enum Status: String, Decodable, Sendable {
        case available, queued, downloading, ready, error
    }

    public let id: String
    public let title: String
    public let number: String?
    public let publishedAt: String?
    public let durationSeconds: Double?
    public let sizeBytes: Int64?
    public let sizeEstimated: Bool?
    public var status: Status
    public let audioUrl: String?

    public func track(in show: PodcastShow) -> Song {
        Song(id: "podcast/\(show.id)/\(id)", title: title, artist: show.title, album: nil, albumId: nil,
             coverArt: nil, duration: durationSeconds, suffix: nil, size: sizeEstimated == true ? nil : sizeBytes, bitRate: nil, genre: "Podcast",
             year: nil, track: nil, discNumber: nil)
    }
}

public enum PodcastError: LocalizedError {
    case invalidAddress, unavailable, incompatible, requestFailed

    public var errorDescription: String? {
        switch self {
        case .invalidAddress: "Informe o endereço HTTPS da Discoteca do homelab."
        case .unavailable: "Confira o endereço da Discoteca e a conexão com o Tailscale."
        case .incompatible: "O servidor precisa oferecer o catálogo de podcasts da Discoteca."
        case .requestFailed: "O homelab não aceitou o pedido de download. Tente novamente."
        }
    }
}

public struct PodcastClient: Sendable {
    private struct Catalog: Decodable {
        let shows: [PodcastShow]
    }

    private struct Download: Encodable {
        let showId: String
        let episodeId: String
    }

    public let base: URL
    private let session: URLSession

    public init(address: String, session: URLSession = .shared) throws {
        guard var parts = URLComponents(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = parts.host?.lowercased(), !host.isEmpty,
              let scheme = parts.scheme?.lowercased(),
              scheme == "https" || (scheme == "http" && ["127.0.0.1", "localhost"].contains(host)),
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              (parts.port ?? 443) > 0, (parts.port ?? 443) <= 65_535 else {
            throw PodcastError.invalidAddress
        }
        parts.scheme = scheme
        parts.host = host
        if !parts.percentEncodedPath.hasSuffix("/") { parts.percentEncodedPath += "/" }
        guard let url = parts.url else { throw PodcastError.invalidAddress }
        base = url
        self.session = session
    }

    public static func companionAddress(for musicServer: URL?) -> String? {
        guard let musicServer, var parts = URLComponents(url: musicServer, resolvingAgainstBaseURL: false),
              parts.scheme == "https", parts.port == 8470, parts.path.isEmpty || parts.path == "/" else { return nil }
        parts.port = 8475
        return parts.string
    }

    public func mediaURL(_ path: String?) -> URL? {
        guard let path, !path.isEmpty, let url = URL(string: path, relativeTo: base)?.absoluteURL,
              url.scheme == base.scheme, url.host == base.host, url.port == base.port,
              url.user == nil, url.password == nil else { return nil }
        return url
    }

    public func catalog() async throws -> [PodcastShow] {
        let request = URLRequest(url: base.appending(path: "api/podcasts"), cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: 15)
        let (data, response) = try await session.data(for: request)
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200:
            guard let catalog = try? JSONDecoder().decode(Catalog.self, from: data) else {
                throw PodcastError.incompatible
            }
            return catalog.shows
        case 404, 501: throw PodcastError.incompatible
        default: throw PodcastError.unavailable
        }
    }

    public func requestDownload(showID: String, episodeID: String) async throws {
        var request = URLRequest(url: base.appending(path: "api/podcasts/download"), timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(Download(showId: showID, episodeId: episodeID))
        let (_, response) = try await session.data(for: request)
        guard let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
            throw PodcastError.requestFailed
        }
    }
}
