import Foundation

public enum ReplayGainMode: String, Codable, CaseIterable, Hashable, Sendable {
    case off
    case track
    case album
    case auto

    public var label: String {
        switch self {
        case .off: "Desligado"
        case .track: "Faixa"
        case .album: "Álbum"
        case .auto: "Automático"
        }
    }
}

public enum ReplayGainContext: String, Codable, Hashable, Sendable {
    /// Reprodução sequencial de um álbum (sem aleatório): `.auto` prefere `albumGain`.
    case sequentialAlbum
    /// Playlist, shuffle, busca ou rádio: `.auto` prefere `trackGain`.
    case mixed
}

public struct ReplayGainResult: Equatable, Hashable, Sendable {
    public let effectiveMode: ReplayGainMode
    public let rawGainDb: Double?
    public let appliedGainDb: Double?
    public let peak: Double?
    public let linearGain: Float
    public let peakLimited: Bool

    public static let unity = ReplayGainResult(
        effectiveMode: .off,
        rawGainDb: nil,
        appliedGainDb: nil,
        peak: nil,
        linearGain: 1.0,
        peakLimited: false
    )

    public init(
        effectiveMode: ReplayGainMode,
        rawGainDb: Double?,
        appliedGainDb: Double?,
        peak: Double?,
        linearGain: Float,
        peakLimited: Bool
    ) {
        self.effectiveMode = effectiveMode
        self.rawGainDb = rawGainDb
        self.appliedGainDb = appliedGainDb
        self.peak = peak
        self.linearGain = linearGain
        self.peakLimited = peakLimited
    }
}

/// Calculadora de normalização de volume ReplayGain com modos `.off`, `.track`, `.album`, `.auto`,
/// pré-amplificação (`preampDb`) e limitador anti-clipping (`min(10^((gain+preamp)/20), peak > 0 ? 1/peak : 1)`).
public enum ReplayGainCalculator {
    public static func calculate(
        replayGain: ReplayGain?,
        mode: ReplayGainMode,
        context: ReplayGainContext = .mixed,
        preampDb: Double = 0.0,
        preventClipping: Bool = true
    ) -> ReplayGainResult {
        guard mode != .off, let rg = replayGain else {
            return .unity
        }

        let preferAlbum = mode == .album || (mode == .auto && context == .sequentialAlbum)
        let resolvedMode: ReplayGainMode
        let selectedGain: Double?
        let selectedPeak: Double?

        if preferAlbum {
            if let albumGain = rg.albumGain, albumGain.isFinite {
                resolvedMode = .album
                selectedGain = albumGain
                selectedPeak = rg.albumPeak ?? rg.trackPeak
            } else if let trackGain = rg.trackGain, trackGain.isFinite {
                resolvedMode = .track
                selectedGain = trackGain
                selectedPeak = rg.trackPeak ?? rg.albumPeak
            } else if let fallback = rg.fallbackGain ?? rg.baseGain, fallback.isFinite {
                resolvedMode = .track
                selectedGain = fallback
                selectedPeak = rg.albumPeak ?? rg.trackPeak
            } else {
                return .unity
            }
        } else {
            if let trackGain = rg.trackGain, trackGain.isFinite {
                resolvedMode = .track
                selectedGain = trackGain
                selectedPeak = rg.trackPeak ?? rg.albumPeak
            } else if let albumGain = rg.albumGain, albumGain.isFinite {
                resolvedMode = .album
                selectedGain = albumGain
                selectedPeak = rg.albumPeak ?? rg.trackPeak
            } else if let fallback = rg.fallbackGain ?? rg.baseGain, fallback.isFinite {
                resolvedMode = .track
                selectedGain = fallback
                selectedPeak = rg.trackPeak ?? rg.albumPeak
            } else {
                return .unity
            }
        }

        guard let gainDb = selectedGain else {
            return .unity
        }

        let effectivePreamp = preampDb.isFinite ? preampDb : 0.0
        let totalDb = gainDb + effectivePreamp
        let rawLinear = pow(10.0, totalDb / 20.0)

        let ceiling: Double
        if preventClipping {
            if let peak = selectedPeak, peak.isFinite, peak > 0 {
                ceiling = 1.0 / peak
            } else {
                ceiling = 1.0
            }
        } else {
            ceiling = Double.greatestFiniteMagnitude
        }

        let limited = preventClipping && rawLinear > ceiling
        let clampedLinear = max(0.0, min(rawLinear, ceiling))
        let appliedDb = clampedLinear > 0 ? 20.0 * log10(clampedLinear) : -96.0

        return ReplayGainResult(
            effectiveMode: resolvedMode,
            rawGainDb: totalDb,
            appliedGainDb: appliedDb,
            peak: selectedPeak,
            linearGain: Float(clampedLinear),
            peakLimited: limited
        )
    }

    /// Determina se a fila ativa está tocando um álbum em ordem sequencial.
    public static func inferContext(entries: [QueueEntry], currentIndex: Int?, shuffle: Bool) -> ReplayGainContext {
        guard !shuffle, let idx = currentIndex, entries.indices.contains(idx) else {
            return .mixed
        }
        guard let albumId = entries[idx].song.albumId, !albumId.isEmpty else {
            return .mixed
        }
        let sameAlbumCount = entries.filter { $0.song.albumId == albumId }.count
        return sameAlbumCount >= 2 && sameAlbumCount == entries.count ? .sequentialAlbum : .mixed
    }
}
