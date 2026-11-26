import Foundation

public struct TrackAnnotation: Codable, Hashable, Sendable {
    public var starred: Bool
    public var rating: Int

    public init(starred: Bool = false, rating: Int = 0) {
        self.starred = starred
        self.rating = max(0, min(5, rating))
    }
}

public struct AnnotationSyncPlan: Equatable, Sendable {
    public let songId: String
    public let starAction: StarAction?
    public let ratingToSet: Int?

    public enum StarAction: Equatable, Sendable {
        case star
        case unstar
    }

    public init(songId: String, starAction: StarAction?, ratingToSet: Int?) {
        self.songId = songId
        self.starAction = starAction
        self.ratingToSet = ratingToSet
    }
}

public struct AnnotationMutation: Equatable, Sendable {
    public let songId: String
    public let previous: TrackAnnotation
    public let target: TrackAnnotation
    public let generation: Int
    public let syncPlan: AnnotationSyncPlan

    public init(
        songId: String,
        previous: TrackAnnotation,
        target: TrackAnnotation,
        generation: Int,
        syncPlan: AnnotationSyncPlan
    ) {
        self.songId = songId
        self.previous = previous
        self.target = target
        self.generation = generation
        self.syncPlan = syncPlan
    }
}

/// Overlay reativo puro por `songId` com atualização otimista, rollback em erro,
/// exclusão mútua `starred` ↔ `rating == 1` ("Sugerir menos") e coalescing por geração.
public struct AnnotationState: Sendable {
    private var overrides: [String: TrackAnnotation] = [:]
    private var generations: [String: Int] = [:]
    private var inFlight: Set<String> = []
    private var rollbackBase: [String: TrackAnnotation] = [:]
    private var syncedStarredIDs: Set<String>?

    public init() {}

    public var pendingCount: Int { inFlight.count }

    public func isInFlight(_ songId: String) -> Bool {
        inFlight.contains(songId)
    }

    public func latestGeneration(for songId: String) -> Int {
        generations[songId] ?? 0
    }

    public func annotation(for song: Song) -> TrackAnnotation {
        annotation(songId: song.id, fallbackStarred: song.starred != nil, fallbackRating: song.userRating ?? 0)
    }

    public func annotation(songId: String, fallbackStarred: Bool = false, fallbackRating: Int = 0) -> TrackAnnotation {
        if let override = overrides[songId] {
            return override
        }
        let starred = syncedStarredIDs.map { $0.contains(songId) } ?? fallbackStarred
        return TrackAnnotation(starred: starred, rating: fallbackRating)
    }

    public func isStarred(_ song: Song) -> Bool {
        annotation(for: song).starred
    }

    public func isStarred(songId: String, fallback: Bool = false) -> Bool {
        annotation(songId: songId, fallbackStarred: fallback).starred
    }

    public func rating(_ song: Song) -> Int {
        annotation(for: song).rating
    }

    public func rating(songId: String, fallback: Int = 0) -> Int {
        annotation(songId: songId, fallbackRating: fallback).rating
    }

    public mutating func beginToggleStar(for song: Song) -> AnnotationMutation {
        beginSetStarred(!isStarred(song), for: song)
    }

    public mutating func beginSetStarred(_ starred: Bool, for song: Song, treatOneStarAsDislike: Bool = true) -> AnnotationMutation {
        let current = annotation(for: song)
        var target = current
        target.starred = starred
        if treatOneStarAsDislike && starred && target.rating == 1 {
            target.rating = 0
        }
        return applyMutation(songId: song.id, current: current, target: target)
    }

    public mutating func beginSetRating(_ rating: Int, for song: Song, treatOneStarAsDislike: Bool = true) -> AnnotationMutation {
        let clamped = max(0, min(5, rating))
        let current = annotation(for: song)
        var target = current
        target.rating = clamped
        if treatOneStarAsDislike && clamped == 1 {
            target.starred = false
        }
        return applyMutation(songId: song.id, current: current, target: target)
    }

    private mutating func applyMutation(
        songId: String,
        current: TrackAnnotation,
        target: TrackAnnotation
    ) -> AnnotationMutation {
        if !inFlight.contains(songId) {
            rollbackBase[songId] = current
        }
        let baseline = rollbackBase[songId] ?? current
        let nextGeneration = (generations[songId] ?? 0) + 1
        generations[songId] = nextGeneration
        overrides[songId] = target
        inFlight.insert(songId)

        let starAction: AnnotationSyncPlan.StarAction?
        if target.starred != baseline.starred {
            starAction = target.starred ? .star : .unstar
        } else {
            starAction = nil
        }
        let ratingToSet: Int? = target.rating != baseline.rating ? target.rating : nil
        let plan = AnnotationSyncPlan(songId: songId, starAction: starAction, ratingToSet: ratingToSet)
        return AnnotationMutation(
            songId: songId,
            previous: current,
            target: target,
            generation: nextGeneration,
            syncPlan: plan
        )
    }

    @discardableResult
    public mutating func commit(_ mutation: AnnotationMutation) -> Bool {
        guard generations[mutation.songId] == mutation.generation else { return false }
        inFlight.remove(mutation.songId)
        rollbackBase.removeValue(forKey: mutation.songId)
        overrides[mutation.songId] = mutation.target
        if var synced = syncedStarredIDs {
            if mutation.target.starred {
                synced.insert(mutation.songId)
            } else {
                synced.remove(mutation.songId)
            }
            syncedStarredIDs = synced
        }
        return true
    }

    @discardableResult
    public mutating func rollback(_ mutation: AnnotationMutation) -> Bool {
        guard generations[mutation.songId] == mutation.generation else { return false }
        let restored = rollbackBase.removeValue(forKey: mutation.songId) ?? mutation.previous
        inFlight.remove(mutation.songId)
        overrides[mutation.songId] = restored
        return true
    }

    public mutating func reconcile(starredSongIDs: Set<String>, ratings: [String: Int] = [:]) {
        syncedStarredIDs = starredSongIDs
        for (songId, current) in overrides where !inFlight.contains(songId) {
            var updated = current
            updated.starred = starredSongIDs.contains(songId)
            if let serverRating = ratings[songId] {
                updated.rating = max(0, min(5, serverRating))
            }
            overrides[songId] = updated
        }
        for (songId, serverRating) in ratings where !inFlight.contains(songId) {
            var entry = overrides[songId] ?? TrackAnnotation(starred: starredSongIDs.contains(songId), rating: 0)
            entry.rating = max(0, min(5, serverRating))
            overrides[songId] = entry
        }
    }

    public mutating func reset() {
        overrides.removeAll()
        generations.removeAll()
        inFlight.removeAll()
        rollbackBase.removeAll()
        syncedStarredIDs = nil
    }
}
