import Foundation

public enum SignalQualityTier: String, Codable, Hashable, Sendable {
    case bitPerfect
    case enhanced
    case adaptive

    public var label: String {
        switch self {
        case .bitPerfect: "Lossless Bit-Perfect"
        case .enhanced: "Lossless Aprimorado"
        case .adaptive: "Qualidade Adaptativa"
        }
    }
}

public struct SignalNode: Identifiable, Codable, Hashable, Sendable {
    public enum Stage: String, Codable, Hashable, Sendable {
        case source
        case transport
        case processing
        case output

        public var label: String {
            switch self {
            case .source: "Fonte"
            case .transport: "Transporte"
            case .processing: "Processamento"
            case .output: "Saída"
            }
        }
    }

    public let id: String
    public let stage: Stage
    public let title: String
    public let detail: String
    public let tier: SignalQualityTier

    public init(id: String, stage: Stage, title: String, detail: String, tier: SignalQualityTier) {
        self.id = id
        self.stage = stage
        self.title = title
        self.detail = detail
        self.tier = tier
    }
}

public struct SignalPath: Hashable, Sendable {
    public let tier: SignalQualityTier
    public let badgeLabel: String
    public let summary: String
    public let isOffline: Bool
    public let nodes: [SignalNode]

    public init(
        tier: SignalQualityTier,
        badgeLabel: String,
        summary: String,
        isOffline: Bool,
        nodes: [SignalNode]
    ) {
        self.tier = tier
        self.badgeLabel = badgeLabel
        self.summary = summary
        self.isOffline = isOffline
        self.nodes = nodes
    }
}

public struct SignalPathInput: Sendable {
    public let song: Song
    public let isOffline: Bool
    public let isAdaptiveStream: Bool
    public let replayGainDb: Double?
    public let peqProfileName: String?
    public let outputDeviceName: String?
    public let outputSampleRateHz: Double?
    public let isExclusiveOutput: Bool

    public init(
        song: Song,
        isOffline: Bool = false,
        isAdaptiveStream: Bool = false,
        replayGainDb: Double? = nil,
        peqProfileName: String? = nil,
        outputDeviceName: String? = nil,
        outputSampleRateHz: Double? = nil,
        isExclusiveOutput: Bool = false
    ) {
        self.song = song
        self.isOffline = isOffline
        self.isAdaptiveStream = isAdaptiveStream
        self.replayGainDb = replayGainDb
        self.peqProfileName = peqProfileName
        self.outputDeviceName = outputDeviceName
        self.outputSampleRateHz = outputSampleRateHz
        self.isExclusiveOutput = isExclusiveOutput
    }
}

public enum SignalPathBuilder {
    private static let losslessCodecs: Set<String> = [
        "flac", "alac", "wav", "aif", "aiff", "dsf", "dff", "wv", "ape", "pcm",
    ]

    public static func build(_ input: SignalPathInput) -> SignalPath {
        let song = input.song
        let codecLower = song.suffix?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        let codecUpper = codecLower.isEmpty ? nil : codecLower.uppercased()
        let isLosslessSource = losslessCodecs.contains(codecLower)
            || (codecLower == "m4a" && (song.bitDepth ?? 0) >= 16)

        let sourceTier: SignalQualityTier = isLosslessSource ? .bitPerfect : .adaptive
        let transportTier: SignalQualityTier = input.isAdaptiveStream ? .adaptive : sourceTier

        let hasDSP = input.replayGainDb != nil || (input.peqProfileName?.isEmpty == false)
        let processingTier: SignalQualityTier = {
            if transportTier == .adaptive { return .adaptive }
            return hasDSP ? .enhanced : .bitPerfect
        }()

        let sampleRateMismatch: Bool = {
            guard !input.isExclusiveOutput,
                  let sourceRate = song.samplingRate, sourceRate > 0,
                  let outputRate = input.outputSampleRateHz, outputRate > 0 else { return false }
            return abs(outputRate - Double(sourceRate)) > 1.0
        }()

        let outputTier: SignalQualityTier = {
            if processingTier == .adaptive { return .adaptive }
            if sampleRateMismatch || processingTier == .enhanced { return .enhanced }
            return .bitPerfect
        }()

        let overallTier = worstTier([sourceTier, transportTier, processingTier, outputTier])

        let sourceNode = SignalNode(
            id: "source",
            stage: .source,
            title: formatSourceTitle(codec: codecUpper, bitDepth: song.bitDepth, samplingRate: song.samplingRate, bitRate: song.bitRate),
            detail: formatSourceDetail(song: song, isLossless: isLosslessSource),
            tier: sourceTier
        )

        let transportNode = SignalNode(
            id: "transport",
            stage: .transport,
            title: input.isOffline
                ? "Arquivo local (Offline)"
                : (input.isAdaptiveStream ? "Transcodificação adaptativa" : "Direct Play (raw)"),
            detail: input.isOffline
                ? "Reproduzido do armazenamento deste Mac sem rede"
                : (input.isAdaptiveStream ? "Stream comprimido para economizar banda" : "Arquivo original sem re-codificação"),
            tier: transportTier
        )

        let processingNode = SignalNode(
            id: "processing",
            stage: .processing,
            title: formatProcessingTitle(replayGainDb: input.replayGainDb, peqProfileName: input.peqProfileName),
            detail: formatProcessingDetail(replayGainDb: input.replayGainDb, peqProfileName: input.peqProfileName),
            tier: processingTier
        )

        let outputNode = SignalNode(
            id: "output",
            stage: .output,
            title: input.outputDeviceName ?? "Saída de áudio do macOS",
            detail: formatOutputDetail(
                sampleRateHz: input.outputSampleRateHz,
                sourceRateHz: song.samplingRate,
                mismatch: sampleRateMismatch,
                exclusive: input.isExclusiveOutput
            ),
            tier: outputTier
        )

        let badge = formatBadge(
            codec: codecUpper,
            bitDepth: song.bitDepth,
            samplingRate: song.samplingRate,
            bitRate: song.bitRate,
            isOffline: input.isOffline,
            isAdaptive: input.isAdaptiveStream
        )

        return SignalPath(
            tier: overallTier,
            badgeLabel: badge,
            summary: overallTier.label,
            isOffline: input.isOffline,
            nodes: [sourceNode, transportNode, processingNode, outputNode]
        )
    }

