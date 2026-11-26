import Foundation

public enum RepeatMode: String, Codable, CaseIterable, Hashable, Sendable {
    case off
    case all
    case one

    public var next: RepeatMode {
        switch self {
        case .off: .all
        case .all: .one
        case .one: .off
        }
    }

    public var label: String {
        switch self {
        case .off: "Repetição desativada"
        case .all: "Repetir tudo"
        case .one: "Repetir faixa atual"
        }
    }
}

public struct QueueEntry: Identifiable, Codable, Hashable, Sendable {
    public let id: UUID
    public let song: Song
    public let isManualInsertion: Bool
    public let isAutoplay: Bool

    private enum CodingKeys: String, CodingKey {
        case id, song, isManualInsertion, isAutoplay
    }

    public init(id: UUID = UUID(), song: Song, isManualInsertion: Bool = false, isAutoplay: Bool = false) {
        self.id = id
        self.song = song
        self.isManualInsertion = isManualInsertion
        self.isAutoplay = isAutoplay
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(UUID.self, forKey: .id)
        song = try container.decode(Song.self, forKey: .song)
        isManualInsertion = try container.decodeIfPresent(Bool.self, forKey: .isManualInsertion) ?? false
        isAutoplay = try container.decodeIfPresent(Bool.self, forKey: .isAutoplay) ?? false
    }
}

public struct PlaybackQueueState: Codable, Hashable, Sendable {
    public var entries: [QueueEntry]
    public var originalOrder: [QueueEntry]
    public var currentIndex: Int?
    public var shuffle: Bool
    public var repeatMode: RepeatMode
    public var history: [QueueEntry]
    public var autoplayEnabled: Bool

    private enum CodingKeys: String, CodingKey {
        case entries, originalOrder, currentIndex, shuffle, repeatMode, history, autoplayEnabled
    }

    public init(
        entries: [QueueEntry] = [],
        originalOrder: [QueueEntry] = [],
        currentIndex: Int? = nil,
        shuffle: Bool = false,
        repeatMode: RepeatMode = .off,
        history: [QueueEntry] = [],
        autoplayEnabled: Bool = false
    ) {
        self.entries = entries
        self.originalOrder = originalOrder
        self.currentIndex = currentIndex
        self.shuffle = shuffle
        self.repeatMode = repeatMode
        self.history = history
        self.autoplayEnabled = autoplayEnabled
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        entries = try container.decodeIfPresent([QueueEntry].self, forKey: .entries) ?? []
        originalOrder = try container.decodeIfPresent([QueueEntry].self, forKey: .originalOrder) ?? []
        currentIndex = try container.decodeIfPresent(Int.self, forKey: .currentIndex)
        shuffle = try container.decodeIfPresent(Bool.self, forKey: .shuffle) ?? false
        repeatMode = try container.decodeIfPresent(RepeatMode.self, forKey: .repeatMode) ?? .off
        history = try container.decodeIfPresent([QueueEntry].self, forKey: .history) ?? []
        autoplayEnabled = try container.decodeIfPresent(Bool.self, forKey: .autoplayEnabled) ?? false
    }
}

public enum QueueTransition: Equatable, Sendable {
    case play(QueueEntry)
    case restartCurrent
    case stop
    case none
}

/// Motor puro e testável da fila de reprodução: suporta duplicatas por UUID, Shuffle sem corte,
/// Repeat (`off`/`all`/`one`), `playNext`/`enqueue`, reordenação, limpeza e histórico (cap 100).
public struct PlaybackQueue: Codable, Hashable, Sendable {
    public static let maxHistoryCount = 100

    public private(set) var state: PlaybackQueueState

    public init(state: PlaybackQueueState = PlaybackQueueState()) {
        self.state = state
    }

    public var entries: [QueueEntry] { state.entries }
    public var originalOrder: [QueueEntry] { state.originalOrder }
    public var currentIndex: Int? { state.currentIndex }
    public var shuffle: Bool { state.shuffle }
    public var repeatMode: RepeatMode {
        get { state.repeatMode }
        set { state.repeatMode = newValue }
    }
    public var autoplayEnabled: Bool {
        get { state.autoplayEnabled }
        set { state.autoplayEnabled = newValue }
    }
    public var history: [QueueEntry] { state.history }

