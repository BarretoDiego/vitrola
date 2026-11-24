import Foundation
import Testing
@testable import DiscotecaCore

private func song(_ id: String, path: String? = nil, genre: String? = nil, mediaType: String? = nil,
                  albumId: String? = nil, artistId: String? = nil) -> Song {
    var value = Song(id: id, title: id, artist: nil, album: nil, albumId: albumId, coverArt: nil, duration: nil,
                     suffix: nil, size: nil, bitRate: nil, genre: genre, year: nil, track: nil, discNumber: nil)
    value.path = path
    value.mediaType = mediaType
    value.artistId = artistId
    return value
}

@Test func podcastFolderIsDetectedAtTheFirstOrSecondPathComponent() {
    let filter = MusicFilter()
    #expect(filter.isPodcast(song("1", path: "Podcasts/NerdCast/NerdCast/1056.mp3")))
    #expect(filter.isPodcast(song("2", path: "podcasts/Desce a Letra Show/678.m4a")))
    #expect(filter.isPodcast(song("3", path: "Biblioteca/Podcasts/NerdTech/10.mp3")))
    #expect(!filter.isPodcast(song("4", path: "Daft Punk/Random Access Memories/02-16 - GLBTM.flac")))
    // "Podcasts" só conta no começo do caminho: um álbum com esse nome dentro da discografia é música.
    #expect(!filter.isPodcast(song("5", path: "Artista/Disco/Podcasts/faixa.flac")))
    #expect(!filter.isPodcast(song("6", path: "Artista/Podcasts Anônimos/faixa.flac")))
}

@Test func genreAndMediaTypeMarkPodcastsEvenOutsideThePodcastFolder() {
    let filter = MusicFilter()
    #expect(filter.isPodcast(song("1", path: "NerdCast/NerdCast/1056.mp3", genre: "Podcast")))
    #expect(filter.isPodcast(song("2", genre: " PODCASTS ")))
    #expect(filter.isPodcast(song("3", mediaType: "podcastepisode")))
    #expect(!filter.isPodcast(song("4", genre: "Hip Hop Rap")))
    #expect(!filter.isPodcast(song("5", genre: nil)))
    #expect(filter.isPodcast(song("podcast/nerdcast/1056")))
}

@Test func albumsAndArtistsAreFilteredByGenreAndByWhatWasLearned() {
    var filter = MusicFilter()
    let show = Album(id: "al-show", name: "NerdCast", artist: "NerdCast", artistId: "ar-show", genre: "Podcast")
    let hidden = Album(id: "al-other", name: "Sem gênero", artist: "NerdCast", artistId: "ar-show")
    let album = Album(id: "al-music", name: "Me Against the World", artist: "2Pac", artistId: "ar-music", genre: "Rap")
    #expect(filter.isPodcast(show))
    #expect(!filter.isPodcast(hidden))
    #expect(filter.music([show, hidden, album]).map(\.id) == ["al-other", "al-music"])

    filter.index(podcastAlbums: [show])
    #expect(filter.isPodcast(hidden), "o álbum sem gênero do mesmo programa também é podcast")
    #expect(filter.isPodcast(Artist(id: "ar-show", name: "NerdCast")))
    #expect(!filter.isPodcast(Artist(id: "ar-music", name: "2Pac")))
    #expect(filter.music([show, hidden, album]).map(\.id) == ["al-music"])

    var learner = MusicFilter()
    let episode = song("e1", path: "Podcasts/Caneca/1.mp3", albumId: "al-c", artistId: "ar-c")
    let track = song("m1", path: "2Pac/x/1.flac", albumId: "al-m", artistId: "ar-m")
    learner.learn(from: [episode, track])
    #expect(learner.podcastAlbumIDs == ["al-c"] && learner.podcastArtistIDs == ["ar-c"])
    #expect(learner.isPodcast(song("e2", albumId: "al-c")))
    #expect(learner.music([episode, track]).map(\.id) == ["m1"])
}
