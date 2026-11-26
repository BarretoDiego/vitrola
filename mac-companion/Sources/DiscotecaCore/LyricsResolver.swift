import CryptoKit
import Foundation

public struct ResolvedLyrics: Codable, Hashable, Sendable {
    public let primary: Lyrics
    public let tracks: [Lyrics]
    public let source: LyricsSource
    public let fetchedAt: Date

    public init(primary: Lyrics, tracks: [Lyrics], source: LyricsSource, fetchedAt: Date = Date()) {
        self.primary = primary
        self.tracks = tracks
        self.source = source
        self.fetchedAt = fetchedAt
    }
}

/// Parser LRC completo com suporte a `[offset:±ms]`, múltiplas tags de tempo por linha e texto puro.
public enum LRCParser {
    public static func parse(_ text: String, source: LyricsSource = .subsonic, lang: String? = nil) -> Lyrics? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        let offsetPattern = /\[offset:\s*([+-]?\d+)\s*\]/
        let timestampPattern = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/
        let wordTimestampPattern = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/
        let metadataTagPattern = /^\[[A-Za-z][A-Za-z0-9_-]*:.*\]$/

        let rawLines = trimmed.components(separatedBy: .newlines)
        var offsetMs = 0
        for line in rawLines {
            if let match = line.lowercased().firstMatch(of: offsetPattern),
               let value = Int(match.1) {
                offsetMs = value
                break
            }
        }

        var timedLines: [(order: Int, line: LyricLine)] = []
        var plainLines: [LyricLine] = []
        var orderCounter = 0

        for rawLine in rawLines {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }

            let matches = line.matches(of: timestampPattern)
            let cleaned = line
                .replacing(timestampPattern, with: "")
                .replacing(wordTimestampPattern, with: "")
                .trimmingCharacters(in: .whitespaces)

            if matches.isEmpty {
                if line.firstMatch(of: metadataTagPattern) != nil { continue }
                if !cleaned.isEmpty {
                    plainLines.append(LyricLine(start: nil, value: cleaned))
                }
                continue
            }

            guard !cleaned.isEmpty else { continue }
            for match in matches {
                guard let minutes = Double(match.1), let seconds = Double(match.2) else { continue }
                let fractionMs: Double
                if let fracSub = match.3 {
                    let fracStr = String(fracSub)
                    switch fracStr.count {
                    case 1: fractionMs = (Double(fracStr) ?? 0) * 100
                    case 2: fractionMs = (Double(fracStr) ?? 0) * 10
                    default: fractionMs = Double(fracStr.prefix(3)) ?? 0
                    }
                } else {
                    fractionMs = 0
                }
                let rawMs = (minutes * 60 + seconds) * 1000 + fractionMs
                let adjustedMs = max(0, rawMs - Double(offsetMs))
                timedLines.append((order: orderCounter, line: LyricLine(start: adjustedMs, value: cleaned)))
                orderCounter += 1
            }
        }

        if !timedLines.isEmpty {
            let sorted = timedLines.sorted { lhs, rhs in
                let a = lhs.line.start ?? 0
                let b = rhs.line.start ?? 0
                return a != b ? a < b : lhs.order < rhs.order
            }.map(\.line)
            return Lyrics(synced: true, line: sorted, offset: nil, lang: lang, source: source)
        }

        guard !plainLines.isEmpty else { return nil }
        return Lyrics(synced: false, line: plainLines, offset: nil, lang: lang, source: source)
    }

    /// Normaliza títulos removendo sufixos comuns de catálogo (`(Remastered)`, `(Deluxe)`, `(feat. ...)`, `[Live]`).
    public static func normalizeTitle(_ title: String) -> String {
        var result = title
        let patterns = [
            #"\s*[\(\[][^\)\]]*(?:remaster(?:ed)?|deluxe|bonus|edition|version|live|acoustic|mono|stereo|explicit|clean|radio\s+edit|feat\.?|ft\.?|featuring|with\s+[^\)\]]+|anniversary|expanded|special)[^\)\]]*[\)\]]"#,
            #"\s+-\s+(?:\d{4}\s+)?(?:remaster(?:ed)?.*|deluxe.*|live.*|acoustic.*|radio\s+edit.*|single\s+version.*|album\s+version.*)$"#,
            #"\s+(?:feat\.?|ft\.?|featuring)\s+.+$"#,
        ]
        for pattern in patterns {
            if let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) {
                let range = NSRange(result.startIndex..., in: result)
                result = regex.stringByReplacingMatches(in: result, range: range, withTemplate: "")
            }
        }
        let collapsed = result.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return collapsed.isEmpty ? title.trimmingCharacters(in: .whitespacesAndNewlines) : collapsed
    }
}

