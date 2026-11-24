import Foundation

public enum CatalogError: LocalizedError {
    case unavailable

    public var errorDescription: String? {
        "Não foi possível carregar a curadoria da Discoteca. Confira o endereço do Homelab e tente novamente."
    }
}

public struct CatalogRecord: Decodable, Identifiable, Sendable {
    public let id: String
    public let artist: String
    public let title: String
    public let year: String?
    public let kind: String?
    public let axis: String?
    public let collection: String?
    public let tier: String?
    public let estGb: Double?
    public let description: String?
    public let highlights: [String]?
    public let selected: Bool
    public let status: String
    public let coverUrl: String?
    public let albumStates: [String: AlbumState]?
    public let albumSizes: [String: AlbumSize]?

    public struct AlbumState: Decodable, Sendable {
        public let selected: Bool?
        public let status: String?
    }

    public struct AlbumSize: Decodable, Sendable {
        public let sizeBytes: Int64?
        public let sizeEstimated: Bool?
        public let sizedCount: Int?
        public let trackCount: Int?
    }

    public var isDiscography: Bool { kind == "Discografia" || tier == "Pilar" }
    public var albums: [CatalogAlbum] {
        let names = highlights.flatMap { $0.isEmpty ? nil : $0 } ?? [title]
        return names.enumerated().map { index, raw in
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            let title = trimmed.replacingOccurrences(of: #"\s*\([^()]+\)\s*$"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let suffix = trimmed.dropFirst(title.count)
            let albumYear = suffix.range(of: #"\d{4}"#, options: .regularExpression).map { String(suffix[$0]) } ?? year
            let slug = title.lowercased().replacingOccurrences(of: #"[^a-z0-9]+"#, with: "-", options: .regularExpression)
                .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
            let saved = albumStates?[slug.isEmpty ? "album" : slug]
            let credit = Self.artistCredit(in: suffix) ?? artist
            return CatalogAlbum(id: "\(id)/\(index)", itemID: id, title: title.isEmpty ? raw : title, raw: raw,
                                artist: credit, coverArtist: artist, year: albumYear, axis: axis,
                                selected: saved?.selected ?? selected,
                                status: saved?.status ?? (names.count > 1 && CatalogAlbum.savedStatuses.contains(status) ? "a_baixar" : status),
                                size: albumSizes?[raw])
        }
    }

    private static func artistCredit(in suffix: Substring) -> String? {
        let value = suffix.trimmingCharacters(in: .whitespacesAndNewlines)
        guard value.first == "(", let range = value.range(of: #",\s*(?:19|20)\d{2}\)$"#, options: .regularExpression) else { return nil }
        let credit = value[value.index(after: value.startIndex)..<range.lowerBound].trimmingCharacters(in: .whitespaces)
        let annotations = #"^(?:com\s|ao vivo\b|edição\b|reedi|póstum|dir\.|deluxe\b|vol\b)"#
        guard !credit.isEmpty, credit.range(of: annotations, options: [.regularExpression, .caseInsensitive]) == nil else { return nil }
        return credit
    }
}

public struct CatalogAlbum: Identifiable, Sendable {
    public static let savedStatuses = ["salvo", "ouvindo", "completo"]
    public let id: String
    public let itemID: String
    public let title: String
    public let raw: String
    public let artist: String
    public let coverArtist: String
    public let year: String?
    public let axis: String?
    public let selected: Bool
    public let status: String
    public let size: CatalogRecord.AlbumSize?
}

public struct CatalogTrack: Decodable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let artist: String?
    public let album: String?
    public let albumArtist: String?
    public let year: String?
    public let genre: String?
    public let label: String?
    public let duration: Double?
    public let disc: Int?
    public let number: Int?
    public let composer: String?
    public let editionDate: String?
    public let explicit: Bool?
    public let isrc: ISRC?
    public let sizeBytes: Int64?
    public let sizeEstimated: Bool?
    public let source: String?
    public let url: URL?
    public let coverUrl: String?

    public struct ISRC: Decodable, Sendable {
        public let value: String

        public init(from decoder: Decoder) throws {
            let container = try decoder.singleValueContainer()
            if let single = try? container.decode(String.self) {
                value = single
            } else {
                value = try container.decode([String].self).joined(separator: ", ")
            }
        }
    }
}

public struct CatalogPage: Decodable, Sendable {
    public struct Coverage: Decodable, Sendable {
        public let resolved: Int
        public let total: Int
    }
    public let tracks: [CatalogTrack]
    public let total: Int
    public let page: Int
    public let pageSize: Int
    public let coverage: Coverage?

    public var pageCount: Int { max(1, total / max(1, pageSize) + (total % max(1, pageSize) > 0 ? 1 : 0)) }
}

public struct CatalogClient: Sendable {
    private struct Records: Decodable { let items: [CatalogRecord] }
    private let companion: PodcastClient
    private let session: URLSession

    public init(address: String, session: URLSession = .shared) throws {
        companion = try PodcastClient(address: address)
        self.session = session
    }

    public func records() async throws -> [CatalogRecord] {
        let result: Records = try await fetch("api/catalog")
        return result.items
    }

    public func tracks(search: String, sort: String, page: Int, album: CatalogAlbum?) async throws -> CatalogPage {
        var query: [URLQueryItem] = [
            .init(name: "source", value: "catalog"), .init(name: "q", value: search),
            .init(name: "sort", value: album == nil ? sort : "album"), .init(name: "page", value: String(page)),
        ]
        if let album {
            query += [.init(name: "item", value: album.itemID), .init(name: "album", value: album.raw)]
        }
        return try await fetch("api/tracks", query: query)
    }

    public func mediaURL(_ path: String?) -> URL? { companion.mediaURL(path) }

    public func cover(for album: CatalogAlbum) -> URL? {
        url("api/album-cover", [.init(name: "artist", value: album.coverArtist),
                                .init(name: "album", value: album.raw), .init(name: "v", value: "2")])
    }

    public func webURL() -> URL { companion.base }

    private func url(_ path: String, _ query: [URLQueryItem]) -> URL? {
        guard var parts = URLComponents(url: companion.base.appending(path: path), resolvingAgainstBaseURL: false) else {
            return nil
        }
        if !query.isEmpty {
            parts.queryItems = query
            parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        return parts.url
    }

    private func fetch<T: Decodable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
        guard let url = url(path, query) else { throw CatalogError.unavailable }
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw CatalogError.unavailable }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
