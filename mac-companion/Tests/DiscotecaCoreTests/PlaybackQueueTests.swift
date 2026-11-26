import Foundation
import Testing
@testable import DiscotecaCore

private struct SeededRNG: RandomNumberGenerator {
    private var state: UInt64

    init(seed: UInt64) {
        self.state = seed == 0 ? 0x9E37_79B9_7F4A_7C15 : seed
    }

    mutating func next() -> UInt64 {
        state ^= state >> 12
        state ^= state << 25
        state ^= state >> 27
        return state &* 2_685_821_657_736_338_717
    }
}

private func makeSong(_ id: String, title: String? = nil) -> Song {
    Song(id: id, title: title ?? "Track \(id)", artist: "Artist", album: "Album")
}

@Suite struct PlaybackQueueTests {
    @Test func playAtIndexBuildsQueueAndTracksCurrent() {
        var queue = PlaybackQueue()
        let songs = (1...5).map { makeSong("s\($0)") }
        let started = queue.play(at: 2, in: songs)
        #expect(started?.song.id == "s3")
        #expect(queue.currentIndex == 2)
        #expect(queue.entries.map(\.song.id) == ["s1", "s2", "s3", "s4", "s5"])
        #expect(queue.upNext.map(\.song.id) == ["s4", "s5"])
    }

    @Test func playAtIndexWhenShuffleAlreadyEnabledKeepsClickedFirst() {
        var queue = PlaybackQueue()
        var rng = SeededRNG(seed: 42)
        queue.setShuffle(true, using: &rng)
        let songs = (1...6).map { makeSong("s\($0)") }
        let started = queue.play(at: 3, in: songs, using: &rng)
        #expect(started?.song.id == "s4")
        #expect(queue.currentIndex == 0)
        #expect(queue.entries.first?.song.id == "s4")
        #expect(Set(queue.entries.map(\.song.id)) == Set(songs.map(\.id)))
        #expect(queue.originalOrder.map(\.song.id) == songs.map(\.id))
    }

    @Test func toggleShuffleOnAndOffPreservesCurrentAndRestoresOriginalOrder() {
        var queue = PlaybackQueue()
        var rng = SeededRNG(seed: 7)
        let songs = (1...8).map { makeSong("s\($0)") }
        queue.play(at: 3, in: songs, using: &rng)
        let currentBefore = queue.currentEntry!

        queue.setShuffle(true, using: &rng)
        #expect(queue.shuffle == true)
        #expect(queue.currentIndex == 0)
        #expect(queue.currentEntry?.id == currentBefore.id)
        #expect(queue.entries.count == songs.count)

        queue.setShuffle(false, using: &rng)
        #expect(queue.shuffle == false)
        #expect(queue.currentEntry?.id == currentBefore.id)
        #expect(queue.currentIndex == 3)
        #expect(queue.entries.map(\.song.id) == songs.map(\.id))
    }

    @Test func duplicateSongsHaveDistinctQueueEntryIDs() {
        var queue = PlaybackQueue()
        var rng = SeededRNG(seed: 19)
        let dup = makeSong("same")
        let other = makeSong("other")
        queue.play(at: 2, in: [dup, other, dup], using: &rng)

        let secondDupID = queue.currentEntry!.id
        #expect(queue.entries[0].id != queue.entries[2].id)

        queue.setShuffle(true, using: &rng)
        #expect(queue.currentEntry?.id == secondDupID)
        queue.setShuffle(false, using: &rng)
        #expect(queue.currentEntry?.id == secondDupID)
        #expect(queue.currentIndex == 2)
    }

    @Test func playNextInsertsImmediatelyAfterCurrentEvenWhenShuffled() {
        var queue = PlaybackQueue()
        var rng = SeededRNG(seed: 99)
        let songs = (1...5).map { makeSong("s\($0)") }
        queue.play(at: 1, in: songs, using: &rng)
        queue.setShuffle(true, using: &rng)
        let currentID = queue.currentEntry!.id

        let extra1 = makeSong("next1")
        let extra2 = makeSong("next2")
        queue.playNext([extra1, extra2])

        #expect(queue.currentEntry?.id == currentID)
        #expect(queue.entries[1].song.id == "next1")
        #expect(queue.entries[1].isManualInsertion == true)
        #expect(queue.entries[2].song.id == "next2")

        queue.setShuffle(false, using: &rng)
        let idx = queue.currentIndex!
        #expect(queue.entries[idx].id == currentID)
        #expect(queue.entries[idx + 1].song.id == "next1")
        #expect(queue.entries[idx + 2].song.id == "next2")
    }