    public var isEmpty: Bool { state.entries.isEmpty }

    public var currentEntry: QueueEntry? {
        guard let index = state.currentIndex, state.entries.indices.contains(index) else { return nil }
        return state.entries[index]
    }

    public var currentSong: Song? { currentEntry?.song }

    public var upNext: [QueueEntry] {
        guard let index = state.currentIndex, state.entries.indices.contains(index) else { return [] }
        return Array(state.entries[(index + 1)...])
    }

    /// Próxima faixa natural que será tocada ao concluir a atual (usado para pré-enfileiramento gapless).
    public func peekNext() -> QueueEntry? {
        guard let idx = state.currentIndex, state.entries.indices.contains(idx) else { return nil }
        switch state.repeatMode {
        case .one:
            return state.entries[idx]
        case .off:
            return idx + 1 < state.entries.count ? state.entries[idx + 1] : nil
        case .all:
            if idx + 1 < state.entries.count {
                return state.entries[idx + 1]
            }
            return state.entries.first
        }
    }

    public var hasNext: Bool {
        guard let index = state.currentIndex, state.entries.indices.contains(index) else { return false }
        return index + 1 < state.entries.count
            || state.repeatMode == .all
            || (state.repeatMode == .one && state.entries.count == 1)
    }

    public var hasPrevious: Bool {
        currentEntry != nil
    }

    public mutating func cycleRepeatMode() -> RepeatMode {
        state.repeatMode = state.repeatMode.next
        return state.repeatMode
    }

