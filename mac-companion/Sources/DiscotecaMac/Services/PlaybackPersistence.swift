import CryptoKit
import DiscotecaCore
import Foundation

struct PinnedItem: Codable, Identifiable, Hashable, Sendable {
    enum Kind: String, Codable, Hashable, Sendable {
        case album
        case artist
        case playlist
    }

    let kind: Kind
    let itemId: String
    let title: String
    let subtitle: String?
    let coverArt: String?
    let pinnedAt: Date

    var id: String { "\(kind.rawValue)/\(itemId)" }

    init(
        kind: Kind,
        itemId: String,
        title: String,
        subtitle: String? = nil,
        coverArt: String? = nil,
        pinnedAt: Date = Date()
    ) {
        self.kind = kind
        self.itemId = itemId
        self.title = title
        self.subtitle = subtitle
        self.coverArt = coverArt
        self.pinnedAt = pinnedAt
    }
}

enum TrackTableColumn: String, Codable, CaseIterable, Identifiable, Hashable, Sendable {
    case artist
    case album
    case year
    case playCount
    case added
    case rating
    case starred
    case duration

    var id: Self { self }

    var label: String {
        switch self {
        case .artist: "Artista"
        case .album: "Álbum"
        case .year: "Ano"
        case .playCount: "Reproduções"
        case .added: "Adicionado em"
        case .rating: "Avaliação"
        case .starred: "Curtida"
        case .duration: "Duração"
        }
    }

    static let defaultVisible: Set<TrackTableColumn> = [.artist, .album, .starred, .duration]
}

struct PersistedPlaybackState: Codable, Sendable {
    var queue: PlaybackQueueState
    var elapsed: Double
    var volume: Double
    var albumSort: String
    var songsSort: SongSort
    var downloadsSort: SongSort
    var playlistSort: SongSort
    var lyricOffsetsMs: [String: Int]
    var pins: [PinnedItem]
    var visibleColumns: [TrackTableColumn]
    var lastQueueUpdatedAt: Date?
    var dismissedRemoteQueueAt: Date?
    var replayGainMode: ReplayGainMode
    var replayGainPreampDb: Double
    var pureRandomShuffle: Bool
    var showStarRatings: Bool
    var treatOneStarAsDislike: Bool
    var playbackRate: Float
    var ollamaEndpoint: String
    var ollamaModel: String

    private enum CodingKeys: String, CodingKey {
        case queue, elapsed, volume, albumSort, songsSort, downloadsSort, playlistSort, lyricOffsetsMs
        case pins, visibleColumns, lastQueueUpdatedAt, dismissedRemoteQueueAt
        case replayGainMode, replayGainPreampDb, pureRandomShuffle
        case showStarRatings, treatOneStarAsDislike, playbackRate
        case ollamaEndpoint, ollamaModel
    }

