import CryptoKit
import Foundation

public struct TranslationLanguage: Identifiable, Hashable, Codable, Sendable {
    public let code: String
    public let name: String

    public var id: String { code }

    public init(code: String, name: String) {
        self.code = code
        self.name = name
    }

    public static let presets: [TranslationLanguage] = [
        TranslationLanguage(code: "pt", name: "Português"),
        TranslationLanguage(code: "en", name: "Inglês"),
        TranslationLanguage(code: "es", name: "Espanhol"),
        TranslationLanguage(code: "ja", name: "Japonês"),
        TranslationLanguage(code: "fr", name: "Francês"),
        TranslationLanguage(code: "de", name: "Alemão"),
        TranslationLanguage(code: "it", name: "Italiano"),
    ]

    public static func displayName(for code: String) -> String {
        let normalized = normalizeCode(code)
        if let match = presets.first(where: { $0.code == normalized }) {
            return match.name
        }
        return Locale(identifier: "pt_BR").localizedString(forLanguageCode: normalized)?.capitalized ?? code.uppercased()
    }

    public static func normalizeCode(_ code: String) -> String {
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let base = trimmed.split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map(String.init) ?? trimmed
        switch base {
        case "por": return "pt"
        case "eng": return "en"
        case "spa": return "es"
        case "jpn": return "ja"
        case "fra", "fre": return "fr"
        case "deu", "ger": return "de"
        case "ita": return "it"
        default: return base
        }
    }
}

public struct TranslatedLyrics: Codable, Hashable, Sendable {
    public enum Provider: String, Codable, Hashable, Sendable {
        case openSubsonic
        case ollama
    }

    public let songId: String
    public let targetLang: String
    public let lines: [String]
    public let provider: Provider
    public let createdAt: Date

    public init(
        songId: String,
        targetLang: String,
        lines: [String],
        provider: Provider,
        createdAt: Date = Date()
    ) {
        self.songId = songId
        self.targetLang = targetLang
        self.lines = lines
        self.provider = provider
        self.createdAt = createdAt
    }
}

public struct OllamaTranslationConfig: Codable, Hashable, Sendable {
    public var endpoint: String
    public var model: String

    public init(endpoint: String = "", model: String = "llama3.2") {
        self.endpoint = endpoint
        self.model = model
    }

