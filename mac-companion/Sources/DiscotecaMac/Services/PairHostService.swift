import DiscotecaCore
import Foundation
import Observation

@MainActor
@Observable
final class PairHostService {
    struct Invite: Decodable { let url: String; let expiresAt: Int }
    struct Pending: Decodable, Identifiable { let id: String; let device: String; let code: String }
    struct Device: Decodable, Identifiable { let id: String; let name: String; let createdAt: Int }
    private struct Health: Decodable { let instance: String }
    private struct Result: Decodable { let status: String }

    nonisolated static let port: Int = 4535
    static let publishCommand = "tailscale serve --bg --https=4535 4535"

    private(set) var running = false
    private(set) var restoreError: String?
    private var process: Process?
    private var setup: Launch?

    private struct Launch: Sendable {
        let python: URL
        let arguments: [String]
        let environment: [String: String]
    }

    func start(configuration: ServerConfiguration, connection: LibraryConnection) throws {
        guard !running else { return }
        guard connection.server == configuration.localURL, connection.paired != true else {
            throw PairingError.server("Conecte este Mac à biblioteca local antes de ativar o pareamento.")
        }
        try Keychain.save(connection, account: account(for: configuration))
        try launch(configuration: configuration, connection: connection)
    }

    func restore(configuration: ServerConfiguration) {
        guard !running else { return }
        do {
            guard let connection = try Keychain.read(account: account(for: configuration)) else { return }
            try launch(configuration: configuration, connection: connection)
        } catch {
            restoreError = error.localizedDescription
        }
    }

    private func account(for configuration: ServerConfiguration) -> String {
        "pair-host-" + configuration.data.lastPathComponent
    }

    private func launch(configuration: ServerConfiguration, connection: LibraryConnection) throws {
        guard let script = Bundle.main.url(forResource: "pairing", withExtension: "py"),
              let python = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"].first(where: {
                  FileManager.default.isExecutableFile(atPath: $0)
              }) else {
            throw PairingError.server("É necessário Python 3 para iniciar o serviço local de pareamento.")
        }
        let env = ["PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
                   "NAVIDROME_INTERNAL": configuration.localURL.absoluteString,
                   "DISCOTECA_PAIR_USER": connection.username, "DISCOTECA_PAIR_PASSWORD": connection.password]
        let launch = Launch(python: URL(fileURLWithPath: python),
                            arguments: [script.path, "--store", configuration.data.appending(path: "pairing.sqlite3").path],
                            environment: env)
        let child = Process()
        child.executableURL = launch.python
        child.arguments = launch.arguments + ["serve", "--port", String(Self.port), "--parent", String(ProcessInfo.processInfo.processIdentifier)]
        child.environment = launch.environment
        child.standardOutput = FileHandle.nullDevice
        child.standardError = FileHandle.nullDevice
        child.terminationHandler = { [weak self] ended in
            let id = ended.processIdentifier
            Task { @MainActor in
                guard self?.process?.processIdentifier == id else { return }
                self?.process = nil
                self?.running = false
                self?.setup = nil
                self?.restoreError = "O serviço de pareamento foi encerrado. Confira o Python e se a porta 4535 está livre."
            }
        }
        try child.run()
        restoreError = nil
        setup = launch
        process = child
        running = true
    }

    func stop() {
        if let process, process.isRunning { process.terminate() }
        process = nil
        setup = nil
        running = false
        restoreError = nil
    }

    func invite(origin: String) async throws -> Invite {
        guard let candidate = URLComponents(string: origin), candidate.scheme == "https",
              candidate.host != nil, candidate.user == nil, candidate.password == nil,
              ["", "/"].contains(candidate.path), candidate.query == nil, candidate.fragment == nil,
              let address = candidate.url else { throw PairingError.server("Informe o endereço HTTPS publicado no Tailscale.") }
        let local = URL(string: "http://127.0.0.1:\(Self.port)")!
        var localState: Health?
        for _ in 0..<8 {
            if let reply = try? await health(local) {
                localState = reply
                break
            }
            try await Task.sleep(for: .milliseconds(150))
        }
        guard let localState else {
            throw PairingError.server("O serviço de pareamento ainda não respondeu neste Mac.")
        }
        guard try await localState.instance == health(address).instance else {
            throw PairingError.server("Esse endereço HTTPS aponta para outro servidor.")
        }
        return try await run(["invite", origin, "--name", Host.current().localizedName ?? "Discoteca no Mac"])
    }

    func requests() async throws -> [Pending] { try await run(["pending"]) }
    func devices() async throws -> [Device] { try await run(["devices"]) }

    func decide(id: String, approve: Bool) async throws {
        let _: Result = try await run([approve ? "approve" : "deny", id])
    }
    func revoke(id: String) async throws { let _: Result = try await run(["revoke", id]) }

    static func tailscaleOrigin() async -> String? {
        await Task.detached {
            let candidates = ["/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]
            guard let cli = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else { return nil }
            let process = Process()
            process.executableURL = URL(fileURLWithPath: cli)
            process.arguments = ["status", "--json"]
            let output = Pipe()
            process.standardOutput = output
            process.standardError = FileHandle.nullDevice
            do {
                try process.run()
                let data = output.fileHandleForReading.readDataToEndOfFile()
                process.waitUntilExit()
                let status = try JSONSerialization.jsonObject(with: data) as? [String: Any]
                guard process.terminationStatus == 0, status?["BackendState"] as? String == "Running",
                      let owner = status?["Self"] as? [String: Any],
                      let dns = (owner["DNSName"] as? String)?.trimmingCharacters(in: CharacterSet(charactersIn: ".")),
                      dns.hasSuffix(".ts.net") else { return nil }
                return "https://\(dns):\(Self.port)"
            } catch { return nil }
        }.value
    }

    private func health(_ base: URL) async throws -> Health {
        do {
            let request = URLRequest(url: base.appending(path: "api/pair/v1/health"), timeoutInterval: 4)
            let (data, response) = try await URLSession.shared.data(for: request)
            guard let response = response as? HTTPURLResponse, response.statusCode == 200,
                  response.url?.host() == request.url?.host(),
                  response.url?.port == request.url?.port, response.url?.scheme == request.url?.scheme else {
                throw PairingError.server("Endereço de pareamento inválido.")
            }
            return try JSONDecoder().decode(Health.self, from: data)
        } catch {
            throw PairingError.server("O endereço HTTPS do Mac não respondeu. Confira a publicação em Avançado.")
        }
    }

    private func run<T: Decodable & Sendable>(_ command: [String]) async throws -> T {
        guard let setup else { throw PairingError.server("Ative o pareamento neste Mac.") }
        return try await Task.detached {
            let child = Process()
            child.executableURL = setup.python
            child.arguments = setup.arguments + command
            child.environment = setup.environment
            let output = Pipe()
            child.standardOutput = output
            child.standardError = output
            try child.run()
            let data = output.fileHandleForReading.readDataToEndOfFile()
            child.waitUntilExit()
            guard child.terminationStatus == 0 else {
                let detail = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
                throw PairingError.server(detail.isEmpty ? "Não foi possível consultar o pareamento." : String(detail.prefix(200)))
            }
            return try JSONDecoder().decode(T.self, from: data)
        }.value
    }
}