    private static func worstTier(_ tiers: [SignalQualityTier]) -> SignalQualityTier {
        if tiers.contains(.adaptive) { return .adaptive }
        if tiers.contains(.enhanced) { return .enhanced }
        return .bitPerfect
    }

    private static func formatRateKHz(_ hz: Int) -> String {
        let khz = Double(hz) / 1000.0
        if khz.rounded() == khz {
            return String(Int(khz))
        }
        return String(format: "%.1f", khz)
    }

    private static func formatBadge(
        codec: String?,
        bitDepth: Int?,
        samplingRate: Int?,
        bitRate: Int?,
        isOffline: Bool,
        isAdaptive: Bool
    ) -> String {
        if isAdaptive {
            return bitRate.map { "Adaptativo \($0)k" } ?? "Adaptativo"
        }
        if let codec {
            if let depth = bitDepth, depth > 0, let rate = samplingRate, rate > 0 {
                return "\(codec) \(depth)/\(formatRateKHz(rate))"
            }
            if let rate = samplingRate, rate > 0 {
                return "\(codec) \(formatRateKHz(rate))kHz"
            }
            if let bitRate, bitRate > 0 {
                return "\(codec) \(bitRate)k"
            }
            return codec
        }
        return isOffline ? "Offline" : "Áudio"
    }

    private static func formatSourceTitle(codec: String?, bitDepth: Int?, samplingRate: Int?, bitRate: Int?) -> String {
        var parts: [String] = []
        if let codec { parts.append(codec) }
        if let depth = bitDepth, depth > 0, let rate = samplingRate, rate > 0 {
            parts.append("\(depth)-bit / \(formatRateKHz(rate)) kHz")
        } else if let rate = samplingRate, rate > 0 {
            parts.append("\(formatRateKHz(rate)) kHz")
        } else if let bitRate, bitRate > 0 {
            parts.append("\(bitRate) kbps")
        }
        return parts.isEmpty ? "Áudio original" : parts.joined(separator: " ")
    }

    private static func formatSourceDetail(song: Song, isLossless: Bool) -> String {
        var parts: [String] = []
        if let channels = song.channelCount, channels > 0 {
            switch channels {
            case 1: parts.append("Mono")
            case 2: parts.append("Estéreo")
            default: parts.append("\(channels) canais")
            }
        }
        if let bitRate = song.bitRate, bitRate > 0 {
            parts.append("\(bitRate) kbps")
        }
        parts.append(isLossless ? "Sem perdas" : "Comprimido")
        return parts.joined(separator: " · ")
    }

    private static func formatProcessingTitle(replayGainDb: Double?, peqProfileName: String?) -> String {
        var active: [String] = []
        if let rg = replayGainDb {
            active.append(String(format: "ReplayGain (%+.1f dB)", rg))
        }
        if let peq = peqProfileName, !peq.isEmpty {
            active.append("PEQ \(peq)")
        }
        return active.isEmpty ? "Sem DSP (sinal intacto)" : active.joined(separator: " + ")
    }

    private static func formatProcessingDetail(replayGainDb: Double?, peqProfileName: String?) -> String {
        if replayGainDb == nil && (peqProfileName?.isEmpty ?? true) {
            return "Nenhuma alteração de volume ou equalização aplicada"
        }
        return "Processamento digital de precisão em ponto flutuante"
    }

    private static func formatOutputDetail(
        sampleRateHz: Double?,
        sourceRateHz: Int?,
        mismatch: Bool,
        exclusive: Bool
    ) -> String {
        if exclusive {
            if let rate = sampleRateHz, rate > 0 {
                return "CoreAudio Exclusive @ \(formatRateKHz(Int(rate.rounded()))) kHz"
            }
            return "CoreAudio Exclusive (Hog Mode)"
        }
        if let rate = sampleRateHz, rate > 0 {
            let rateLabel = "\(formatRateKHz(Int(rate.rounded()))) kHz"
            if mismatch, let src = sourceRateHz, src > 0 {
                return "Mixer do SO @ \(rateLabel) (re-amostrado de \(formatRateKHz(src)) kHz)"
            }
            return "CoreAudio @ \(rateLabel)"
        }
        return "CoreAudio padrão do sistema"
    }
}
