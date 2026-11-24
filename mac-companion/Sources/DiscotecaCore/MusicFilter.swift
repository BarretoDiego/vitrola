import Foundation

/// Separa música de podcast. O Navidrome da suite indexa os podcasts na mesma pasta da biblioteca, então o
/// cliente de música precisa deixá-los de fora: eles só aparecem na seção Podcasts.
///
/// Regras (qualquer uma basta):
/// - o caminho do arquivo está na pasta `Podcasts` (primeiro componente, ou segundo quando o servidor
///   antepõe o nome da biblioteca);
/// - o gênero contém "podcast";
/// - o `mediaType` indica episódio de podcast;
/// - o álbum ou artista já foi visto contendo episódios (`learn`) ou foi indexado pelo gênero (`index`).
public struct MusicFilter: Sendable {
    public private(set) var podcastAlbumIDs: Set<String> = []
    public private(set) var podcastArtistIDs: Set<String> = []

    public init() {}

    public static func isPodcastGenre(_ genre: String?) -> Bool {
        genre?.range(of: "podcast", options: [.caseInsensitive, .diacriticInsensitive]) != nil
    }

    public static func isPodcastPath(_ path: String?) -> Bool {
        guard let path else { return false }
        let parts = path.split(whereSeparator: { $0 == "/" || $0 == "\\" }).prefix(2)
        return parts.contains { $0.compare("Podcasts", options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame }
    }

    public func isPodcast(_ song: Song) -> Bool {
        if song.id.hasPrefix("podcast/") { return true }
        if Self.isPodcastPath(song.path) || Self.isPodcastGenre(song.genre) { return true }
        if song.mediaType?.range(of: "podcast", options: .caseInsensitive) != nil { return true }
        if let id = song.albumId, podcastAlbumIDs.contains(id) { return true }
        if let id = song.artistId, podcastArtistIDs.contains(id) { return true }
        return false
    }

    public func isPodcast(_ album: Album) -> Bool {
        Self.isPodcastGenre(album.genre) || podcastAlbumIDs.contains(album.id)
            || album.artistId.map(podcastArtistIDs.contains) == true
    }

    public func isPodcast(_ artist: Artist) -> Bool {
        podcastArtistIDs.contains(artist.id)
    }

    public func music(_ songs: [Song]) -> [Song] { songs.filter { !isPodcast($0) } }
    public func music(_ albums: [Album]) -> [Album] { albums.filter { !isPodcast($0) } }
    public func music(_ artists: [Artist]) -> [Artist] { artists.filter { !isPodcast($0) } }

    /// Memoriza o álbum e o artista de cada episódio visto, para filtrar também as listas que não trazem gênero.
    public mutating func learn(from songs: [Song]) {
        for song in songs where isPodcast(song) {
            if let id = song.albumId { podcastAlbumIDs.insert(id) }
            if let id = song.artistId { podcastArtistIDs.insert(id) }
        }
    }

    /// Registra álbuns que o servidor já classificou como podcast (lista por gênero).
    public mutating func index(podcastAlbums albums: [Album]) {
        for album in albums {
            podcastAlbumIDs.insert(album.id)
            if let id = album.artistId { podcastArtistIDs.insert(id) }
        }
    }
}
