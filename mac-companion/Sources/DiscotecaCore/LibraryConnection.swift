import CryptoKit
import Foundation

public enum LibraryError: LocalizedError {
    case invalidServerURL
    case missingCredentials
    case rejectedCredentials
    case unavailable
    case invalidResponse

    public var errorDescription: String? {
        switch self {
        case .invalidServerURL: "Informe uma URL HTTPS válida, sem credenciais na URL. Para o servidor deste Mac, use http://127.0.0.1 com a porta indicada."
        case .missingCredentials: "Preencha o usuário e a senha do Navidrome."
        case .rejectedCredentials: "Confira seu usuário, sua senha e a permissão da conta."
        case .unavailable: "Servidor indisponível. Confira o endereço e a conexão com o Tailscale."
        case .invalidResponse: "O servidor retornou uma resposta incompatível com OpenSubsonic."
        }
    }
}

public struct LibraryConnection: Codable, Sendable {
    public let server: URL
    public let username: String
    public let password: String
    public let paired: Bool?

    public init(server: String, username: String, password: String, paired: Bool? = nil) throws {
        guard var parts = URLComponents(string: server.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = parts.host, !host.isEmpty,
              parts.scheme?.lowercased() == "https" || (parts.scheme?.lowercased() == "http" && host == "127.0.0.1"),
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              (parts.port ?? 443) > 0, (parts.port ?? 443) <= 65_535 else {
            throw LibraryError.invalidServerURL
        }
        parts.host = host.lowercased()
        parts.scheme = parts.scheme?.lowercased()
        while parts.percentEncodedPath.hasSuffix("/") { parts.percentEncodedPath.removeLast() }
        guard let serverURL = parts.url else { throw LibraryError.invalidServerURL }

        let user = username.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !user.isEmpty, !password.isEmpty else { throw LibraryError.missingCredentials }
        if paired == true {
            guard parts.scheme == "https", parts.path == "/paired",
                  password.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil else {
                throw LibraryError.missingCredentials
            }
        }
        self.server = serverURL
        self.username = user
        self.password = password
        self.paired = paired
    }

    public var identity: String {
        let bytes = Data("\(server.absoluteString)\u{001F}\(username)".utf8)
        return SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }
}
