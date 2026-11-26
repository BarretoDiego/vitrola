import Foundation

/// Gerador determinístico SplitMix64 para embaralhamento reproduzível em testes.
public struct SeededGenerator: RandomNumberGenerator, Sendable {
    private var state: UInt64

    public init(seed: UInt64) {
        self.state = seed
    }

    public mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}

public enum ShuffleContext: String, Codable, Hashable, Sendable {
    /// Descoberta, biblioteca inteira ou rádio: exclui faixas marcadas como "Sugerir menos" (`userRating == 1`).
    case discovery
    /// Álbum ou playlist explícita: empurra faixas `userRating == 1` para o fim em vez de descartá-las.
    case collection
}

public struct SmartShuffleConfig: Codable, Hashable, Sendable {
    public var pureRandom: Bool
    public var antiArtistWindow: Int
    public var favoriteWeight: Double
    public var treatOneStarAsDislike: Bool
    public var context: ShuffleContext

    public init(
        pureRandom: Bool = false,
        antiArtistWindow: Int = 2,
        favoriteWeight: Double = 1.6,
        treatOneStarAsDislike: Bool = true,
        context: ShuffleContext = .collection
    ) {
        self.pureRandom = pureRandom
        self.antiArtistWindow = max(0, antiArtistWindow)
        self.favoriteWeight = max(1.0, favoriteWeight)
        self.treatOneStarAsDislike = treatOneStarAsDislike
        self.context = context
    }
}

