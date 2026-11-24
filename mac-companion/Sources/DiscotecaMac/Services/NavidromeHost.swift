import DiscotecaCore
import Foundation
import Observation

@MainActor
@Observable
final class NavidromeHost {
    enum Status: Equatable {
        case stopped
        case starting
        case running
        case stopping
        case failed(String)
    }

    let pairing = PairHostService()
    var status: Status = .stopped
    private(set) var config: ServerConfiguration?
    private var process: Process?
    private var readiness: Task<Void, Never>?

    static var installedBinary: URL? {
        ["/opt/homebrew/bin/navidrome", "/usr/local/bin/navidrome"].first {
            FileManager.default.isExecutableFile(atPath: $0)
        }.map { URL(fileURLWithPath: $0) }
    }

    func start(binary: URL, music: URL) {
        guard process == nil, status != .starting, status != .stopping else { return }
        guard FileManager.default.isExecutableFile(atPath: binary.path),
              (try? music.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true else {
            status = .failed("Escolha o executável Navidrome e uma pasta de músicas acessível.")
            return
        }

        let root = URL.applicationSupportDirectory.appending(path: "Discoteca/Servidor", directoryHint: .isDirectory)
        let configuration = ServerConfiguration(root: root, music: music)
        config = configuration
        status = .starting

        readiness = Task { [self] in
            let endpoint = configuration.localURL.appending(path: "ping")
            if await portResponds(to: endpoint), !Task.isCancelled {
                status = .failed("A porta 4534 já está em uso. Encerre o outro serviço e tente novamente.")
                return
            }
            guard !Task.isCancelled else { return }
            let child = Process()
            do {
                try FileManager.default.createDirectory(at: configuration.data, withIntermediateDirectories: true,
                                                        attributes: [.posixPermissions: 0o700])
                child.executableURL = binary
                child.currentDirectoryURL = configuration.data
                child.environment = configuration.environment
                child.standardOutput = FileHandle.nullDevice
                child.standardError = FileHandle.nullDevice
                child.terminationHandler = { [weak self] ended in
                    let exit = ended.terminationStatus
                    Task { @MainActor in self?.didExit(ended, code: exit) }
                }
                try child.run()
                process = child
            } catch {
                status = .failed("Não foi possível iniciar o Navidrome. Confira a versão do binário e a pasta selecionada.")
                return
            }
            for _ in 0..<30 {
                guard !Task.isCancelled, child.isRunning else { return }
                if await portResponds(to: endpoint, expectedHeartbeat: true) {
                    guard !Task.isCancelled, child.isRunning else { return }
                    status = .running
                    pairing.restore(configuration: configuration)
                    return
                }
                try? await Task.sleep(for: .seconds(1))
            }
            if !Task.isCancelled, child.isRunning {
                status = .failed("O Navidrome não respondeu durante a inicialização.")
                child.terminate()
            }
        }
    }

    func stop() {
        pairing.stop()
        readiness?.cancel()
        guard let process, process.isRunning else {
            status = .stopped
            return
        }
        status = .stopping
        process.terminate()
    }

    private func didExit(_ ended: Process, code: Int32) {
        guard process === ended else { return }
        pairing.stop()
        process = nil
        if status == .stopping {
            status = .stopped
        } else if case .failed = status {
            return
        } else {
            status = .failed("O servidor local foi encerrado (código \(code)).")
        }
    }

    private func portResponds(to endpoint: URL, expectedHeartbeat: Bool = false) async -> Bool {
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1)
        request.setValue("text/plain", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse else { return false }
        if !expectedHeartbeat { return true }
        return http.statusCode == 200 && String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) == "."
    }
}