    @Test func enqueueAppendsToBothActiveAndOriginalOrder() {
        var queue = PlaybackQueue()
        var rng = SeededRNG(seed: 11)
        let songs = [makeSong("a"), makeSong("b")]
        queue.play(at: 0, in: songs, using: &rng)
        queue.setShuffle(true, using: &rng)

        queue.enqueue([makeSong("c"), makeSong("d")])
        #expect(queue.entries.suffix(2).map(\.song.id) == ["c", "d"])
        #expect(queue.originalOrder.suffix(2).map(\.song.id) == ["c", "d"])
        #expect(queue.entries.last?.isManualInsertion == true)
    }

    @Test func moveUpcomingSyncsOriginalOrderWhenUnshuffledAndPreservesItWhenShuffled() {
        var queue = PlaybackQueue()
        var rng = SeededRNG(seed: 33)
        let songs = ["a", "b", "c", "d"].map { makeSong($0) }
        queue.play(at: 0, in: songs, using: &rng)

        queue.moveUpcoming(fromOffsets: IndexSet(integer: 2), toOffset: 0)
        #expect(queue.entries.map(\.song.id) == ["a", "d", "b", "c"])
        #expect(queue.originalOrder.map(\.song.id) == ["a", "d", "b", "c"])

        let originalBeforeShuffle = queue.originalOrder.map(\.id)
        queue.setShuffle(true, using: &rng)
        let movedTarget = queue.upNext.last!.id
        queue.moveUpcoming(fromOffsets: IndexSet(integer: queue.upNext.count - 1), toOffset: 0)
        #expect(queue.upNext.first?.id == movedTarget)
        #expect(queue.originalOrder.map(\.id) == originalBeforeShuffle)
    }

    @Test func removeUpcomingSyncsOriginalOrderEvenDuringShuffle() {
        var queue = PlaybackQueue()
        var rng = SeededRNG(seed: 55)
        let songs = ["a", "b", "c", "d", "e"].map { makeSong($0) }
        queue.play(at: 0, in: songs, using: &rng)
        queue.setShuffle(true, using: &rng)

        let victim = queue.upNext[1]
        queue.removeUpcoming(ids: [victim.id])
        #expect(!queue.entries.contains { $0.id == victim.id })
        #expect(!queue.originalOrder.contains { $0.id == victim.id })

        queue.setShuffle(false, using: &rng)
        #expect(!queue.entries.contains { $0.id == victim.id })
        #expect(queue.entries.count == 4)
    }

    @Test func clearUpcomingOnlyClearsItemsAfterCurrent() {
        var queue = PlaybackQueue()
        let songs = ["a", "b", "c", "d"].map { makeSong($0) }
        queue.play(at: 1, in: songs)

        queue.clearUpcoming()
        #expect(queue.entries.map(\.song.id) == ["a", "b"])
        #expect(queue.currentIndex == 1)
        #expect(queue.currentSong?.id == "b")
        #expect(queue.upNext.isEmpty)
        #expect(queue.originalOrder.map(\.song.id) == ["a", "b"])
    }

    @Test func manualNextSkipsEvenInRepeatOneAndRestartsSingleTrackQueue() {
        var queue = PlaybackQueue()
        queue.repeatMode = .one
        queue.play(at: 0, in: [makeSong("a"), makeSong("b")])

        let skipped = queue.next(manual: true)
        if case let .play(entry) = skipped {
            #expect(entry.song.id == "b")
        } else {
            Issue.record("Esperado avançar para faixa b no clique manual mesmo em repeat .one")
        }
        #expect(queue.currentIndex == 1)
        #expect(queue.next(manual: true) == .none)

        var single = PlaybackQueue()
        single.repeatMode = .one
        single.play(at: 0, in: [makeSong("solo")])
        #expect(single.hasNext == true)
        #expect(single.next(manual: true) == .restartCurrent)
    }

