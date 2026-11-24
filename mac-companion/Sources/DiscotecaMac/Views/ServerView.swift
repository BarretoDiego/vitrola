import AppKit
import DiscotecaCore
import SwiftUI
import UniformTypeIdentifiers

struct ServerView: View {
    let host: NavidromeHost
    let connection: LibraryConnection?
    let useLocal: (URL) -> Void
    @AppStorage("serverBinaryPath") private var binaryPath = ""
    @AppStorage("serverMusicPath") private var musicPath = ""
    @State private var choosingBinary = false
    @State private var choosingFolder = false
    @State private var advanced = false
    @Environment(\.colorScheme) private var scheme

    private var binary: URL? {
        binaryPath.isEmpty ? NavidromeHost.installedBinary : URL(fileURLWithPath: binaryPath)
    }

    private var music: URL? {
        musicPath.isEmpty ? nil : URL(fileURLWithPath: musicPath, isDirectory: true)
    }

    private var isActive: Bool {
        [.starting, .running, .stopping].contains(host.status)
    }

    private var status: (title: String, icon: String, color: Color) {
        switch host.status {
        case .stopped: ("Desligado", "pause.circle", .secondary)
        case .starting: ("Iniciando…", "clock", .orange)
        case .running: ("Em execução neste Mac", "checkmark.circle.fill", .green)
        case .stopping: ("Encerrando…", "clock", .orange)
        case .failed: ("Ação necessária", "exclamationmark.circle", .orange)
        }
    }

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .center, spacing: 13) {
                    Image(systemName: "externaldrive.connected.to.line.below")
                        .font(.title)
                        .foregroundStyle(palette.accent)
                        .frame(width: 54, height: 54)
                        .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 13))
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Sua biblioteca neste Mac")
                            .font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
                        Label(status.title, systemImage: status.icon)
                            .font(.callout).foregroundStyle(status.color)
                    }
                    Spacer()
                }

                VStack(alignment: .leading, spacing: 14) {
                    pickerRow("Pasta de músicas", value: music?.path, placeholder: "Escolha a pasta que deseja servir.") {
                        choosingFolder = true
                    }
                }
                .padding(16)
                .discotecaPanel(palette)

                if case let .failed(message) = host.status {
                    Label(message, systemImage: "exclamationmark.circle")
                        .font(.callout).foregroundStyle(.secondary)
                }

                HStack(spacing: 10) {
                    if isActive {
                        Button("Encerrar servidor") { host.stop() }
                            .disabled(host.status == .stopping)
                    } else {
                        Button("Iniciar servidor") {
                            if let binary, let music { host.start(binary: binary, music: music) }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(binary == nil || music == nil)
                    }

                }
                if binary == nil && !advanced {
                    Button("Localizar Navidrome") { advanced = true }
                        .buttonStyle(.link)
                }

                if host.status == .running, let configuration = host.config {
                    PairHostView(pairing: host.pairing, configuration: configuration, connection: connection) {
                        useLocal(configuration.localURL)
                    }
                    .padding(16)
                    .discotecaPanel(palette)
                }

                DisclosureGroup("Avançado", isExpanded: $advanced) {
                    VStack(alignment: .leading, spacing: 12) {
                        pickerRow("Executável Navidrome", value: binary?.path, placeholder: "Selecione o binário instalado.") {
                            choosingBinary = true
                        }
                        if let configuration = host.config, host.status == .running {
                            Button("Configurar contas Navidrome") { NSWorkspace.shared.open(configuration.localURL) }
                            Text(configuration.serveCommand).monospaced().textSelection(.enabled)
                                .help("Comando para a conexão manual pela Tailscale")
                        }
                    }
                    .padding(.top, 10)
                }
                .padding(16)
                .discotecaPanel(palette)
            }
            .frame(maxWidth: 660, alignment: .leading)
            .padding(27)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .fileImporter(isPresented: $choosingBinary, allowedContentTypes: [.unixExecutable, .data]) { result in
            if case let .success(url) = result { binaryPath = url.path }
        }
        .fileImporter(isPresented: $choosingFolder, allowedContentTypes: [.folder]) { result in
            if case let .success(url) = result { musicPath = url.path }
        }
    }

    private func pickerRow(_ title: String, value: String?, placeholder: String, choose: @escaping () -> Void) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.callout.weight(.medium))
                Text(value ?? placeholder)
                    .font(.caption).foregroundStyle(.secondary)
                    .lineLimit(1).truncationMode(.middle).help(value ?? placeholder)
            }
            Spacer()
            Button("Escolher…", action: choose)
                .accessibilityLabel("Escolher \(title.lowercased())")
                .disabled(isActive)
        }
    }
}
