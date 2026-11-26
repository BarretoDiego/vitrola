import Foundation

public struct RemotePlayQueueSnapshot: Codable, Equatable, Sendable {
    public let songs: [Song]
    public let currentIndex: Int?
    public let positionMs: Int64
    public let changed: Date?
    public let changedBy: String?
    public let username: String?

    public init(
        songs: [Song],
        currentIndex: Int?,
        positionMs: Int64 = 0,
        changed: Date? = nil,
        changedBy: String? = nil,
        username: String? = nil
    ) {
        self.songs = songs
        self.currentIndex = currentIndex
        self.positionMs = max(0, positionMs)
        self.changed = changed
        self.changedBy = changedBy
        self.username = username
    }

    public var currentSong: Song? {
        guard let idx = currentIndex, songs.indices.contains(idx) else {
            return songs.first
        }
        return songs[idx]
    }

    public var resolvedCurrentIndex: Int? {
        guard !songs.isEmpty else { return nil }
        if let idx = currentIndex, songs.indices.contains(idx) {
            return idx
        }
        return 0
    }

    public var positionSeconds: Double {
        Double(positionMs) / 1000.0
    }
}

public struct RemoteSessionProposal: Equatable, Sendable {
    public let snapshot: RemotePlayQueueSnapshot
    public let deviceName: String
    public let songTitle: String
    public let artistName: String?
    public let positionSeconds: Double

    public var bannerTitle: String {
        "Retomar sessão de \(deviceName)?"
    }

    public init(
        snapshot: RemotePlayQueueSnapshot,
        deviceName: String,
        songTitle: String,
        artistName: String?,
        positionSeconds: Double
    ) {
        self.snapshot = snapshot
        self.deviceName = deviceName
        self.songTitle = songTitle
        self.artistName = artistName
        self.positionSeconds = positionSeconds
    }
}

public enum QueueSyncReconciler {
    /// Avalia se deve propor o banner não-intrusivo "Retomar sessão de [Aparelho]?".
    /// Regras:
    /// 1. Nunca sequestra áudio tocando (retorna apenas proposta passiva ou `nil` quando tocando localmente).
    /// 2. Só propõe quando `remote.changed > localChanged` (e mais recente que `dismissedChangedAt`).
    /// 3. Só propõe quando `changedBy` é de outro aparelho (`!= localDeviceName`).
    public static func evaluateProposal(
        remote: RemotePlayQueueSnapshot?,
        localChanged: Date?,
        localDeviceName: String,
        isLocallyPlaying: Bool,
        dismissedChangedAt: Date? = nil
    ) -> RemoteSessionProposal? {
        guard !isLocallyPlaying else { return nil }
        guard let remote, !remote.songs.isEmpty, let song = remote.currentSong else { return nil }
        guard let remoteChanged = remote.changed else { return nil }

        if let localChanged, remoteChanged <= localChanged {
            return nil
        }
        if let dismissedChangedAt, remoteChanged <= dismissedChangedAt {
            return nil
        }

        let localNormalized = localDeviceName.trimmingCharacters(in: .whitespacesAndNewlines)
        let remoteDeviceRaw = remote.changedBy?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !localNormalized.isEmpty, !remoteDeviceRaw.isEmpty,
           remoteDeviceRaw.caseInsensitiveCompare(localNormalized) == .orderedSame {
            return nil
        }

        let displayDevice = remoteDeviceRaw.isEmpty ? "outro aparelho" : remoteDeviceRaw
        return RemoteSessionProposal(
            snapshot: remote,
            deviceName: displayDevice,
            songTitle: song.title,
            artistName: song.displayArtist ?? song.artist,
            positionSeconds: remote.positionSeconds
        )
    }

    public static func toPlaybackQueueState(from snapshot: RemotePlayQueueSnapshot) -> PlaybackQueueState {
        let entries = snapshot.songs.map { QueueEntry(song: $0, isManualInsertion: false) }
        return PlaybackQueueState(
            entries: entries,
            originalOrder: entries,
            currentIndex: snapshot.resolvedCurrentIndex,
            shuffle: false,
            repeatMode: .off,
            history: []
        )
    }

    public static func parseISO8601Date(_ raw: String?) -> Date? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let parsed = fractional.date(from: trimmed) {
            return parsed
        }

        // Go/Navidrome RFC3339Nano pode enviar >3 dígitos fracionários (ex.: .123456789Z)
        if let normalized = normalizeFractionalSeconds(trimmed),
           let parsed = fractional.date(from: normalized) {
            return parsed
        }

        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: trimmed)
    }

    private static func normalizeFractionalSeconds(_ value: String) -> String? {
        guard let dot = value.firstIndex(of: ".") else { return nil }
        let afterDot = value.index(after: dot)
        var endDigits = afterDot
        while endDigits < value.endIndex, value[endDigits].isNumber {
            endDigits = value.index(after: endDigits)
        }
        let digits = value[afterDot..<endDigits]
        guard digits.count > 3 else { return nil }
        return String(value[..<afterDot]) + String(digits.prefix(3)) + String(value[endDigits...])
    }
}

/// Coordena leitura e gravação de fila sincronizada detectando `indexBasedQueue` via
/// `getOpenSubsonicExtensions` uma vez por sessão e fazendo fallback para `getPlayQueue`/`savePlayQueue`.
public actor QueueSyncService {
    private var supportsIndexBasedQueue: Bool?

    public init() {}

    public func resetCapabilities() {
        supportsIndexBasedQueue = nil
    }

    public func resolveIndexBasedSupport(using client: SubsonicClient) async -> Bool {
        if let cached = supportsIndexBasedQueue { return cached }
        let extensions = (try? await client.openSubsonicExtensions()) ?? [:]
        let supported = (extensions["indexBasedQueue"]?.isEmpty == false)
        supportsIndexBasedQueue = supported
        return supported
    }

    public func fetchRemoteQueue(using client: SubsonicClient) async throws -> RemotePlayQueueSnapshot? {
        let indexBased = await resolveIndexBasedSupport(using: client)
        if indexBased {
            if let snapshot = try? await client.playQueueByIndex() {
                return snapshot
            }
        }
        return try await client.playQueue()
    }

    public func saveRemoteQueue(
        using client: SubsonicClient,
        songs: [Song],
        currentIndex: Int?,
        positionMs: Int64
    ) async throws {
        guard !songs.isEmpty else { return }
        let ids = songs.map(\.id)
        let clampedPos = max(0, positionMs)
        let indexBased = await resolveIndexBasedSupport(using: client)
        if indexBased {
            do {
                try await client.savePlayQueueByIndex(
                    songIDs: ids,
                    currentIndex: currentIndex,
                    positionMs: clampedPos
                )
                return
            } catch {
                // Fallback transparente se o servidor rejeitar `savePlayQueueByIndex`
            }
        }
        let currentID = currentIndex.flatMap { songs.indices.contains($0) ? songs[$0].id : nil }
        try await client.savePlayQueue(songIDs: ids, currentID: currentID, positionMs: clampedPos)
    }
}