    @discardableResult
    public mutating func play(
        at index: Int,
        in songs: [Song],
        smartConfig: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 }
    ) -> QueueEntry? {
        var rng = SystemRandomNumberGenerator()
        return play(at: index, in: songs, smartConfig: smartConfig, isStarred: isStarred, rating: rating, using: &rng)
    }

    @discardableResult
    public mutating func play<G: RandomNumberGenerator>(
        at index: Int,
        in songs: [Song],
        smartConfig: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 },
        using rng: inout G
    ) -> QueueEntry? {
        guard songs.indices.contains(index) else { return nil }
        recordCurrentToHistory()
        let created = songs.map { QueueEntry(song: $0, isManualInsertion: false) }
        state.originalOrder = created
        if state.shuffle {
            let chosen = created[index]
            var rest = created
            rest.remove(at: index)
            let shuffledRest = SmartShuffleEngine.shuffle(
                rest,
                leadingArtistKey: SmartShuffleEngine.artistKey(for: chosen.song),
                config: smartConfig,
                isStarred: isStarred,
                rating: rating,
                using: &rng
            )
            state.entries = [chosen] + shuffledRest
            state.currentIndex = 0
            return chosen
        } else {
            state.entries = created
            state.currentIndex = index
            return created[index]
        }
    }

    @discardableResult
    public mutating func play(
        _ songs: [Song],
        shuffled: Bool,
        smartConfig: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 }
    ) -> QueueEntry? {
        var rng = SystemRandomNumberGenerator()
        return play(songs, shuffled: shuffled, smartConfig: smartConfig, isStarred: isStarred, rating: rating, using: &rng)
    }

    @discardableResult
    public mutating func play<G: RandomNumberGenerator>(
        _ songs: [Song],
        shuffled: Bool,
        smartConfig: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 },
        using rng: inout G
    ) -> QueueEntry? {
        guard !songs.isEmpty else { return nil }
        recordCurrentToHistory()
        let created = songs.map { QueueEntry(song: $0, isManualInsertion: false) }
        state.originalOrder = created
        state.shuffle = shuffled
        if shuffled {
            let result = SmartShuffleEngine.shuffle(
                created,
                config: smartConfig,
                isStarred: isStarred,
                rating: rating,
                using: &rng
            )
            state.entries = result.isEmpty ? created : result
        } else {
            state.entries = created
        }
        state.currentIndex = 0
        return state.entries.first
    }

    public mutating func setShuffle(
        _ enabled: Bool,
        smartConfig: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 }
    ) {
        var rng = SystemRandomNumberGenerator()
        setShuffle(enabled, smartConfig: smartConfig, isStarred: isStarred, rating: rating, using: &rng)
    }

    public mutating func setShuffle<G: RandomNumberGenerator>(
        _ enabled: Bool,
        smartConfig: SmartShuffleConfig = SmartShuffleConfig(),
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 },
        using rng: inout G
    ) {
        guard state.shuffle != enabled else { return }
        state.shuffle = enabled
        guard let idx = state.currentIndex, state.entries.indices.contains(idx) else {
            if enabled {
                state.entries = SmartShuffleEngine.shuffle(
                    state.entries,
                    config: smartConfig,
                    isStarred: isStarred,
                    rating: rating,
                    using: &rng
                )
            } else {
                state.entries = state.originalOrder
            }
            return
        }

        let current = state.entries[idx]
        if enabled {
            let rest = state.originalOrder.filter { $0.id != current.id }
            let shuffledRest = SmartShuffleEngine.shuffle(
                rest,
                leadingArtistKey: SmartShuffleEngine.artistKey(for: current.song),
                config: smartConfig,
                isStarred: isStarred,
                rating: rating,
                using: &rng
            )
            state.entries = [current] + shuffledRest
            state.currentIndex = 0
        } else {
            state.entries = state.originalOrder
            state.currentIndex = state.entries.firstIndex { $0.id == current.id }
        }
    }

    /// Anexa faixas sugeridas pelo Autoplay (`∞`) marcando `isAutoplay = true`.
    public mutating func appendAutoplay(_ songs: [Song]) {
        guard !songs.isEmpty else { return }
        let added = songs.map { QueueEntry(song: $0, isManualInsertion: false, isAutoplay: true) }
        state.entries.append(contentsOf: added)
        state.originalOrder.append(contentsOf: added)
        if state.currentIndex == nil, !state.entries.isEmpty {
            state.currentIndex = 0
        }
    }

    /// Reproduz imediatamente uma faixa do histórico, inserindo-a logo após a atual e avançando para ela.
    @discardableResult
    public mutating func replayFromHistory(_ entry: QueueEntry) -> QueueEntry {
        let fresh = QueueEntry(song: entry.song, isManualInsertion: true)
        guard let idx = state.currentIndex, state.entries.indices.contains(idx) else {
            state.entries = [fresh]
            state.originalOrder = [fresh]
            state.currentIndex = 0
            return fresh
        }
        let current = state.entries[idx]
        pushHistory(current)
        state.entries.insert(fresh, at: idx + 1)
        if let origIdx = state.originalOrder.firstIndex(where: { $0.id == current.id }) {
            state.originalOrder.insert(fresh, at: origIdx + 1)
        } else {
            state.originalOrder.append(fresh)
        }
        state.currentIndex = idx + 1
        return fresh
    }

    public mutating func clearHistory() {
        state.history.removeAll()
    }

    @discardableResult
    public mutating func playNext(_ songs: [Song]) -> Bool {
        guard !songs.isEmpty else { return false }
        let inserted = songs.map { QueueEntry(song: $0, isManualInsertion: true) }
        guard let idx = state.currentIndex, state.entries.indices.contains(idx) else {
            state.entries = inserted
            state.originalOrder = inserted
            state.currentIndex = 0
            return true
        }
        let currentId = state.entries[idx].id
        state.entries.insert(contentsOf: inserted, at: idx + 1)
        if let origIndex = state.originalOrder.firstIndex(where: { $0.id == currentId }) {
            state.originalOrder.insert(contentsOf: inserted, at: origIndex + 1)
        } else {
            state.originalOrder.append(contentsOf: inserted)
        }
        return false
    }

    @discardableResult
    public mutating func enqueue(_ songs: [Song]) -> Bool {
        guard !songs.isEmpty else { return false }
        let appended = songs.map { QueueEntry(song: $0, isManualInsertion: true) }
        guard state.currentIndex != nil, !state.entries.isEmpty else {
            state.entries = appended
            state.originalOrder = appended
            state.currentIndex = 0
            return true
        }
        state.entries.append(contentsOf: appended)
        state.originalOrder.append(contentsOf: appended)
        return false
    }

    public mutating func moveUpcoming(fromOffsets source: IndexSet, toOffset destination: Int) {
        guard let currentIdx = state.currentIndex, state.entries.indices.contains(currentIdx) else { return }
        let base = currentIdx + 1
        guard base < state.entries.count else { return }
        var upcoming = Array(state.entries[base...])
        let validSource = IndexSet(source.filter { upcoming.indices.contains($0) })
        guard !validSource.isEmpty else { return }
        let clampedDestination = max(0, min(destination, upcoming.count))

        let moving = validSource.sorted().map { upcoming[$0] }
        let removedBeforeDestination = validSource.filter { $0 < clampedDestination }.count
        for index in validSource.sorted(by: >) {
            upcoming.remove(at: index)
        }
        let targetIndex = max(0, min(clampedDestination - removedBeforeDestination, upcoming.count))
        upcoming.insert(contentsOf: moving, at: targetIndex)

        state.entries.replaceSubrange(base..., with: upcoming)
        if !state.shuffle {
            state.originalOrder = state.entries
        }
    }

    public mutating func moveUpcoming(from sourceIndex: Int, to destinationIndex: Int) {
        let adjusted = destinationIndex > sourceIndex ? destinationIndex + 1 : destinationIndex
        moveUpcoming(fromOffsets: IndexSet(integer: sourceIndex), toOffset: adjusted)
    }

    public mutating func removeUpcoming(ids: Set<UUID>) {
        guard !ids.isEmpty, let currentIdx = state.currentIndex, state.entries.indices.contains(currentIdx) else { return }
        let currentId = state.entries[currentIdx].id
        let upcomingIDs = Set(state.entries[(currentIdx + 1)...].map(\.id)).intersection(ids)
        guard !upcomingIDs.isEmpty else { return }
        state.entries.removeAll { upcomingIDs.contains($0.id) }
        state.originalOrder.removeAll { upcomingIDs.contains($0.id) }
        state.currentIndex = state.entries.firstIndex { $0.id == currentId }
    }

    public mutating func removeUpcoming(atOffsets offsets: IndexSet) {
        let upcoming = upNext
        let ids = Set(offsets.compactMap { upcoming.indices.contains($0) ? upcoming[$0].id : nil })
        removeUpcoming(ids: ids)
    }

    public mutating func clearUpcoming() {
        guard let currentIdx = state.currentIndex, state.entries.indices.contains(currentIdx) else { return }
        let start = currentIdx + 1
        guard start < state.entries.count else { return }
        let removedIDs = Set(state.entries[start...].map(\.id))
        state.entries.removeSubrange(start...)
        state.originalOrder.removeAll { removedIDs.contains($0.id) }
    }

    public mutating func stopAndClear() {
        state.entries.removeAll()
        state.originalOrder.removeAll()
        state.currentIndex = nil
    }

    @discardableResult
    public mutating func jump(to id: UUID) -> QueueEntry? {
        guard let index = state.entries.firstIndex(where: { $0.id == id }) else { return nil }
        if state.currentIndex != index {
            recordCurrentToHistory()
        }
        state.currentIndex = index
        return state.entries[index]
    }

    public mutating func next(manual: Bool = true) -> QueueTransition {
        var rng = SystemRandomNumberGenerator()
        return next(manual: manual, using: &rng)
    }

    public mutating func next<G: RandomNumberGenerator>(manual: Bool = true, using rng: inout G) -> QueueTransition {
        guard manual else { return handleTrackEnded(using: &rng) }
        guard let idx = state.currentIndex, state.entries.indices.contains(idx) else { return .none }
        let current = state.entries[idx]

        if idx + 1 < state.entries.count {
            pushHistory(current)
            state.currentIndex = idx + 1
            return .play(state.entries[idx + 1])
        }

        switch state.repeatMode {
        case .all:
            pushHistory(current)
            if state.entries.count == 1 {
                state.currentIndex = 0
                return .restartCurrent
            }
            if state.shuffle {
                reshuffleAvoidingLeading(previous: current, using: &rng)
            }
            state.currentIndex = 0
            return .play(state.entries[0])
        case .one:
            return state.entries.count == 1 ? .restartCurrent : .none
        case .off:
            return .none
        }
    }

    public mutating func handleTrackEnded() -> QueueTransition {
        var rng = SystemRandomNumberGenerator()
        return handleTrackEnded(using: &rng)
    }

    public mutating func handleTrackEnded<G: RandomNumberGenerator>(using rng: inout G) -> QueueTransition {
        guard let idx = state.currentIndex, state.entries.indices.contains(idx) else { return .stop }
        let current = state.entries[idx]

        switch state.repeatMode {
        case .one:
            return .restartCurrent
        case .all:
            pushHistory(current)
            if idx + 1 < state.entries.count {
                state.currentIndex = idx + 1
                return .play(state.entries[idx + 1])
            }
            if state.entries.count == 1 {
                return .restartCurrent
            }
            if state.shuffle {
                reshuffleAvoidingLeading(previous: current, using: &rng)
            }
            state.currentIndex = 0
            return .play(state.entries[0])
        case .off:
            if idx + 1 < state.entries.count {
                pushHistory(current)
                state.currentIndex = idx + 1
                return .play(state.entries[idx + 1])
            }
            pushHistory(current)
            return .stop
        }
    }

    public mutating func previous(elapsed: Double) -> QueueTransition {
        guard let idx = state.currentIndex, state.entries.indices.contains(idx) else { return .none }
        if elapsed > 3.0 {
            return .restartCurrent
        }
        if idx > 0 {
            pushHistory(state.entries[idx])
            state.currentIndex = idx - 1
            return .play(state.entries[idx - 1])
        }
        if state.repeatMode == .all, state.entries.count > 1 {
            pushHistory(state.entries[idx])
            let last = state.entries.count - 1
            state.currentIndex = last
            return .play(state.entries[last])
        }
        return .restartCurrent
    }

    public func persistedState(maxEntries: Int = 500) -> PlaybackQueueState {
        let cap = max(1, maxEntries)
        var copy = state
        if copy.entries.count > cap {
            let pivot = copy.currentIndex ?? 0
            let start = max(0, min(pivot, copy.entries.count - cap))
            let end = min(copy.entries.count, start + cap)
            copy.entries = Array(copy.entries[start..<end])
            if let currentIdx = copy.currentIndex {
                copy.currentIndex = max(0, min(currentIdx - start, copy.entries.count - 1))
            }
            let keptIDs = Set(copy.entries.map(\.id))
            copy.originalOrder = copy.originalOrder.filter { keptIDs.contains($0.id) }
        }
        if copy.originalOrder.isEmpty, !copy.entries.isEmpty {
            copy.originalOrder = copy.entries
        }
        if copy.history.count > Self.maxHistoryCount {
            copy.history = Array(copy.history.prefix(Self.maxHistoryCount))
        }
        return copy
    }

    public mutating func restore(_ restored: PlaybackQueueState) {
        var sanitized = restored
        if sanitized.originalOrder.isEmpty, !sanitized.entries.isEmpty {
            sanitized.originalOrder = sanitized.entries
        }
        if let idx = sanitized.currentIndex, !sanitized.entries.indices.contains(idx) {
            sanitized.currentIndex = sanitized.entries.isEmpty ? nil : 0
        }
        if sanitized.history.count > Self.maxHistoryCount {
            sanitized.history = Array(sanitized.history.prefix(Self.maxHistoryCount))
        }
        state = sanitized
    }

    private mutating func recordCurrentToHistory() {
        guard let current = currentEntry else { return }
        pushHistory(current)
    }

    private mutating func pushHistory(_ entry: QueueEntry) {
        state.history.insert(entry, at: 0)
        if state.history.count > Self.maxHistoryCount {
            state.history.removeLast(state.history.count - Self.maxHistoryCount)
        }
    }

    private mutating func reshuffleAvoidingLeading<G: RandomNumberGenerator>(previous: QueueEntry, using rng: inout G) {
        guard state.entries.count > 1 else { return }
        state.entries.shuffle(using: &rng)
        let hasDifferentSong = state.entries.contains { $0.song.id != previous.song.id }
        let collides: (QueueEntry) -> Bool = { entry in
            hasDifferentSong ? entry.song.id == previous.song.id : entry.id == previous.id
        }
        if collides(state.entries[0]), let swapIndex = state.entries.indices.dropFirst().first(where: { !collides(state.entries[$0]) }) {
            state.entries.swapAt(0, swapIndex)
        }
    }
}