/// Cascata unificada de resolução de letras:
/// 1. Cache local em disco por `songId` (TTL 30 dias; nunca cacheia erro de rede)
/// 2. OpenSubsonic `getLyricsBySongId` (aplicando `offset` em ms e preservando faixas `lang`)
/// 3. Fallback Subsonic legado `getLyrics(artist, title)`
/// 4. Fallback automático LRCLIB (`/api/get` → em 404, `/api/search` com título normalizado e validação duração ±3 s)
public actor LyricsResolver {
    public static let defaultTTL: TimeInterval = 30 * 24 * 60 * 60

    private struct LRCLIBRecord: Decodable {
        let trackName: String?
        let artistName: String?
        let albumName: String?
        let duration: Double?
        let instrumental: Bool?
        let plainLyrics: String?
        let syncedLyrics: String?
    }

    private struct CacheEntry: Codable {
        let resolved: ResolvedLyrics
    }

    private let session: URLSession
    private let cacheDirectory: URL?
    private let ttl: TimeInterval
    private let now: @Sendable () -> Date
    private var manualOffsetsMs: [String: Int] = [:]

    public init(
        session: URLSession? = nil,
        cacheDirectory: URL? = nil,
        ttl: TimeInterval = LyricsResolver.defaultTTL,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        if let session {
            self.session = session
        } else {
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = 10
            config.timeoutIntervalForResource = 20
            config.urlCache = nil
            self.session = URLSession(configuration: config)
        }
        self.cacheDirectory = cacheDirectory ?? URL.cachesDirectory.appending(path: "Discoteca/Lyrics", directoryHint: .isDirectory)
        self.ttl = ttl
        self.now = now
    }

    public func setManualOffsets(_ offsets: [String: Int]) {
        manualOffsetsMs = offsets
    }

    public func offsetAdjustmentMs(for songId: String) -> Int {
        manualOffsetsMs[songId] ?? 0
    }

    public func adjustOffset(for songId: String, byMs delta: Int) -> Int {
        let next = (manualOffsetsMs[songId] ?? 0) + delta
        if next == 0 {
            manualOffsetsMs.removeValue(forKey: songId)
        } else {
            manualOffsetsMs[songId] = next
        }
        return next
    }

    public func setOffset(for songId: String, ms: Int) {
        if ms == 0 {
            manualOffsetsMs.removeValue(forKey: songId)
        } else {
            manualOffsetsMs[songId] = ms
        }
    }

    public func allManualOffsets() -> [String: Int] {
        manualOffsetsMs
    }

    public func resolve(
        song: Song,
        client: SubsonicClient?,
        identity: String,
        offlineLyrics: Lyrics? = nil,
        allowRemote: Bool = true,
        ignoreCache: Bool = false
    ) async -> ResolvedLyrics? {
        if !ignoreCache, let offlineLyrics {
            let aligned = offlineLyrics.applyingOffset()
            return ResolvedLyrics(
                primary: aligned,
                tracks: [aligned],
                source: offlineLyrics.source ?? .embedded,
                fetchedAt: now()
            )
        }

        if !ignoreCache, let cached = readCache(songId: song.id, identity: identity) {
            return cached
        }

        guard allowRemote else { return nil }

        if let client {
            if let structured = try? await client.allLyrics(song.id), !structured.isEmpty {
                let aligned = structured.map { $0.applyingOffset().withSource(.subsonic) }
                if let best = selectBest(from: aligned) {
                    let resolved = ResolvedLyrics(primary: best, tracks: aligned, source: .subsonic, fetchedAt: now())
                    writeCache(resolved, songId: song.id, identity: identity)
                    return resolved
                }
            }

            if let legacy = try? await client.legacyLyrics(artist: song.artist, title: song.title),
               let parsed = LRCParser.parse(legacy, source: .subsonic) {
                let resolved = ResolvedLyrics(primary: parsed, tracks: [parsed], source: .subsonic, fetchedAt: now())
                writeCache(resolved, songId: song.id, identity: identity)
                return resolved
            }
        }

        if let lrc = await fetchFromLRCLIB(song: song) {
            let resolved = ResolvedLyrics(primary: lrc, tracks: [lrc], source: .lrclib, fetchedAt: now())
            writeCache(resolved, songId: song.id, identity: identity)
            return resolved
        }

        return nil
    }

    public func invalidateCache(songId: String, identity: String) {
        guard let file = cacheFile(songId: songId, identity: identity) else { return }
        try? FileManager.default.removeItem(at: file)
    }

    private func fetchFromLRCLIB(song: Song) async -> Lyrics? {
        let title = song.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return nil }
        let artist = (song.displayArtist ?? song.artist)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

        if !artist.isEmpty {
            var components = URLComponents(string: "https://lrclib.net/api/get")!
            var items = [
                URLQueryItem(name: "track_name", value: title),
                URLQueryItem(name: "artist_name", value: artist),
            ]
            if let album = song.album?.trimmingCharacters(in: .whitespacesAndNewlines), !album.isEmpty {
                items.append(URLQueryItem(name: "album_name", value: album))
            }
            if let duration = song.duration, duration > 0 {
                items.append(URLQueryItem(name: "duration", value: String(Int(duration.rounded()))))
            }
            components.queryItems = items
            if let url = components.url, let result = await requestLRCLIBSingle(url) {
                if let parsed = convertLRCLIBRecord(result, targetDuration: song.duration, enforceSyncDuration: false) {
                    return parsed
                }
            }
        }

        let normalizedTitle = LRCParser.normalizeTitle(title)
        var search = URLComponents(string: "https://lrclib.net/api/search")!
        var searchItems = [URLQueryItem(name: "track_name", value: normalizedTitle)]
        if !artist.isEmpty {
            searchItems.append(URLQueryItem(name: "artist_name", value: artist))
        }
        search.queryItems = searchItems
        guard let searchURL = search.url, let candidates = await requestLRCLIBList(searchURL), !candidates.isEmpty else {
            return nil
        }

        for candidate in candidates {
            if let synced = candidate.syncedLyrics, !synced.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
               durationMatchesForSync(candidateDuration: candidate.duration, targetDuration: song.duration),
               let parsed = LRCParser.parse(synced, source: .lrclib), parsed.synced {
                return parsed
            }
        }

        for candidate in candidates {
            if let plain = candidate.plainLyrics, !plain.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
               let parsed = LRCParser.parse(plain, source: .lrclib) {
                return Lyrics(synced: false, line: parsed.line, source: .lrclib)
            }
        }
        return nil
    }

    private func durationMatchesForSync(candidateDuration: Double?, targetDuration: Double?) -> Bool {
        guard let target = targetDuration, target > 0, let candidate = candidateDuration, candidate > 0 else {
            return true
        }
        return abs(candidate - target) <= 3.0
    }

    private func convertLRCLIBRecord(_ record: LRCLIBRecord, targetDuration: Double?, enforceSyncDuration: Bool) -> Lyrics? {
        if let synced = record.syncedLyrics, !synced.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let allowed = !enforceSyncDuration || durationMatchesForSync(candidateDuration: record.duration, targetDuration: targetDuration)
            if allowed, let parsed = LRCParser.parse(synced, source: .lrclib), parsed.synced {
                return parsed
            }
        }
        if let plain = record.plainLyrics, !plain.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           let parsed = LRCParser.parse(plain, source: .lrclib) {
            return Lyrics(synced: false, line: parsed.line, source: .lrclib)
        }
        return nil
    }

    private func requestLRCLIBSingle(_ url: URL) async -> LRCLIBRecord? {
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.setValue("Vitrola/1.0 (https://selfstream.org)", forHTTPHeaderField: "User-Agent")
        guard let (data, response) = try? await session.data(for: req),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode(LRCLIBRecord.self, from: data)
    }

    private func requestLRCLIBList(_ url: URL) async -> [LRCLIBRecord]? {
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.setValue("Vitrola/1.0 (https://selfstream.org)", forHTTPHeaderField: "User-Agent")
        guard let (data, response) = try? await session.data(for: req),
              (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return try? JSONDecoder().decode([LRCLIBRecord].self, from: data)
    }

    private func selectBest(from tracks: [Lyrics]) -> Lyrics? {
        let nonEmpty = tracks.filter { !$0.line.isEmpty }
        return nonEmpty.first { $0.synced && $0.line.contains { $0.start != nil } } ?? nonEmpty.first
    }

    private func cacheFile(songId: String, identity: String) -> URL? {
        guard let root = cacheDirectory else { return nil }
        let safeIdentity = identity.isEmpty ? "default" : identity
        let hash = SHA256.hash(data: Data(songId.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appending(path: safeIdentity, directoryHint: .isDirectory).appending(path: "\(hash).json")
    }

    private func readCache(songId: String, identity: String) -> ResolvedLyrics? {
        guard let file = cacheFile(songId: songId, identity: identity),
              let data = try? Data(contentsOf: file),
              let entry = try? JSONDecoder().decode(CacheEntry.self, from: data) else { return nil }
        let age = now().timeIntervalSince(entry.resolved.fetchedAt)
        guard age >= 0, age <= ttl else {
            try? FileManager.default.removeItem(at: file)
            return nil
        }
        return entry.resolved
    }

    private func writeCache(_ resolved: ResolvedLyrics, songId: String, identity: String) {
        guard let file = cacheFile(songId: songId, identity: identity) else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard let data = try? JSONEncoder().encode(CacheEntry(resolved: resolved)) else { return }
        try? data.write(to: file, options: .atomic)
    }
}
