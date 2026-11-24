import CryptoKit
import Foundation

public struct Song: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let title: String
    public let artist: String?
    public let album: String?
    public let albumId: String?
    public let coverArt: String?
    public let duration: Double?
    public let suffix: String?
    public private(set) var size: Int64?
    public let bitRate: Int?
    public let genre: String?
    public let year: Int?
    public let track: Int?
    public let discNumber: Int?

    public func withFileSize(_ bytes: Int64) -> Song {
        var copy = self
        copy.size = bytes
        return copy
    }

    public var detail: String {
        [artist, album].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

public struct LyricLine: Codable, Sendable {
    public let start: Double?
    public let value: String
}

public struct Lyrics: Codable, Sendable {
    public let synced: Bool
    public let line: [LyricLine]
}

public struct SubsonicClient: Sendable {
    private struct Envelope: Decodable {
        let response: Response
        enum CodingKeys: String, CodingKey { case response = "subsonic-response" }
    }

    private struct Response: Decodable {
        let status: String
        let error: Failure?
        let searchResult3: SearchResult?
        let lyricsList: LyricsList?
    }

    private struct Failure: Decodable { let code: Int }
    private struct SearchResult: Decodable { let song: [Song]? }
    private struct LyricsList: Decodable { let structuredLyrics: [Lyrics]? }

    private final class Redirects: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
        ) {
            let original = task.originalRequest?.url
            let destination = request.url
            let sameOrigin = original?.scheme == destination?.scheme
                && original?.host == destination?.host && original?.port == destination?.port
            completionHandler(sameOrigin ? request : nil)
        }
    }

    public let connection: LibraryConnection
    private let session: URLSession

    public init(connection: LibraryConnection, session: URLSession? = nil) {
        self.connection = connection
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 15 * 60
        config.urlCache = nil
        self.session = session ?? URLSession(configuration: config, delegate: Redirects(), delegateQueue: nil)
    }

    func url(_ endpoint: String, parameters: [URLQueryItem] = [], salt: String = UUID().uuidString) -> URL {
        let token = Insecure.MD5.hash(data: Data((connection.password + salt).utf8))
            .map { String(format: "%02x", $0) }.joined()
        let endpointURL = connection.server.appending(path: "rest/\(endpoint).view")
        // LibraryConnection validates the base URL. URLQueryItem escapes all user input.
        var parts = URLComponents(url: endpointURL, resolvingAgainstBaseURL: false)!
        let auth = connection.paired == true ? [URLQueryItem(name: "apiKey", value: connection.password)] : [
            URLQueryItem(name: "u", value: connection.username),
            URLQueryItem(name: "t", value: token),
            URLQueryItem(name: "s", value: salt),
        ]
        parts.queryItems = auth + [
            URLQueryItem(name: "v", value: "1.16.1"),
            URLQueryItem(name: "c", value: "DiscotecaMac"),
            URLQueryItem(name: "f", value: "json"),
        ] + parameters
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return parts.url!
    }

    private func request(_ endpoint: String, _ parameters: [URLQueryItem] = []) async throws -> Response {
        let data: Data
        let response: URLResponse
        do { (data, response) = try await session.data(from: url(endpoint, parameters: parameters)) }
        catch is CancellationError { throw CancellationError() }
        catch { throw LibraryError.unavailable }

        guard let http = response as? HTTPURLResponse else { throw LibraryError.invalidResponse }
        if [401, 403].contains(http.statusCode) { throw LibraryError.rejectedCredentials }
        guard http.statusCode == 200 else { throw LibraryError.unavailable }
        guard let decoded = try? JSONDecoder().decode(Envelope.self, from: data).response else {
            throw LibraryError.invalidResponse
        }
        if [40, 41, 50].contains(decoded.error?.code ?? 0) { throw LibraryError.rejectedCredentials }
        guard decoded.status == "ok" else { throw LibraryError.invalidResponse }
        return decoded
    }

    public func ping() async throws {
        _ = try await request("ping")
    }

    public func songs(query: String = "") async throws -> [Song] {
        let pageSize = 200
        var offset = 0
        var songs: [Song] = []
        var seen: Set<String> = []
        while true {
            try Task.checkCancellation()
            let page = try await request("search3", [
                URLQueryItem(name: "query", value: query),
                URLQueryItem(name: "artistCount", value: "0"),
                URLQueryItem(name: "albumCount", value: "0"),
                URLQueryItem(name: "songCount", value: String(pageSize)),
                URLQueryItem(name: "songOffset", value: String(offset)),
            ]).searchResult3?.song ?? []
            let fresh = page.filter { seen.insert($0.id).inserted }
            songs.append(contentsOf: fresh)
            if page.count < pageSize || fresh.isEmpty { return songs }
            offset += page.count
        }
    }

    public func stream(_ id: String) -> URL {
        url("stream", parameters: [.init(name: "id", value: id), .init(name: "format", value: "raw")])
    }

    public func artwork(_ id: String) async -> Data? {
        let artworkURL = url("getCoverArt", parameters: [.init(name: "id", value: id), .init(name: "size", value: "240")])
        guard let (data, response) = try? await session.data(from: artworkURL),
              (response as? HTTPURLResponse)?.statusCode == 200,
              response.mimeType?.hasPrefix("image/") == true, data.count <= 1_048_576 else { return nil }
        return data
    }

    public func lyrics(_ id: String) async throws -> Lyrics? {
        let options = try await request("getLyricsBySongId", [.init(name: "id", value: id)]).lyricsList?.structuredLyrics ?? []
        return options.first { $0.synced && $0.line.contains { $0.start != nil } } ?? options.first
    }

    public func download(_ id: String) async throws -> URL {
        let requestURL = url("download", parameters: [.init(name: "id", value: id)])
        let file: URL
        let response: URLResponse
        do { (file, response) = try await session.download(from: requestURL) }
        catch is CancellationError { throw CancellationError() }
        catch { throw LibraryError.unavailable }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            try? FileManager.default.removeItem(at: file)
            throw LibraryError.unavailable
        }
        let type = http.mimeType?.lowercased() ?? ""
        guard type.hasPrefix("audio/") || type == "application/octet-stream" || type == "application/ogg" else {
            try? FileManager.default.removeItem(at: file)
            throw LibraryError.invalidResponse
        }
        return file
    }
}