/// Embaralhamento inteligente:
/// - Evita artistas consecutivos com janela configurável (`k = 2` por padrão), relaxando quando inevitável.
/// - Em `.discovery`, exclui `userRating == 1` (se restarem outras faixas); em `.collection`, empurra para o fim.
/// - Dá peso `1.6x` para faixas curtidas (`isStarred`) ou avaliadas com `userRating >= 4`.
/// - Suporta `pureRandom` (Fisher-Yates puro) e seed determinístico para testes.
public enum SmartShuffleEngine {
    public static func shuffle(
        _ entries: [QueueEntry],
        leadingArtistKey: String? = nil,
        config: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 }
    ) -> [QueueEntry] {
        var rng = SystemRandomNumberGenerator()
        return shuffle(
            entries,
            leadingArtistKey: leadingArtistKey,
            config: config,
            isStarred: isStarred,
            rating: rating,
            using: &rng
        )
    }

    public static func shuffle(
        _ entries: [QueueEntry],
        leadingArtistKey: String? = nil,
        config: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 },
        seed: UInt64
    ) -> [QueueEntry] {
        var rng = SeededGenerator(seed: seed)
        return shuffle(
            entries,
            leadingArtistKey: leadingArtistKey,
            config: config,
            isStarred: isStarred,
            rating: rating,
            using: &rng
        )
    }

    public static func shuffle<G: RandomNumberGenerator>(
        _ entries: [QueueEntry],
        leadingArtistKey: String? = nil,
        config: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 },
        using rng: inout G
    ) -> [QueueEntry] {
        guard entries.count > 1 else {
            if config.pureRandom || !config.treatOneStarAsDislike { return entries }
            if config.context == .discovery, let only = entries.first, rating(only.song) == 1 {
                return []
            }
            return entries
        }

        if config.pureRandom {
            return entries.shuffled(using: &rng)
        }

        var normal: [QueueEntry] = []
        var disliked: [QueueEntry] = []
        normal.reserveCapacity(entries.count)

        for entry in entries {
            if config.treatOneStarAsDislike && rating(entry.song) == 1 {
                disliked.append(entry)
            } else {
                normal.append(entry)
            }
        }

        var recentArtists: [String] = []
        if let leadingArtistKey, !leadingArtistKey.isEmpty {
            recentArtists.append(leadingArtistKey)
        }

        let orderedNormal = pickWeighted(
            from: normal,
            recentArtists: &recentArtists,
            window: config.antiArtistWindow,
            favoriteWeight: config.favoriteWeight,
            isStarred: isStarred,
            rating: rating,
            using: &rng
        )

        switch config.context {
        case .discovery:
            return orderedNormal
        case .collection:
            guard !disliked.isEmpty else { return orderedNormal }
            let orderedDisliked = pickWeighted(
                from: disliked,
                recentArtists: &recentArtists,
                window: config.antiArtistWindow,
                favoriteWeight: 1.0,
                isStarred: { _ in false },
                rating: { _ in 0 },
                using: &rng
            )
            return orderedNormal + orderedDisliked
        }
    }

    public static func shuffleSongs(
        _ songs: [Song],
        config: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 }
    ) -> [Song] {
        var rng = SystemRandomNumberGenerator()
        return shuffleSongs(songs, config: config, isStarred: isStarred, rating: rating, using: &rng)
    }

    public static func shuffleSongs<G: RandomNumberGenerator>(
        _ songs: [Song],
        config: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 },
        using rng: inout G
    ) -> [Song] {
        let entries = songs.map { QueueEntry(song: $0) }
        return shuffle(entries, config: config, isStarred: isStarred, rating: rating, using: &rng).map(\.song)
    }

    public static func shuffleSongs(
        _ songs: [Song],
        config: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 },
        seed: UInt64
    ) -> [Song] {
        var rng = SeededGenerator(seed: seed)
        return shuffleSongs(songs, config: config, isStarred: isStarred, rating: rating, using: &rng)
    }

    public static func artistKey(for song: Song) -> String {
        if let artistId = song.artistId?.trimmingCharacters(in: .whitespacesAndNewlines), !artistId.isEmpty {
            return "id:\(artistId.lowercased())"
        }
        if let name = (song.displayArtist ?? song.artist)?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
            return "name:\(name.lowercased())"
        }
        return "song:\(song.id)"
    }

    private static func pickWeighted<G: RandomNumberGenerator>(
        from pool: [QueueEntry],
        recentArtists: inout [String],
        window: Int,
        favoriteWeight: Double,
        isStarred: (Song) -> Bool,
        rating: (Song) -> Int,
        using rng: inout G
    ) -> [QueueEntry] {
        guard !pool.isEmpty else { return [] }
        var remaining = pool
        var result: [QueueEntry] = []
        result.reserveCapacity(pool.count)

        while !remaining.isEmpty {
            let eligibleIndices = selectEligibleIndices(
                in: remaining,
                recentArtists: recentArtists,
                window: window
            )

            let chosenPosition = weightedPick(
                indices: eligibleIndices,
                in: remaining,
                favoriteWeight: favoriteWeight,
                isStarred: isStarred,
                rating: rating,
                using: &rng
            )

            let picked = remaining.remove(at: chosenPosition)
            result.append(picked)

            if window > 0 {
                recentArtists.append(artistKey(for: picked.song))
                if recentArtists.count > window {
                    recentArtists.removeFirst(recentArtists.count - window)
                }
            }
        }
        return result
    }

    private static func selectEligibleIndices(
        in remaining: [QueueEntry],
        recentArtists: [String],
        window: Int
    ) -> [Int] {
        guard window > 0, !recentArtists.isEmpty else {
            return Array(remaining.indices)
        }
        let maxCheck = min(window, recentArtists.count)
        for currentWindow in stride(from: maxCheck, through: 1, by: -1) {
            let blocked = Set(recentArtists.suffix(currentWindow))
            let allowed = remaining.indices.filter { !blocked.contains(artistKey(for: remaining[$0].song)) }
            if !allowed.isEmpty {
                return allowed
            }
        }
        return Array(remaining.indices)
    }

    private static func weightedPick<G: RandomNumberGenerator>(
        indices: [Int],
        in remaining: [QueueEntry],
        favoriteWeight: Double,
        isStarred: (Song) -> Bool,
        rating: (Song) -> Int,
        using rng: inout G
    ) -> Int {
        guard indices.count > 1 else { return indices[0] }
        var totalWeight = 0.0
        var weights: [Double] = []
        weights.reserveCapacity(indices.count)

        for idx in indices {
            let song = remaining[idx].song
            let preferred = isStarred(song) || rating(song) >= 4
            let w = preferred ? favoriteWeight : 1.0
            weights.append(w)
            totalWeight += w
        }

        let unit = Double(rng.next() & 0x001F_FFFF_FFFF_FFFF) / Double(1 << 53)
        var threshold = unit * totalWeight
        for (offset, w) in weights.enumerated() {
            threshold -= w
            if threshold <= 0 {
                return indices[offset]
            }
        }
        return indices[indices.count - 1]
    }
}
