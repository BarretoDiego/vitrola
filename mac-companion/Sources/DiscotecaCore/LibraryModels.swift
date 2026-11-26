import Foundation

public enum AlbumListType: String, Sendable {
    case recent, newest, frequent, random, alphabeticalByName, alphabeticalByArtist, starred, highest
}

public struct NamedTag: Codable, Hashable, Sendable {
    public let name: String

    public init(name: String) {
        self.name = name
    }
}

public struct ReplayGain: Codable, Hashable, Sendable {
    public let trackGain: Double?
    public let albumGain: Double?
    public let trackPeak: Double?
    public let albumPeak: Double?
    public let baseGain: Double?
    public let fallbackGain: Double?

    public init(
        trackGain: Double? = nil,
        albumGain: Double? = nil,
        trackPeak: Double? = nil,
        albumPeak: Double? = nil,
        baseGain: Double? = nil,
        fallbackGain: Double? = nil
    ) {
        self.trackGain = trackGain
        self.albumGain = albumGain
        self.trackPeak = trackPeak
        self.albumPeak = albumPeak
        self.baseGain = baseGain
        self.fallbackGain = fallbackGain
    }
}

public struct Contributor: Codable, Hashable, Sendable {
    public struct ArtistRef: Codable, Hashable, Sendable {
        public let id: String?
        public let name: String

        public init(id: String? = nil, name: String) {
            self.id = id
            self.name = name
        }
    }

    public let role: String
    public let subRole: String?
    public let artist: ArtistRef

    public init(role: String, subRole: String? = nil, artist: ArtistRef) {
        self.role = role
        self.subRole = subRole
        self.artist = artist
    }
}

public struct StarredItems: Codable, Hashable, Sendable {
    public let artists: [Artist]
    public let albums: [Album]
    public let songs: [Song]

    public init(artists: [Artist] = [], albums: [Album] = [], songs: [Song] = []) {
        self.artists = artists
        self.albums = albums
        self.songs = songs
    }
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
    public var starred: String?
    public var userRating: Int?

    public var recordLabelTags: [NamedTag] {
        recordLabels.map(NamedTag.init)
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, title, artist, artistId, coverArt, songCount, duration, year, genre, recordLabels, starred, userRating
    }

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
        recordLabels = (try values.decodeIfPresent([NamedTag].self, forKey: .recordLabels) ?? []).map(\.name)
        starred = try values.decodeIfPresent(String.self, forKey: .starred)
        userRating = try values.decodeIfPresent(Int.self, forKey: .userRating)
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
        try values.encode(recordLabels.map(NamedTag.init), forKey: .recordLabels)
        try values.encodeIfPresent(starred, forKey: .starred)
        try values.encodeIfPresent(userRating, forKey: .userRating)
    }

    public init(
        id: String,
        name: String,
        artist: String? = nil,
        artistId: String? = nil,
        coverArt: String? = nil,
        songCount: Int? = nil,
        duration: Double? = nil,
        year: Int? = nil,
        genre: String? = nil,
        recordLabels: [String] = [],
        starred: String? = nil,
        userRating: Int? = nil
    ) {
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
        self.starred = starred
        self.userRating = userRating
    }
}

public struct Artist: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let albumCount: Int?
    public let coverArt: String?
    public var starred: String?
    public var userRating: Int?

    public init(
        id: String,
        name: String,
        albumCount: Int? = nil,
        coverArt: String? = nil,
        starred: String? = nil,
        userRating: Int? = nil
    ) {
        self.id = id
        self.name = name
        self.albumCount = albumCount
        self.coverArt = coverArt
        self.starred = starred
        self.userRating = userRating
    }
}

public struct Playlist: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let songCount: Int?
    public let duration: Double?
    public let coverArt: String?
    public let owner: String?
    public let comment: String?
    public let isPublic: Bool?
    public let readonly: Bool?

    public var isSmartOrReadOnly: Bool {
        readonly == true
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, songCount, duration, coverArt, owner, comment, readonly
        case isPublic = "public"
    }

    public init(
        id: String,
        name: String,
        songCount: Int? = nil,
        duration: Double? = nil,
        coverArt: String? = nil,
        owner: String? = nil,
        comment: String? = nil,
        isPublic: Bool? = nil,
        readonly: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.songCount = songCount
        self.duration = duration
        self.coverArt = coverArt
        self.owner = owner
        self.comment = comment
        self.isPublic = isPublic
        self.readonly = readonly
    }
}

public struct InternetRadioStation: Codable, Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let streamUrl: String
    public let homePageUrl: String?

    public init(id: String, name: String, streamUrl: String, homePageUrl: String? = nil) {
        self.id = id
        self.name = name
        self.streamUrl = streamUrl
        self.homePageUrl = homePageUrl
    }
}

public struct ArtistInfo: Codable, Hashable, Sendable {
    public let biography: String?
    public let musicBrainzId: String?
    public let lastFmUrl: String?
    public let smallImageUrl: String?
    public let mediumImageUrl: String?
    public let largeImageUrl: String?
    public let similarArtists: [Artist]

    public init(
        biography: String? = nil,
        musicBrainzId: String? = nil,
        lastFmUrl: String? = nil,
        smallImageUrl: String? = nil,
        mediumImageUrl: String? = nil,
        largeImageUrl: String? = nil,
        similarArtists: [Artist] = []
    ) {
        self.biography = biography
        self.musicBrainzId = musicBrainzId
        self.lastFmUrl = lastFmUrl
        self.smallImageUrl = smallImageUrl
        self.mediumImageUrl = mediumImageUrl
        self.largeImageUrl = largeImageUrl
        self.similarArtists = similarArtists
    }
}

public struct AlbumInfo: Codable, Hashable, Sendable {
    public let notes: String?
    public let musicBrainzId: String?
    public let lastFmUrl: String?
    public let smallImageUrl: String?
    public let mediumImageUrl: String?
    public let largeImageUrl: String?

    public init(
        notes: String? = nil,
        musicBrainzId: String? = nil,
        lastFmUrl: String? = nil,
        smallImageUrl: String? = nil,
        mediumImageUrl: String? = nil,
        largeImageUrl: String? = nil
    ) {
        self.notes = notes
        self.musicBrainzId = musicBrainzId
        self.lastFmUrl = lastFmUrl
        self.smallImageUrl = smallImageUrl
        self.mediumImageUrl = mediumImageUrl
        self.largeImageUrl = largeImageUrl
    }
}

public struct SearchResults: Sendable {
    public var artists: [Artist]
    public var albums: [Album]
    public var songs: [Song]

    public var isEmpty: Bool { artists.isEmpty && albums.isEmpty && songs.isEmpty }

    public init(artists: [Artist] = [], albums: [Album] = [], songs: [Song] = []) {
        self.artists = artists
        self.albums = albums
        self.songs = songs
    }
}

public struct ArtistDetail: Sendable {
    public let artist: Artist
    public let albums: [Album]

    public init(artist: Artist, albums: [Album]) {
        self.artist = artist
        self.albums = albums
    }
}

public struct AlbumDetail: Sendable {
    public let album: Album
    public let songs: [Song]

    public init(album: Album, songs: [Song]) {
        self.album = album
        self.songs = songs
    }
}
