import Foundation

/// Convite de pareamento v2 do SelfStream Hub (`vitrola://pair?v=2&name=...&pair=<32hex>&url=<https>&fp=<sha256?>`).
public struct PairLink: Equatable, Hashable, Sendable {
    public let version: Int
    public let name: String
    public let secret: String
    public let urls: [URL]
    public let fingerprint: String?
    public let rawURL: URL

    public init(
        version: Int,
        name: String,
        secret: String,
        urls: [URL],
        fingerprint: String?,
        rawURL: URL
    ) {
        self.version = version
        self.name = name
        self.secret = secret
        self.urls = urls
        self.fingerprint = fingerprint
        self.rawURL = rawURL
    }
}

/// Parser unificado de deep links aceitando os esquemas `vitrola://` e o legado `discoteca://`:
/// - `vitrola://album/<id>` / `discoteca://album/<id>`
/// - `vitrola://artist/<id>` / `discoteca://artist/<id>`
/// - `vitrola://search?q=<termo>` (com `&autoplay=1` opcional)
/// - `vitrola://pair?v=2...` (contrato SelfStream Hub / Lobby)
/// - `discoteca://parear?v=1...` / `vitrola://parear?v=1...` / `https://.../parear#v=1...` (legado)
public enum DeepLink: Equatable, Hashable, Sendable {
    case album(id: String)
    case artist(id: String)
    case search(query: String, autoplay: Bool)
    case pair(PairLink)
    case legacyPair(PairInvite)

    public static let supportedSchemes: Set<String> = ["vitrola", "discoteca"]

    public static func parse(_ raw: String) -> DeepLink? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed) else { return nil }
        return parse(url)
    }

    public static func parse(_ url: URL) -> DeepLink? {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let scheme = components.scheme?.lowercased() else {
            return nil
        }

        if scheme == "https" {
            if let invite = try? PairInvite(url.absoluteString) {
                return .legacyPair(invite)
            }
            return nil
        }

        guard supportedSchemes.contains(scheme) else { return nil }
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        let host = components.host?.lowercased() ?? ""
        let pathParts = components.path
            .split(separator: "/")
            .map { String($0).removingPercentEncoding ?? String($0) }
            .filter { !$0.isEmpty }
        let queryItems = components.queryItems ?? []

        switch host {
        case "album":
            let id = pathParts.first ?? queryItems.first(where: { $0.name == "id" })?.value
            guard let id, !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            return .album(id: id)

        case "artist":
            let id = pathParts.first ?? queryItems.first(where: { $0.name == "id" })?.value
            guard let id, !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            return .artist(id: id)

        case "search":
            let rawQuery = queryItems.first(where: { $0.name == "q" || $0.name == "query" })?.value
                ?? pathParts.first
            guard let rawQuery else { return nil }
            let trimmed = rawQuery.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return nil }
            let autoRaw = queryItems.first(where: { $0.name == "autoplay" })?.value?.lowercased()
            let autoplay = autoRaw == "1" || autoRaw == "true"
            return .search(query: trimmed, autoplay: autoplay)

        case "pair":
            if let v2 = parsePairV2(url: url, queryItems: queryItems) {
                return .pair(v2)
            }
            if let legacy = try? PairInvite(url.absoluteString) {
                return .legacyPair(legacy)
            }
            return nil

        case "parear":
            if let legacy = try? PairInvite(url.absoluteString) {
                return .legacyPair(legacy)
            }
            return nil

        default:
            return nil
        }
    }

    private static func parsePairV2(url: URL, queryItems: [URLQueryItem]) -> PairLink? {
        guard let versionRaw = queryItems.first(where: { $0.name == "v" })?.value,
              let version = Int(versionRaw),
              version == 2 else {
            return nil
        }
        guard let secret = queryItems.first(where: { $0.name == "pair" })?.value,
              secret.range(of: #"^[a-fA-F0-9]{32}$"#, options: .regularExpression) != nil else {
            return nil
        }

        let rawURLStrings = queryItems.filter { $0.name == "url" || $0.name == "server" }.compactMap(\.value)
        let validURLs: [URL] = rawURLStrings.compactMap { candidate in
            guard let parts = URLComponents(string: candidate.trimmingCharacters(in: .whitespacesAndNewlines)),
                  parts.scheme?.lowercased() == "https",
                  let host = parts.host, !host.isEmpty,
                  parts.user == nil, parts.password == nil,
                  (1...65_535).contains(parts.port ?? 443) else {
                return nil
            }
            return parts.url
        }
        guard !validURLs.isEmpty else { return nil }

        let fpRaw = queryItems.first(where: { $0.name == "fp" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let fpRaw, !fpRaw.isEmpty {
            guard fpRaw.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil else {
                return nil
            }
        }
        let fingerprint = (fpRaw?.isEmpty == false) ? fpRaw : nil

        let rawName = queryItems.first(where: { $0.name == "name" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallbackHost = validURLs[0].host ?? "Servidor"
        let name = String(((rawName?.isEmpty == false) ? rawName! : fallbackHost).prefix(64))

        return PairLink(
            version: version,
            name: name,
            secret: secret.lowercased(),
            urls: validURLs,
            fingerprint: fingerprint,
            rawURL: url
        )
    }
}
