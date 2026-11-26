import CryptoKit
import Foundation

public struct PairInvite: Equatable, Hashable, Sendable {
    public let origin: URL
    public let secret: String
    public let name: String

    public init(_ raw: String) throws {
        guard var entry = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              entry.user == nil, entry.password == nil else { throw PairingError.invalidInvite }
        let scheme = entry.scheme?.lowercased()
        let native = (scheme == "discoteca" || scheme == "vitrola") && entry.host?.lowercased() == "parear"
        let origin: URLComponents?
        let values: [URLQueryItem]
        if native {
            entry.percentEncodedQuery = entry.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
            values = entry.queryItems ?? []
            origin = values.first(where: { $0.name == "server" })?.value.flatMap { URLComponents(string: $0) }
        } else {
            guard entry.scheme == "https", entry.path == "/parear", entry.query == nil else { throw PairingError.invalidInvite }
            var fragment = URLComponents()
            fragment.percentEncodedQuery = entry.percentEncodedFragment?.replacingOccurrences(of: "+", with: "%20")
            values = fragment.queryItems ?? []
            var base = entry
            base.path = ""
            base.fragment = nil
            origin = base
        }
        guard let origin, origin.scheme == "https", let host = origin.host, !host.isEmpty,
              origin.user == nil, origin.password == nil, origin.query == nil, origin.fragment == nil,
              ["", "/"].contains(origin.path), (1...65_535).contains(origin.port ?? 443),
              let base = origin.url,
              values.first(where: { $0.name == "v" })?.value == "1",
              let secret = values.first(where: { $0.name == "pair" })?.value,
              secret.range(of: #"^[a-f0-9]{32}$"#, options: .regularExpression) != nil else {
            throw PairingError.invalidInvite
        }
        self.origin = base
        self.secret = secret
        let invitationName = values.first(where: { $0.name == "name" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.name = String((invitationName.flatMap { $0.isEmpty ? nil : $0 } ?? host).prefix(64))
    }
}

public enum PairingError: LocalizedError {
    case invalidInvite, invalidCode, server(String), temporary, timeout

    public var errorDescription: String? {
        switch self {
        case .invalidInvite: "Cole o convite de pareamento exibido no servidor."
        case .invalidCode: "O código do servidor não confere."
        case .server(let message): message
        case .temporary: "Servidor indisponível. Confira o Tailscale e tente novamente."
        case .timeout: "O pedido venceu. Gere outro convite no servidor."
        }
    }
}

public struct PairingClient: Sendable {
    public struct Claim: Codable, Sendable {
        public let requestId: String
        public let code: String
    }

    public struct Result: Codable, Sendable {
        public let status: String
        public let key: String?
        public let catalog: Bool?
    }

    public let invite: PairInvite
    private let session: URLSession

    public init(invite: PairInvite) {
        self.invite = invite
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 10
        self.session = URLSession(configuration: config, delegate: PairRedirects(), delegateQueue: nil)
    }

    public static func confirmationCode(secret: String, nonce: String) -> String {
        let hex = Array(secret.utf8)
        let key = stride(from: 0, to: hex.count - 1, by: 2).compactMap { index in
            UInt8(String(decoding: hex[index...index + 1], as: UTF8.self), radix: 16)
        }
        let mac = HMAC<SHA256>.authenticationCode(for: Data(nonce.utf8), using: SymmetricKey(data: key))
        let prefix = mac.prefix(4).reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        return String(format: "%06d", prefix % 1_000_000)
    }

    public func claim(device: String) async throws -> Claim {
        let nonce = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        let response: Claim = try await request("claims", body: ["secret": invite.secret, "nonce": nonce, "device": device])
        guard response.code == Self.confirmationCode(secret: invite.secret, nonce: nonce),
              response.requestId.range(of: #"^[a-f0-9]{24}$"#, options: .regularExpression) != nil else {
            throw PairingError.invalidCode
        }
        return response
    }

    public func status(_ claim: Claim) async throws -> Result {
        try await request("claims/\(claim.requestId)")
    }

    public func acknowledge(_ claim: Claim) async {
        let _: Result? = try? await request("claims/\(claim.requestId)/ack", body: [:])
    }

    private func request<T: Decodable>(_ path: String, body: [String: String]? = nil) async throws -> T {
        var request = URLRequest(url: invite.origin.appending(path: "api/pair/v1/" + path), cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue(invite.secret, forHTTPHeaderField: "X-Pair-Secret")
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let (data, response) = try await session.data(for: request)
        if let http = response as? HTTPURLResponse, http.statusCode >= 500 { throw PairingError.temporary }
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            let message = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
            throw PairingError.server(message ?? "O servidor recusou o pareamento. Confira o endereço e o Tailscale.")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

private final class PairRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
