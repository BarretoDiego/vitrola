import Foundation

public enum AlbumListType: String, Sendable {
    case recent, newest, frequent, random, alphabeticalByName, alphabeticalByArtist
}

public struct Album: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let artist: String?
    public let artistId: String?
    public let coverArt: String?
    public let songCount: Int?
    public let duration: Double?
    public let year: Int?
    public let genre: String?
    public let recordLabels: [String]

    private enum CodingKeys: String, CodingKey {
        case id, name, title, artist, artistId, coverArt, songCount, duration, year, genre, recordLabels
    }

    private struct Label: Codable { let name: String }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        name = try values.decodeIfPresent(String.self, forKey: .name)
            ?? values.decodeIfPresent(String.self, forKey: .title) ?? ""
        artist = try values.decodeIfPresent(String.self, forKey: .artist)
        artistId = try values.decodeIfPresent(String.self, forKey: .artistId)
        coverArt = try values.decodeIfPresent(String.self, forKey: .coverArt)
        songCount = try values.decodeIfPresent(Int.self, forKey: .songCount)
        duration = try values.decodeIfPresent(Double.self, forKey: .duration)
        year = try values.decodeIfPresent(Int.self, forKey: .year)
        genre = try values.decodeIfPresent(String.self, forKey: .genre)
        recordLabels = (try values.decodeIfPresent([Label].self, forKey: .recordLabels) ?? []).map(\.name)
    }

    public func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encode(id, forKey: .id)
        try values.encode(name, forKey: .name)
        try values.encodeIfPresent(artist, forKey: .artist)
        try values.encodeIfPresent(artistId, forKey: .artistId)
        try values.encodeIfPresent(coverArt, forKey: .coverArt)
        try values.encodeIfPresent(songCount, forKey: .songCount)
        try values.encodeIfPresent(duration, forKey: .duration)
        try values.encodeIfPresent(year, forKey: .year)
        try values.encodeIfPresent(genre, forKey: .genre)
        try values.encode(recordLabels.map(Label.init), forKey: .recordLabels)
    }

    public init(id: String, name: String, artist: String? = nil, artistId: String? = nil, coverArt: String? = nil,
                songCount: Int? = nil, duration: Double? = nil, year: Int? = nil, genre: String? = nil,
                recordLabels: [String] = []) {
        self.id = id
        self.name = name
        self.artist = artist
        self.artistId = artistId
        self.coverArt = coverArt
        self.songCount = songCount
        self.duration = duration
        self.year = year
        self.genre = genre
        self.recordLabels = recordLabels
    }
}

public struct Artist: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let albumCount: Int?
    public let coverArt: String?

    public init(id: String, name: String, albumCount: Int? = nil, coverArt: String? = nil) {
        self.id = id
        self.name = name
        self.albumCount = albumCount
        self.coverArt = coverArt
    }
}

public struct Playlist: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let songCount: Int?
    public let duration: Double?
    public let coverArt: String?
    public let owner: String?
}

public struct SearchResults: Sendable {
    public var artists: [Artist]
    public var albums: [Album]
    public var songs: [Song]

    public var isEmpty: Bool { artists.isEmpty && albums.isEmpty && songs.isEmpty }
}

public struct ArtistDetail: Sendable {
    public let artist: Artist
    public let albums: [Album]
}

public struct AlbumDetail: Sendable {
    public let album: Album
    public let songs: [Song]
}