    @Test func trackEndedRespectsRepeatOffOneAndAll() {
        var queue = PlaybackQueue()
        queue.play(at: 0, in: [makeSong("a"), makeSong("b")])

        queue.repeatMode = .one
        #expect(queue.handleTrackEnded() == .restartCurrent)
        #expect(queue.currentIndex == 0)

        queue.repeatMode = .off
        if case let .play(entry) = queue.handleTrackEnded() {
            #expect(entry.song.id == "b")
        } else {
            Issue.record("Esperado avançar para b")
        }
        #expect(queue.handleTrackEnded() == .stop)

        queue.repeatMode = .all
        if case let .play(entry) = queue.handleTrackEnded() {
            #expect(entry.song.id == "a")
        } else {
            Issue.record("Esperado voltar para a em repeat .all")
        }
    }

    @Test func repeatAllWithShuffleNeverRepeatsLastTrackOnWrap() {
        let songs = ["a", "b", "c", "d"].map { makeSong($0) }
        for seed in UInt64(1)...UInt64(40) {
            var rng = SeededRNG(seed: seed)
            var queue = PlaybackQueue()
            queue.repeatMode = .all
            queue.play(songs, shuffled: true, using: &rng)
            for _ in 0..<(songs.count - 1) {
                _ = queue.next(manual: true, using: &rng)
            }
            let lastSongID = queue.currentSong!.id
            let transition = queue.handleTrackEnded(using: &rng)
            if case let .play(nextEntry) = transition {
                #expect(nextEntry.song.id != lastSongID)
                #expect(queue.currentIndex == 0)
            } else {
                Issue.record("Esperado wrap com nova faixa na seed \(seed)")
            }
        }
    }

    @Test func previousSeeksToZeroAfterThreeSecondsOtherwiseGoesBackOrWraps() {
        var queue = PlaybackQueue()
        queue.play(at: 1, in: [makeSong("a"), makeSong("b"), makeSong("c")])

        #expect(queue.previous(elapsed: 3.1) == .restartCurrent)
        #expect(queue.currentIndex == 1)

        if case let .play(entry) = queue.previous(elapsed: 3.0) {
            #expect(entry.song.id == "a")
        } else {
            Issue.record("Esperado voltar para faixa anterior com elapsed <= 3.0")
        }
        #expect(queue.currentIndex == 0)

        #expect(queue.previous(elapsed: 0.5) == .restartCurrent)

        queue.repeatMode = .all
        if case let .play(entry) = queue.previous(elapsed: 1.0) {
            #expect(entry.song.id == "c")
        } else {
            Issue.record("Esperado wrap para última faixa em repeat .all")
        }
    }

    @Test func historyIsCappedAt100Entries() {
        var queue = PlaybackQueue()
        let songs = (1...125).map { makeSong("s\($0)") }
        queue.play(at: 0, in: songs)
        for _ in 0..<120 {
            _ = queue.next(manual: true)
        }
        #expect(queue.history.count == PlaybackQueue.maxHistoryCount)
        #expect(queue.history.first?.song.id == "s120")
    }

    @Test func persistedStateCapsEntriesAndRoundTripsCodable() throws {
        var queue = PlaybackQueue()
        let songs = (0..<600).map { makeSong("s\($0)") }
        queue.play(at: 250, in: songs)
        queue.repeatMode = .all

        let snapshot = queue.persistedState(maxEntries: 500)
        #expect(snapshot.entries.count == 500)
        #expect(snapshot.currentIndex != nil)
        let activeID = snapshot.entries[snapshot.currentIndex!].song.id
        #expect(activeID == "s250")

        let data = try JSONEncoder().encode(snapshot)
        let decoded = try JSONDecoder().decode(PlaybackQueueState.self, from: data)
        var restored = PlaybackQueue()
        restored.restore(decoded)
        #expect(restored.currentSong?.id == "s250")
        #expect(restored.repeatMode == .all)
    }
}
