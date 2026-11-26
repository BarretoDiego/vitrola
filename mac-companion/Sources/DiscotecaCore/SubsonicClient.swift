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
    public var artistId: String? = nil
    public var isrc: [String]? = nil
    public var bitDepth: Int? = nil
    public var samplingRate: Int? = nil
    public var path: String? = nil
    public var mediaType: String? = nil
    public var starred: String? = nil
    public var userRating: Int? = nil
    public var playCount: Int? = nil
    public var created: String? = nil
    public var played: String? = nil
    public var replayGain: ReplayGain? = nil
    public var bpm: Int? = nil
    public var channelCount: Int? = nil
    public var displayArtist: String? = nil
    public var displayComposer: String? = nil
    public var contributors: [Contributor]? = nil
    public var genres: [NamedTag]? = nil
    public var moods: [String]? = nil

    public init(
        id: String,
        title: String,
        artist: String? = nil,
        album: String? = nil,
        albumId: String? = nil,
        coverArt: String? = nil,
        duration: Double? = nil,
        suffix: String? = nil,
        size: Int64? = nil,
        bitRate: Int? = nil,
        genre: String? = nil,
        year: Int? = nil,
        track: Int? = nil,
        discNumber: Int? = nil,
        artistId: String? = nil,
        isrc: [String]? = nil,
        bitDepth: Int? = nil,
        samplingRate: Int? = nil,
        path: String? = nil,
        mediaType: String? = nil,
        starred: String? = nil,
        userRating: Int? = nil,
        playCount: Int? = nil,
        created: String? = nil,
        played: String? = nil,
        replayGain: ReplayGain? = nil,
        bpm: Int? = nil,
        channelCount: Int? = nil,
        displayArtist: String? = nil,
        displayComposer: String? = nil,
        contributors: [Contributor]? = nil,
        genres: [NamedTag]? = nil,
        moods: [String]? = nil
    ) {
        self.id = id
        self.title = title
        self.artist = artist
        self.album = album
        self.albumId = albumId
        self.coverArt = coverArt
        self.duration = duration
        self.suffix = suffix
        self.size = size
        self.bitRate = bitRate
        self.genre = genre
        self.year = year
        self.track = track
        self.discNumber = discNumber
        self.artistId = artistId
        self.isrc = isrc
        self.bitDepth = bitDepth
        self.samplingRate = samplingRate
        self.path = path
        self.mediaType = mediaType
        self.starred = starred
        self.userRating = userRating
        self.playCount = playCount
        self.created = created
        self.played = played
        self.replayGain = replayGain
        self.bpm = bpm
        self.channelCount = channelCount
        self.displayArtist = displayArtist
        self.displayComposer = displayComposer
        self.contributors = contributors
        self.genres = genres
        self.moods = moods
    }

    public func withFileSize(_ bytes: Int64) -> Song {
        var copy = self
        copy.size = bytes
        return copy
    }

    public var detail: String {
        [artist, album].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

public enum LyricsSource: String, Codable, Hashable, Sendable {
    case embedded
    case subsonic
    case lrclib
    case cache
}

public struct LyricLine: Codable, Hashable, Sendable {
    public let start: Double?
    public let value: String

    public init(start: Double?, value: String) {
        self.start = start
        self.value = value
    }
}

public struct Lyrics: Codable, Hashable, Sendable {
    public let synced: Bool
    public let line: [LyricLine]
    public let offset: Int?
    public let lang: String?
    public let displayArtist: String?
    public let displayTitle: String?
    public let source: LyricsSource?

    public init(
        synced: Bool,
        line: [LyricLine],
        offset: Int? = nil,
        lang: String? = nil,
        displayArtist: String? = nil,
        displayTitle: String? = nil,
        source: LyricsSource? = nil
    ) {
        self.synced = synced
        self.line = line
        self.offset = offset
        self.lang = lang
        self.displayArtist = displayArtist
        self.displayTitle = displayTitle
        self.source = source
    }

    /// Aplica `offset` (ms) nos timestamps. Positivo adianta a letra (`start - offset`), negativo atrasa.
    public func applyingOffset(_ extraOffsetMs: Int = 0) -> Lyrics {
        let total = (offset ?? 0) + extraOffsetMs
        guard synced, total != 0 else {
            return Lyrics(
                synced: synced,
                line: line,
                offset: nil,
                lang: lang,
                displayArtist: displayArtist,
                displayTitle: displayTitle,
                source: source
            )
        }
        let shifted = line.map { entry -> LyricLine in
            guard let start = entry.start else { return entry }
            return LyricLine(start: max(0, start - Double(total)), value: entry.value)
        }
        return Lyrics(
            synced: synced,
            line: shifted,
            offset: nil,
            lang: lang,
            displayArtist: displayArtist,
            displayTitle: displayTitle,
            source: source
        )
    }

    public func withSource(_ newSource: LyricsSource) -> Lyrics {
        Lyrics(
            synced: synced,
            line: line,
            offset: offset,
            lang: lang,
            displayArtist: displayArtist,
            displayTitle: displayTitle,
            source: newSource
        )
    }

    /// Índice da linha ativa dado o tempo atual da faixa em segundos e um ajuste manual opcional em ms.
    public func activeLineIndex(at elapsedSeconds: Double, offsetAdjustmentMs: Int = 0) -> Int? {
        guard synced, elapsedSeconds.isFinite else { return nil }
        let effectiveMs = elapsedSeconds * 1000 + Double((offset ?? 0) + offsetAdjustmentMs)
        return line.indices.last { index in
            line[index].start.map { $0 <= effectiveMs } ?? false
        }
    }

    /// Tempo em segundos para fazer seek ao clicar numa linha sincronizada considerando `offset` + ajuste manual.
    public func seekSeconds(forLineAt index: Int, offsetAdjustmentMs: Int = 0) -> Double? {
        guard synced, line.indices.contains(index), let start = line[index].start else { return nil }
        let targetMs = max(0, start - Double((offset ?? 0) + offsetAdjustmentMs))
        return targetMs / 1000
    }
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
        let lyrics: LegacyLyricsPayload?
        let albumList2: AlbumList?
        let artists: ArtistIndexes?
        let artist: ArtistPayload?
        let album: AlbumPayload?
        let playlists: PlaylistList?
        let playlist: PlaylistPayload?
        let genres: GenreList?
        let starred2: StarredPayload?
        let openSubsonicExtensions: [ExtensionPayload]?
        let playQueueByIndex: PlayQueueByIndexPayload?
        let playQueue: PlayQueuePayload?
        let similarSongs2: SongListPayload?
        let topSongs: SongListPayload?
        let randomSongs: SongListPayload?
        let songsByGenre: SongListPayload?
        let internetRadioStations: RadioStationsPayload?
        let artistInfo2: ArtistInfo2Payload?
        let albumInfo2: AlbumInfo2Payload?
    }

    private struct ExtensionPayload: Decodable {
        let name: String
        let versions: [Int]?
    }

    private struct SongListPayload: Decodable {
        let song: [Song]?
    }

    private struct PlayQueueByIndexPayload: Decodable {
        let entry: [Song]?
        let currentIndex: Int?
        let position: Int64?
        let username: String?
        let changed: String?
        let changedBy: String?
    }

    private struct PlayQueuePayload: Decodable {
        let entry: [Song]?
        let current: String?
        let position: Int64?
        let username: String?
        let changed: String?
        let changedBy: String?

        private enum CodingKeys: String, CodingKey {
            case entry, current, position, username, changed, changedBy
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            entry = try container.decodeIfPresent([Song].self, forKey: .entry)
            if let str = try? container.decodeIfPresent(String.self, forKey: .current) {
                current = str
            } else if let num = try? container.decodeIfPresent(Int.self, forKey: .current) {
                current = String(num)
            } else {
                current = nil
            }
            position = try container.decodeIfPresent(Int64.self, forKey: .position)
            username = try container.decodeIfPresent(String.self, forKey: .username)
            changed = try container.decodeIfPresent(String.self, forKey: .changed)
            changedBy = try container.decodeIfPresent(String.self, forKey: .changedBy)
        }
    }

    private struct RadioStationsPayload: Decodable {
        let internetRadioStation: [InternetRadioStation]?
    }

    private struct ArtistInfo2Payload: Decodable {
        let biography: String?
        let musicBrainzId: String?
        let lastFmUrl: String?
        let smallImageUrl: String?
        let mediumImageUrl: String?
        let largeImageUrl: String?
        let similarArtist: [Artist]?
    }

    private struct AlbumInfo2Payload: Decodable {
        let notes: String?
        let musicBrainzId: String?
        let lastFmUrl: String?
        let smallImageUrl: String?
        let mediumImageUrl: String?
        let largeImageUrl: String?
    }

    private struct GenreList: Decodable {
        struct Genre: Decodable { let value: String }
        let genre: [Genre]?
    }

    private struct Failure: Decodable {
        let code: Int
        let message: String?
    }
    private struct SearchResult: Decodable {
        let artist: [Artist]?
        let album: [Album]?
        let song: [Song]?
    }
    private struct AlbumList: Decodable { let album: [Album]? }
    private struct ArtistIndexes: Decodable {
        struct Index: Decodable { let artist: [Artist]? }
        let index: [Index]?
    }
    private struct ArtistPayload: Decodable {
        let id: String
        let name: String
        let albumCount: Int?
        let coverArt: String?
        let starred: String?
        let userRating: Int?
        let album: [Album]?
    }
    private struct AlbumPayload: Decodable {
        enum Keys: String, CodingKey { case song }
        let album: Album
        let song: [Song]
        init(from decoder: Decoder) throws {
            album = try Album(from: decoder)
            song = try decoder.container(keyedBy: Keys.self).decodeIfPresent([Song].self, forKey: .song) ?? []
        }
    }
    private struct PlaylistList: Decodable { let playlist: [Playlist]? }
    private struct PlaylistPayload: Decodable {
        let id: String?
        let name: String?
        let songCount: Int?
        let duration: Double?
        let coverArt: String?
        let owner: String?
        let comment: String?
        let isPublic: Bool?
        let readonly: Bool?
        let entry: [Song]?

        private enum CodingKeys: String, CodingKey {
            case id, name, songCount, duration, coverArt, owner, comment, readonly, entry
            case isPublic = "public"
        }

        var asPlaylist: Playlist? {
            guard let id, let name else { return nil }
            return Playlist(
                id: id,
                name: name,
                songCount: songCount,
                duration: duration,
                coverArt: coverArt,
                owner: owner,
                comment: comment,
                isPublic: isPublic,
                readonly: readonly
            )
        }
    }
    private struct LyricsList: Decodable { let structuredLyrics: [Lyrics]? }
    private struct LegacyLyricsPayload: Decodable {
        let artist: String?
        let title: String?
        let value: String?
    }
    private struct StarredPayload: Decodable {
        let artist: [Artist]?
        let album: [Album]?
        let song: [Song]?
    }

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

    public func artwork(_ id: String, size: Int = 300) async -> Data? {
        let artworkURL = url("getCoverArt", parameters: [.init(name: "id", value: id), .init(name: "size", value: String(size))])
        guard let (data, response) = try? await session.data(from: artworkURL),
              (response as? HTTPURLResponse)?.statusCode == 200,
              response.mimeType?.hasPrefix("image/") == true, data.count <= 4_194_304 else { return nil }
        return data
    }

    /// Uma página de faixas da biblioteca inteira (`search3` sem termo), em ordem do servidor.
    public func songsPage(offset: Int, count: Int = 100) async throws -> [Song] {
        try await request("search3", [
            URLQueryItem(name: "query", value: ""),
            URLQueryItem(name: "artistCount", value: "0"),
            URLQueryItem(name: "albumCount", value: "0"),
            URLQueryItem(name: "songCount", value: String(count)),
            URLQueryItem(name: "songOffset", value: String(offset)),
        ]).searchResult3?.song ?? []
    }

    public func search(_ query: String, limit: Int = 24) async throws -> SearchResults {
        let result = try await request("search3", [
            URLQueryItem(name: "query", value: query),
            URLQueryItem(name: "artistCount", value: String(limit)),
            URLQueryItem(name: "albumCount", value: String(limit)),
            URLQueryItem(name: "songCount", value: String(limit * 2)),
        ]).searchResult3
        return SearchResults(artists: result?.artist ?? [], albums: result?.album ?? [], songs: result?.song ?? [])
    }

    public func albums(_ list: AlbumListType, size: Int = 40, offset: Int = 0) async throws -> [Album] {
        try await request("getAlbumList2", [
            URLQueryItem(name: "type", value: list.rawValue),
            URLQueryItem(name: "size", value: String(size)),
            URLQueryItem(name: "offset", value: String(offset)),
        ]).albumList2?.album ?? []
    }

    /// Álbuns de um gênero (`getAlbumList2` por gênero), usado para indexar o que não é música.
    public func albums(genre: String, size: Int = 500, offset: Int = 0) async throws -> [Album] {
        try await request("getAlbumList2", [
            URLQueryItem(name: "type", value: "byGenre"),
            URLQueryItem(name: "genre", value: genre),
            URLQueryItem(name: "size", value: String(size)),
            URLQueryItem(name: "offset", value: String(offset)),
        ]).albumList2?.album ?? []
    }

    public func genres() async throws -> [String] {
        try await request("getGenres").genres?.genre?.map(\.value) ?? []
    }

    public func artists() async throws -> [Artist] {
        let indexes = try await request("getArtists").artists?.index ?? []
        return indexes.flatMap { $0.artist ?? [] }
    }

    public func artist(_ id: String) async throws -> ArtistDetail {
        guard let payload = try await request("getArtist", [.init(name: "id", value: id)]).artist else {
            throw LibraryError.invalidResponse
        }
        let artist = Artist(
            id: payload.id,
            name: payload.name,
            albumCount: payload.albumCount,
            coverArt: payload.coverArt,
            starred: payload.starred,
            userRating: payload.userRating
        )
        let albums = (payload.album ?? []).sorted {
            switch ($0.year, $1.year) {
            case let (lhs?, rhs?) where lhs != rhs: return lhs < rhs
            case (nil, _?): return false
            case (_?, nil): return true
            default: return $0.name.localizedStandardCompare($1.name) == .orderedAscending
            }
        }
        return ArtistDetail(artist: artist, albums: albums)
    }

    public func album(_ id: String) async throws -> AlbumDetail {
        let response = try await request("getAlbum", [.init(name: "id", value: id)])
        guard let payload = response.album else { throw LibraryError.invalidResponse }
        let songs = payload.song.sorted {
            ($0.discNumber ?? 1, $0.track ?? 0) < ($1.discNumber ?? 1, $1.track ?? 0)
        }
        return AlbumDetail(album: payload.album, songs: songs)
    }

    public func playlists() async throws -> [Playlist] {
        try await request("getPlaylists").playlists?.playlist ?? []
    }

    public func playlistSongs(_ id: String) async throws -> [Song] {
        try await request("getPlaylist", [.init(name: "id", value: id)]).playlist?.entry ?? []
    }

    // MARK: Playlists CRUD

    @discardableResult
    public func createPlaylist(name: String, songIDs: [String] = []) async throws -> Playlist? {
        var params = [URLQueryItem(name: "name", value: name)]
        params.append(contentsOf: songIDs.map { URLQueryItem(name: "songId", value: $0) })
        return try await request("createPlaylist", params).playlist?.asPlaylist
    }

    public func updatePlaylist(
        id: String,
        name: String? = nil,
        comment: String? = nil,
        songIDsToAdd: [String] = [],
        songIndicesToRemove: [Int] = []
    ) async throws {
        var params = [URLQueryItem(name: "playlistId", value: id)]
        if let name {
            params.append(URLQueryItem(name: "name", value: name))
        }
        if let comment {
            params.append(URLQueryItem(name: "comment", value: comment))
        }
        params.append(contentsOf: songIDsToAdd.map { URLQueryItem(name: "songIdToAdd", value: $0) })
        params.append(contentsOf: songIndicesToRemove.map { URLQueryItem(name: "songIndexToRemove", value: String($0)) })
        _ = try await request("updatePlaylist", params)
    }

    public func deletePlaylist(id: String) async throws {
        _ = try await request("deletePlaylist", [URLQueryItem(name: "id", value: id)])
    }

    // MARK: OpenSubsonic Extensions & Fila Sincronizada

    public func openSubsonicExtensions() async throws -> [String: [Int]] {
        let items = try await request("getOpenSubsonicExtensions").openSubsonicExtensions ?? []
        var result: [String: [Int]] = [:]
        for item in items {
            result[item.name] = item.versions ?? []
        }
        return result
    }

    public func playQueueByIndex() async throws -> RemotePlayQueueSnapshot? {
        guard let payload = try await request("getPlayQueueByIndex").playQueueByIndex else {
            return nil
        }
        let songs = payload.entry ?? []
        guard !songs.isEmpty else { return nil }
        return RemotePlayQueueSnapshot(
            songs: songs,
            currentIndex: payload.currentIndex,
            positionMs: payload.position ?? 0,
            changed: QueueSyncReconciler.parseISO8601Date(payload.changed),
            changedBy: payload.changedBy,
            username: payload.username
        )
    }

    public func savePlayQueueByIndex(songIDs: [String], currentIndex: Int? = nil, positionMs: Int64? = nil) async throws {
        var params = songIDs.map { URLQueryItem(name: "id", value: $0) }
        if let currentIndex {
            params.append(URLQueryItem(name: "currentIndex", value: String(currentIndex)))
        }
        if let positionMs {
            params.append(URLQueryItem(name: "position", value: String(max(0, positionMs))))
        }
        _ = try await request("savePlayQueueByIndex", params)
    }

    public func playQueue() async throws -> RemotePlayQueueSnapshot? {
        guard let payload = try await request("getPlayQueue").playQueue else {
            return nil
        }
        let songs = payload.entry ?? []
        guard !songs.isEmpty else { return nil }
        let currentIndex = payload.current.flatMap { currentId in
            songs.firstIndex { $0.id == currentId }
        }
        return RemotePlayQueueSnapshot(
            songs: songs,
            currentIndex: currentIndex,
            positionMs: payload.position ?? 0,
            changed: QueueSyncReconciler.parseISO8601Date(payload.changed),
            changedBy: payload.changedBy,
            username: payload.username
        )
    }

    public func savePlayQueue(songIDs: [String], currentID: String? = nil, positionMs: Int64? = nil) async throws {
        var params = songIDs.map { URLQueryItem(name: "id", value: $0) }
        if let currentID {
            params.append(URLQueryItem(name: "current", value: currentID))
        }
        if let positionMs {
            params.append(URLQueryItem(name: "position", value: String(max(0, positionMs))))
        }
        _ = try await request("savePlayQueue", params)
    }

    // MARK: Similares, Rádios & Informações Editoriais

    public func similarSongs2(id: String, count: Int = 25) async throws -> [Song] {
        try await request("getSimilarSongs2", [
            URLQueryItem(name: "id", value: id),
            URLQueryItem(name: "count", value: String(max(1, count))),
        ]).similarSongs2?.song ?? []
    }

    public func topSongs(artist: String, count: Int = 20) async throws -> [Song] {
        try await request("getTopSongs", [
            URLQueryItem(name: "artist", value: artist),
            URLQueryItem(name: "count", value: String(max(1, count))),
        ]).topSongs?.song ?? []
    }

    public func randomSongs(count: Int = 25, genre: String? = nil) async throws -> [Song] {
        var params = [URLQueryItem(name: "size", value: String(max(1, count)))]
        if let genre, !genre.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            params.append(URLQueryItem(name: "genre", value: genre))
        }
        return try await request("getRandomSongs", params).randomSongs?.song ?? []
    }

    public func songsByGenre(_ genre: String, count: Int = 50, offset: Int = 0) async throws -> [Song] {
        try await request("getSongsByGenre", [
            URLQueryItem(name: "genre", value: genre),
            URLQueryItem(name: "count", value: String(max(1, count))),
            URLQueryItem(name: "offset", value: String(max(0, offset))),
        ]).songsByGenre?.song ?? []
    }

    public func internetRadioStations() async throws -> [InternetRadioStation] {
        try await request("getInternetRadioStations").internetRadioStations?.internetRadioStation ?? []
    }

    public func artistInfo2(_ id: String, count: Int = 12) async throws -> ArtistInfo {
        let payload = try await request("getArtistInfo2", [
            URLQueryItem(name: "id", value: id),
            URLQueryItem(name: "count", value: String(max(1, count))),
        ]).artistInfo2
        return ArtistInfo(
            biography: payload?.biography,
            musicBrainzId: payload?.musicBrainzId,
            lastFmUrl: payload?.lastFmUrl,
            smallImageUrl: payload?.smallImageUrl,
            mediumImageUrl: payload?.mediumImageUrl,
            largeImageUrl: payload?.largeImageUrl,
            similarArtists: payload?.similarArtist ?? []
        )
    }

    public func albumInfo2(_ id: String) async throws -> AlbumInfo {
        let payload = try await request("getAlbumInfo2", [
            URLQueryItem(name: "id", value: id),
        ]).albumInfo2
        return AlbumInfo(
            notes: payload?.notes,
            musicBrainzId: payload?.musicBrainzId,
            lastFmUrl: payload?.lastFmUrl,
            smallImageUrl: payload?.smallImageUrl,
            mediumImageUrl: payload?.mediumImageUrl,
            largeImageUrl: payload?.largeImageUrl
        )
    }

    // MARK: Curtidas & Avaliações

    public func star(songIDs: [String] = [], albumIDs: [String] = [], artistIDs: [String] = []) async throws {
        let params = starParameters(songIDs: songIDs, albumIDs: albumIDs, artistIDs: artistIDs)
        guard !params.isEmpty else { return }
        _ = try await request("star", params)
    }

    public func unstar(songIDs: [String] = [], albumIDs: [String] = [], artistIDs: [String] = []) async throws {
        let params = starParameters(songIDs: songIDs, albumIDs: albumIDs, artistIDs: artistIDs)
        guard !params.isEmpty else { return }
        _ = try await request("unstar", params)
    }

    public func setRating(id: String, rating: Int) async throws {
        let clamped = max(0, min(5, rating))
        _ = try await request("setRating", [
            URLQueryItem(name: "id", value: id),
            URLQueryItem(name: "rating", value: String(clamped)),
        ])
    }

    public func starred() async throws -> StarredItems {
        let payload = try await request("getStarred2").starred2
        return StarredItems(
            artists: payload?.artist ?? [],
            albums: payload?.album ?? [],
            songs: payload?.song ?? []
        )
    }

    private func starParameters(songIDs: [String], albumIDs: [String], artistIDs: [String]) -> [URLQueryItem] {
        songIDs.map { URLQueryItem(name: "id", value: $0) }
            + albumIDs.map { URLQueryItem(name: "albumId", value: $0) }
            + artistIDs.map { URLQueryItem(name: "artistId", value: $0) }
    }

    // MARK: Scrobble & Letras

    public func scrobble(_ id: String, submission: Bool) async {
        _ = try? await request("scrobble", [
            .init(name: "id", value: id),
            .init(name: "submission", value: submission ? "true" : "false"),
            .init(name: "time", value: String(Int(Date().timeIntervalSince1970 * 1000))),
        ])
    }

    public func allLyrics(_ id: String) async throws -> [Lyrics] {
        let list = try await request("getLyricsBySongId", [.init(name: "id", value: id)]).lyricsList?.structuredLyrics ?? []
        return list.map { $0.source == nil ? $0.withSource(.subsonic) : $0 }
    }

    public func lyrics(_ id: String) async throws -> Lyrics? {
        let options = try await allLyrics(id)
        return options.first { $0.synced && $0.line.contains { $0.start != nil } } ?? options.first
    }

    public func legacyLyrics(artist: String?, title: String?) async throws -> String? {
        var params: [URLQueryItem] = []
        if let artist, !artist.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            params.append(URLQueryItem(name: "artist", value: artist))
        }
        if let title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            params.append(URLQueryItem(name: "title", value: title))
        }
        guard !params.isEmpty else { return nil }
        let raw = try await request("getLyrics", params).lyrics?.value
        let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines)
        return (trimmed?.isEmpty == false) ? trimmed : nil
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