    public var isConfigured: Bool {
        !endpoint.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

public enum LyricsTranslationError: LocalizedError, Equatable, Sendable {
    case emptyLyrics
    case ollamaNotConfigured
    case invalidEndpoint
    case networkFailed
    case invalidResponse

    public var errorDescription: String? {
        switch self {
        case .emptyLyrics:
            "Não há versos para traduzir."
        case .ollamaNotConfigured:
            "Nenhuma faixa nesse idioma na biblioteca. Configure um endpoint Ollama em Ajustes para traduzir sob demanda."
        case .invalidEndpoint:
            "O endereço do Ollama configurado em Ajustes não é uma URL válida."
        case .networkFailed:
            "Não foi possível conectar ao servidor Ollama."
        case .invalidResponse:
            "O servidor Ollama retornou uma resposta inesperada."
        }
    }
}

/// Tradução linha-a-linha de letras:
/// 1. Detecta automaticamente faixas `structuredLyrics` em outros idiomas (`lang`) retornadas por OpenSubsonic.
/// 2. Fallback opcional sob demanda via endpoint Ollama (`/api/chat` ou `/api/generate`) configurado pelo usuário.
/// 3. Cacheia traduções em disco por `(songId, targetLang)`.
public actor LyricsTranslator {
    private struct OllamaChatRequest: Encodable {
        struct Message: Encodable {
            let role: String
            let content: String
        }
        let model: String
        let stream: Bool
        let messages: [Message]
    }

    private struct OllamaChatResponse: Decodable {
        struct Message: Decodable {
            let content: String?
        }
        let message: Message?
        let response: String?
    }

    private struct OllamaGenerateRequest: Encodable {
        let model: String
        let prompt: String
        let stream: Bool
    }

    private let session: URLSession
    private let cacheDirectory: URL?
    private let now: @Sendable () -> Date

    public init(
        session: URLSession? = nil,
        cacheDirectory: URL? = nil,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        if let session {
            self.session = session
        } else {
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = 45
            config.timeoutIntervalForResource = 90
            config.urlCache = nil
            self.session = URLSession(configuration: config)
        }
        self.cacheDirectory = cacheDirectory ?? URL.cachesDirectory.appending(path: "Discoteca/LyricsTranslations", directoryHint: .isDirectory)
        self.now = now
    }

    /// Idiomas extras já presentes nas faixas `structuredLyrics` do OpenSubsonic.
    public static func availableEmbeddedLanguages(in resolved: ResolvedLyrics) -> [String] {
        let primaryLang = resolved.primary.lang.map(TranslationLanguage.normalizeCode)
        var seen: Set<String> = []
        var result: [String] = []
        for track in resolved.tracks where !track.line.isEmpty {
            guard let raw = track.lang, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            let code = TranslationLanguage.normalizeCode(raw)
            guard !code.isEmpty, code != primaryLang, seen.insert(code).inserted else { continue }
            result.append(code)
        }
        return result
    }

    /// Encontra uma faixa `structuredLyrics` no idioma solicitado (`lang`).
    public static func detectEmbeddedTrack(in resolved: ResolvedLyrics, targetLang: String) -> Lyrics? {
        let wanted = TranslationLanguage.normalizeCode(targetLang)
        guard !wanted.isEmpty else { return nil }
        let candidates = resolved.tracks.filter { track in
            guard !track.line.isEmpty, let raw = track.lang else { return false }
            return TranslationLanguage.normalizeCode(raw) == wanted && track != resolved.primary
        }
        return candidates.first { $0.synced } ?? candidates.first
    }

    /// Alinha linha-a-linha uma faixa de tradução à letra principal (por timestamp quando sincronizada, senão por índice).
    public static func align(primary: Lyrics, translation: Lyrics) -> [String] {
        guard !primary.line.isEmpty else { return [] }
        if primary.line.count == translation.line.count,
           (!primary.synced || !translation.synced) {
            return translation.line.map(\.value)
        }
        if primary.synced && translation.synced {
            let timedTargets = translation.line.compactMap { line -> (Double, String)? in
                guard let start = line.start else { return nil }
                return (start, line.value)
            }
            if !timedTargets.isEmpty {
                return primary.line.enumerated().map { index, line in
                    guard let start = line.start else {
                        return translation.line.indices.contains(index) ? translation.line[index].value : ""
                    }
                    var bestText = ""
                    var bestDelta = Double.greatestFiniteMagnitude
                    for (tStart, tValue) in timedTargets {
                        let delta = abs(tStart - start)
                        if delta < bestDelta {
                            bestDelta = delta
                            bestText = tValue
                        }
                    }
                    return bestDelta <= 2500 ? bestText : ""
                }
            }
        }
        return primary.line.indices.map { idx in
            translation.line.indices.contains(idx) ? translation.line[idx].value : ""
        }
    }

    public func translate(
        song: Song,
        resolved: ResolvedLyrics,
        targetLang: String,
        ollama: OllamaTranslationConfig? = nil,
        ignoreCache: Bool = false
    ) async throws -> TranslatedLyrics {
        let primary = resolved.primary
        guard !primary.line.isEmpty else { throw LyricsTranslationError.emptyLyrics }

        let normalizedLang = TranslationLanguage.normalizeCode(targetLang)

        // 1. Faixa multilíngue embutida do OpenSubsonic (`structuredLyrics` com `lang` distinto)
        if let embedded = Self.detectEmbeddedTrack(in: resolved, targetLang: normalizedLang) {
            let aligned = Self.align(primary: primary, translation: embedded)
            return TranslatedLyrics(
                songId: song.id,
                targetLang: normalizedLang,
                lines: aligned,
                provider: .openSubsonic,
                createdAt: now()
            )
        }

        // 2. Cache em disco por (songId, targetLang)
        if !ignoreCache, let cached = readCache(songId: song.id, targetLang: normalizedLang),
           cached.lines.count == primary.line.count {
            return cached
        }

        // 3. Fallback opcional via Ollama local/homelab
        guard let ollama, ollama.isConfigured else {
            throw LyricsTranslationError.ollamaNotConfigured
        }

        let translatedLines = try await requestOllama(
            lines: primary.line.map(\.value),
            targetLang: normalizedLang,
            config: ollama
        )
        let result = TranslatedLyrics(
            songId: song.id,
            targetLang: normalizedLang,
            lines: translatedLines,
            provider: .ollama,
            createdAt: now()
        )
        writeCache(result)
        return result
    }

    public func cachedTranslation(songId: String, targetLang: String) -> TranslatedLyrics? {
        readCache(songId: songId, targetLang: TranslationLanguage.normalizeCode(targetLang))
    }

    public func invalidateCache(songId: String, targetLang: String) {
        guard let file = cacheFile(songId: songId, targetLang: TranslationLanguage.normalizeCode(targetLang)) else { return }
        try? FileManager.default.removeItem(at: file)
    }

    private func requestOllama(
        lines: [String],
        targetLang: String,
        config: OllamaTranslationConfig
    ) async throws -> [String] {
        let rawEndpoint = config.endpoint.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var baseURL = URL(string: rawEndpoint),
              let scheme = baseURL.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              baseURL.host != nil else {
            throw LyricsTranslationError.invalidEndpoint
        }

        let path = baseURL.path.lowercased()
        let isGenerate = path.hasSuffix("/api/generate")
        if !path.hasSuffix("/api/chat") && !isGenerate {
            baseURL = baseURL.appending(path: "api/chat")
        }

        let languageName = TranslationLanguage.displayName(for: targetLang)
        let numberedInput = lines.enumerated().map { "\($0.offset + 1)| \($0.element)" }.joined(separator: "\n")
        let systemPrompt = """
        Translate the following song lyrics line by line into \(languageName) (\(targetLang)).
        Keep the exact same number of lines (\(lines.count)).
        Format each output line strictly as `<number>| <translated line>` with no extra commentary or markdown.
        """

        let modelName = config.model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "llama3.2" : config.model.trimmingCharacters(in: .whitespacesAndNewlines)
        var req = URLRequest(url: baseURL)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if isGenerate {
            let payload = OllamaGenerateRequest(
                model: modelName,
                prompt: "\(systemPrompt)\n\n\(numberedInput)",
                stream: false
            )
            req.httpBody = try JSONEncoder().encode(payload)
        } else {
            let payload = OllamaChatRequest(
                model: modelName,
                stream: false,
                messages: [
                    .init(role: "system", content: systemPrompt),
                    .init(role: "user", content: numberedInput),
                ]
            )
            req.httpBody = try JSONEncoder().encode(payload)
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: req)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw LyricsTranslationError.networkFailed
        }

        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let decoded = try? JSONDecoder().decode(OllamaChatResponse.self, from: data) else {
            throw LyricsTranslationError.invalidResponse
        }
        let rawContent = (decoded.message?.content ?? decoded.response ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !rawContent.isEmpty else { throw LyricsTranslationError.invalidResponse }

        return Self.parseTranslatedLines(rawContent, expectedCount: lines.count)
    }

    /// Faz parse tolerante de respostas numeradas (`1| ...`), JSON array ou linhas simples.
    public static func parseTranslatedLines(_ raw: String, expectedCount: Int) -> [String] {
        guard expectedCount > 0 else { return [] }

        // 1. Tenta JSON array de strings
        if let jsonData = raw.data(using: .utf8),
           let array = try? JSONDecoder().decode([String].self, from: jsonData),
           !array.isEmpty {
            return padOrTrim(array.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }, count: expectedCount)
        }

        let rawLines = raw
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.hasPrefix("```") }

        // 2. Tenta formato numerado `<N>| <texto>` ou `<N>. <texto>`
        var byIndex: [Int: String] = [:]
        let numberedPattern = /^(\d{1,4})\s*[|:\.)]\s*(.*)$/
        for line in rawLines {
            if let match = line.firstMatch(of: numberedPattern),
               let number = Int(match.1),
               number >= 1, number <= expectedCount {
                byIndex[number - 1] = String(match.2).trimmingCharacters(in: .whitespaces)
            }
        }
        if !byIndex.isEmpty {
            return (0..<expectedCount).map { byIndex[$0] ?? "" }
        }

        // 3. Fallback direto linha a linha
        return padOrTrim(rawLines, count: expectedCount)
    }

    private static func padOrTrim(_ lines: [String], count: Int) -> [String] {
        if lines.count == count { return lines }
        if lines.count > count { return Array(lines.prefix(count)) }
        return lines + Array(repeating: "", count: count - lines.count)
    }

    private func cacheFile(songId: String, targetLang: String) -> URL? {
        guard let root = cacheDirectory else { return nil }
        let key = "\(songId)\u{001F}\(targetLang)"
        let hash = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return root.appending(path: "\(hash).json")
    }

    private func readCache(songId: String, targetLang: String) -> TranslatedLyrics? {
        guard let file = cacheFile(songId: songId, targetLang: targetLang),
              let data = try? Data(contentsOf: file),
              let decoded = try? JSONDecoder().decode(TranslatedLyrics.self, from: data) else {
            return nil
        }
        return decoded
    }

    private func writeCache(_ translation: TranslatedLyrics) {
        guard let file = cacheFile(songId: translation.songId, targetLang: translation.targetLang) else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard let data = try? JSONEncoder().encode(translation) else { return }
        try? data.write(to: file, options: .atomic)
    }
}
