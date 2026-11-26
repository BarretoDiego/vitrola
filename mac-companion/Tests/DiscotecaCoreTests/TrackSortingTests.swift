import Foundation
import Testing
@testable import DiscotecaCore

@Suite struct TrackSortingTests {
    @Test func localizedStandardCompareHandlesPortugueseAccentsAndNumbers() {
        let songs = [
            Song(id: "3", title: "Faixa 10"),
            Song(id: "1", title: "Água de Beber"),
            Song(id: "2", title: "Faixa 2"),
            Song(id: "4", title: "Aquarela"),
        ]
        let sorted = SongSorter.sort(songs, by: .title, direction: .ascending)
        #expect(sorted.map(\.id) == ["1", "4", "2", "3"])
    }

    @Test func nilFieldsAlwaysSortAtTheEndRegardlessOfDirection() {
        let songs = [
            Song(id: "nil", title: "Sem metadado", artist: nil, duration: nil, year: nil, playCount: nil, created: nil),
            Song(id: "a", title: "A", artist: "Caetano", duration: 120, year: 1972, playCount: 10, created: "2024-01-01T00:00:00Z"),
            Song(id: "b", title: "B", artist: "Baden", duration: 300, year: 1966, playCount: 25, created: "2025-06-01T00:00:00Z"),
        ]

        #expect(SongSorter.sort(songs, by: .artist, direction: .ascending).map(\.id) == ["b", "a", "nil"])
        #expect(SongSorter.sort(songs, by: .artist, direction: .descending).map(\.id) == ["a", "b", "nil"])

        #expect(SongSorter.sort(songs, by: .duration, direction: .ascending).map(\.id) == ["a", "b", "nil"])
        #expect(SongSorter.sort(songs, by: .duration, direction: .descending).map(\.id) == ["b", "a", "nil"])

        #expect(SongSorter.sort(songs, by: .year, direction: .ascending).map(\.id) == ["b", "a", "nil"])
        #expect(SongSorter.sort(songs, by: .year, direction: .descending).map(\.id) == ["a", "b", "nil"])

        #expect(SongSorter.sort(songs, by: .playCount, direction: .ascending).map(\.id) == ["a", "b", "nil"])
        #expect(SongSorter.sort(songs, by: .playCount, direction: .descending).map(\.id) == ["b", "a", "nil"])

        #expect(SongSorter.sort(songs, by: .added, direction: .ascending).map(\.id) == ["a", "b", "nil"])
        #expect(SongSorter.sort(songs, by: .added, direction: .descending).map(\.id) == ["b", "a", "nil"])
    }

    @Test func starredAndRatingUseReactiveClosuresAndKeepUnratedLast() {
        let songs = [
            Song(id: "1", title: "Alpha"),
            Song(id: "2", title: "Beta"),
            Song(id: "3", title: "Gamma"),
        ]
        let starredSet: Set<String> = ["2"]
        let ratings: [String: Int] = ["1": 3, "3": 5]

        let byStarredDesc = SongSorter.sort(songs, by: .starred, direction: .descending, isStarred: { starredSet.contains($0.id) })
        #expect(byStarredDesc.map(\.id) == ["2", "1", "3"])

        let byRatingDesc = SongSorter.sort(songs, by: .rating, direction: .descending, rating: { ratings[$0.id] ?? 0 })
        #expect(byRatingDesc.map(\.id) == ["3", "1", "2"])

        let byRatingAsc = SongSorter.sort(songs, by: .rating, direction: .ascending, rating: { ratings[$0.id] ?? 0 })
        #expect(byRatingAsc.map(\.id) == ["1", "3", "2"])
    }

    @Test func deterministicTieBreakByAlbumDiscTrackTitleAndID() {
        let songs = [
            Song(id: "s3", title: "Track C", artist: "Miles", album: "Kind of Blue", track: 2, discNumber: 1),
            Song(id: "s1", title: "Track A", artist: "Miles", album: "Kind of Blue", track: 1, discNumber: 1),
            Song(id: "s4", title: "Track D", artist: "Miles", album: "Kind of Blue", track: 1, discNumber: 2),
            Song(id: "s0", title: "Intro", artist: "Miles", album: "Bitches Brew", track: 1, discNumber: 1),
        ]

        let byArtist = SongSorter.sort(songs, by: .artist, direction: .ascending)
        #expect(byArtist.map(\.id) == ["s0", "s1", "s3", "s4"])

        let byAlbum = SongSorter.sort(songs, by: .album, direction: .ascending)
        #expect(byAlbum.map(\.id) == ["s0", "s1", "s3", "s4"])
    }

    @Test func songSortToggleAndCodableRoundTrip() throws {
        var sort = SongSort.default
        sort.select(.duration)
        #expect(sort == SongSort(field: .duration, direction: .descending))
        sort.select(.duration)
        #expect(sort == SongSort(field: .duration, direction: .ascending))
        sort.select(.title)
        #expect(sort == SongSort(field: .title, direction: .ascending))

        let encoded = try JSONEncoder().encode(sort)
        let decoded = try JSONDecoder().decode(SongSort.self, from: encoded)
        #expect(decoded == sort)
    }
}