    init(
        queue: PlaybackQueueState = PlaybackQueueState(),
        elapsed: Double = 0,
        volume: Double = 0.8,
        albumSort: String = "title",
        songsSort: SongSort = .default,
        downloadsSort: SongSort = .default,
        playlistSort: SongSort = .default,
        lyricOffsetsMs: [String: Int] = [:],
        pins: [PinnedItem] = [],
        visibleColumns: [TrackTableColumn] = Array(TrackTableColumn.defaultVisible),
        lastQueueUpdatedAt: Date? = nil,
        dismissedRemoteQueueAt: Date? = nil,
        replayGainMode: ReplayGainMode = .auto,
        replayGainPreampDb: Double = 0.0,
        pureRandomShuffle: Bool = false,
        showStarRatings: Bool = false,
        treatOneStarAsDislike: Bool = true,
        playbackRate: Float = 1.0,
        ollamaEndpoint: String = "",
        ollamaModel: String = "llama3.2"
    ) {
        self.queue = queue
        self.elapsed = elapsed
        self.volume = volume
        self.albumSort = albumSort
        self.songsSort = songsSort
        self.downloadsSort = downloadsSort
        self.playlistSort = playlistSort
        self.lyricOffsetsMs = lyricOffsetsMs
        self.pins = pins
        self.visibleColumns = visibleColumns
        self.lastQueueUpdatedAt = lastQueueUpdatedAt
        self.dismissedRemoteQueueAt = dismissedRemoteQueueAt
        self.replayGainMode = replayGainMode
        self.replayGainPreampDb = replayGainPreampDb
        self.pureRandomShuffle = pureRandomShuffle
        self.showStarRatings = showStarRatings
        self.treatOneStarAsDislike = treatOneStarAsDislike
        self.playbackRate = playbackRate
        self.ollamaEndpoint = ollamaEndpoint
        self.ollamaModel = ollamaModel
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        queue = try c.decodeIfPresent(PlaybackQueueState.self, forKey: .queue) ?? PlaybackQueueState()
        elapsed = try c.decodeIfPresent(Double.self, forKey: .elapsed) ?? 0
        volume = try c.decodeIfPresent(Double.self, forKey: .volume) ?? 0.8
        albumSort = try c.decodeIfPresent(String.self, forKey: .albumSort) ?? "title"
        songsSort = try c.decodeIfPresent(SongSort.self, forKey: .songsSort) ?? .default
        downloadsSort = try c.decodeIfPresent(SongSort.self, forKey: .downloadsSort) ?? .default
        playlistSort = try c.decodeIfPresent(SongSort.self, forKey: .playlistSort) ?? .default
        lyricOffsetsMs = try c.decodeIfPresent([String: Int].self, forKey: .lyricOffsetsMs) ?? [:]
        pins = try c.decodeIfPresent([PinnedItem].self, forKey: .pins) ?? []
        visibleColumns = try c.decodeIfPresent([TrackTableColumn].self, forKey: .visibleColumns)
            ?? Array(TrackTableColumn.defaultVisible)
        lastQueueUpdatedAt = try c.decodeIfPresent(Date.self, forKey: .lastQueueUpdatedAt)
        dismissedRemoteQueueAt = try c.decodeIfPresent(Date.self, forKey: .dismissedRemoteQueueAt)
        replayGainMode = try c.decodeIfPresent(ReplayGainMode.self, forKey: .replayGainMode) ?? .auto
        replayGainPreampDb = try c.decodeIfPresent(Double.self, forKey: .replayGainPreampDb) ?? 0.0
        pureRandomShuffle = try c.decodeIfPresent(Bool.self, forKey: .pureRandomShuffle) ?? false
        showStarRatings = try c.decodeIfPresent(Bool.self, forKey: .showStarRatings) ?? false
        treatOneStarAsDislike = try c.decodeIfPresent(Bool.self, forKey: .treatOneStarAsDislike) ?? true
        playbackRate = try c.decodeIfPresent(Float.self, forKey: .playbackRate) ?? 1.0
        ollamaEndpoint = try c.decodeIfPresent(String.self, forKey: .ollamaEndpoint) ?? ""
        ollamaModel = try c.decodeIfPresent(String.self, forKey: .ollamaModel) ?? "llama3.2"
    }
}

/// Persiste estado de reprodução, fila (cap 500), ordenações, pins, colunas, preferências e offsets de letra
/// por `connection.identity` em `~/Library/Application Support/Discoteca/state-<hash>.json`.
actor PlaybackPersistence {
    private let root: URL

    init(root: URL? = nil) {
        self.root = root ?? URL.applicationSupportDirectory.appending(path: "Discoteca", directoryHint: .isDirectory)
    }

    func load(identity: String) -> PersistedPlaybackState? {
        let url = Self.fileURL(root: root, identity: identity)
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(PersistedPlaybackState.self, from: data)
    }

    func save(_ state: PersistedPlaybackState, identity: String) {
        Self.writeSync(state, identity: identity, root: root)
    }

    func remove(identity: String) {
        let url = Self.fileURL(root: root, identity: identity)
        try? FileManager.default.removeItem(at: url)
    }

    nonisolated static func defaultRoot() -> URL {
        URL.applicationSupportDirectory.appending(path: "Discoteca", directoryHint: .isDirectory)
    }

    nonisolated static func fileURL(root: URL = defaultRoot(), identity: String) -> URL {
        let hash = SHA256.hash(data: Data(identity.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appending(path: "state-\(hash).json")
    }

    /// Escrita atômica síncrona usada em `applicationWillTerminate` para garantir flush sem perda.
    nonisolated static func writeSync(
        _ state: PersistedPlaybackState,
        identity: String,
        root: URL = defaultRoot()
    ) {
        let url = fileURL(root: root, identity: identity)
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        guard let data = try? JSONEncoder().encode(state) else { return }
        try? data.write(to: url, options: .atomic)
    }
}
