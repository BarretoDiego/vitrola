import DiscotecaCore
import SwiftUI

/// Conexão e pareamento da biblioteca. Vive na aba "Conexão" dos Ajustes.
struct ConnectionView: View {
    @Environment(\.colorScheme) private var scheme
    let library: LibraryStore
    let router: SettingsRouter
    let setCatalog: (String) -> Void

    private var suggestedEndpoint: String? { router.suggestedEndpoint }
    private var invitedLink: URL? { router.pairingLink }

    @State private var server = ""
    @State private var username = ""
    @State private var password = ""
    @State private var link = ""
    @State private var advanced = false
    @State private var connecting: Task<Void, Never>?
    @State private var saving = false
    @State private var code: String?
    @State private var error: String?

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        VStack(alignment: .leading, spacing: 16) {
            Label("Conexão com a biblioteca", systemImage: "network")
                .font(.title2.weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            if let current = library.connection {
                HStack(spacing: 10) {
                    Label(current.server.host() ?? "Biblioteca conectada",
                          systemImage: library.isOnline ? "checkmark.circle.fill" : "externaldrive")
                        .foregroundStyle(library.isOnline ? palette.online : .secondary)
                        .help(library.isOnline ? "Biblioteca online" : "Biblioteca offline")
                    Spacer()
                    if !library.isOnline {
                        Button {
                            Task { await library.reconnectIfNeeded(silent: false) }
                        } label: {
                            if library.isReconnecting {
                                ProgressView().controlSize(.small)
                            } else {
                                Label("Reconectar agora", systemImage: "arrow.clockwise")
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                        .disabled(library.isReconnecting || library.isLoading)
                    }
                }
            } else if library.isLoading {
                Label("Abrindo a biblioteca salva…", systemImage: "externaldrive").foregroundStyle(.secondary)
            } else {
                Label("Nenhuma biblioteca conectada", systemImage: "externaldrive.badge.xmark").foregroundStyle(.secondary)
            }
            if let code {
                Text(code.prefix(3) + " " + code.suffix(3))
                    .font(.system(size: 30, weight: .bold, design: .monospaced))
                    .foregroundStyle(palette.accent)
                    .accessibilityLabel("Código de confirmação " + code.map(String.init).joined(separator: " "))
                Text(saving ? "Salvando a biblioteca…" : "Confira o código e aprove o pedido no servidor.")
                    .foregroundStyle(.secondary)
            } else if connecting != nil {
                ProgressView("Enviando pedido…").controlSize(.small)
            } else {
                Text("Cole o convite do servidor ou abra o link de pareamento neste Mac.")
                    .foregroundStyle(.secondary)
                TextField("Link de pareamento", text: $link)
                    .accessibilityLabel("Link de pareamento")
                    .textFieldStyle(.roundedBorder)
                Button("Parear com servidor", action: pair)
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(link.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || library.isLoading)
            }

            DisclosureGroup("Avançado", isExpanded: $advanced) {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Conecte manualmente com sua conta Navidrome. Se a biblioteca for remota, ative o Tailscale neste Mac.")
                        .foregroundStyle(.secondary)
                    Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 10) {
                        GridRow {
                            Text("Servidor")
                            TextField("Endereço do servidor", text: $server)
                        }
                        GridRow {
                            Text("Usuário")
                            TextField("Usuário", text: $username)
                        }
                        GridRow {
                            Text("Senha")
                            SecureField("Senha", text: $password)
                        }
                    }
                    .textFieldStyle(.roundedBorder)
                    Button("Conectar manualmente", action: manual)
                        .disabled(server.isEmpty || username.isEmpty || password.isEmpty || library.isLoading)
                }
                .padding(.top, 10)
            }
            .disabled(connecting != nil)

            if let error {
                Label(error, systemImage: "info.circle")
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                if library.connection != nil {
                    Button("Desconectar", role: .destructive) { library.disconnect() }
                        .disabled(library.isLoading || connecting != nil)
                }
                Spacer()
                if connecting != nil {
                    Button("Cancelar pareamento", role: .cancel) {
                        connecting?.cancel()
                        connecting = nil
                        code = nil
                    }
                    .disabled(saving)
                    .keyboardShortcut(.cancelAction)
                }
            }
        }
        .padding(26)
        .frame(width: 520, alignment: .topLeading)
        .onAppear { applyHints() }
        .onChange(of: invitedLink) { _, value in
            if let value, connecting == nil { link = value.absoluteString }
        }
        .onChange(of: suggestedEndpoint) { _, _ in applyHints() }
        .onDisappear { connecting?.cancel() }
    }

    private func applyHints() {
        let current = library.connection?.paired == true ? nil : library.connection
        server = suggestedEndpoint ?? current?.server.absoluteString ?? ""
        username = suggestedEndpoint == nil ? current?.username ?? "" : ""
        if suggestedEndpoint != nil { advanced = true }
        if let invitedLink { link = invitedLink.absoluteString }
    }

    private func manual() {
        Task {
            if await library.connect(server: server, username: username, password: password) {
                password = ""
                error = nil
            } else { error = library.statusMessage }
        }
    }

    private func pair() {
        guard connecting == nil else { return }
        error = nil
        connecting = Task {
            defer { if !Task.isCancelled { connecting = nil; code = nil; saving = false } }
            do {
                let invite = try PairInvite(link)
                let client = PairingClient(invite: invite)
                let claim = try await client.claim(device: Host.current().localizedName ?? "Mac")
                try Task.checkCancellation()
                code = claim.code
                let deadline = ContinuousClock.now.advanced(by: .seconds(124))
                while ContinuousClock.now < deadline {
                    try await Task.sleep(for: .milliseconds(1400))
                    let result: PairingClient.Result
                    do {
                        result = try await client.status(claim)
                    } catch PairingError.temporary {
                        continue
                    } catch let error as URLError where [.timedOut, .networkConnectionLost, .cannotConnectToHost, .notConnectedToInternet].contains(error.code) {
                        continue
                    }
                    try Task.checkCancellation()
                    if result.status == "pending" { continue }
                    if result.status == "denied" { throw PairingError.server("O servidor recusou o pedido.") }
                    guard result.status == "approved", let key = result.key else { throw PairingError.timeout }
                    saving = true
                    guard await library.connect(server: invite.origin.appending(path: "paired").absoluteString,
                                                username: "Aparelho pareado", password: key, paired: true) else {
                        throw PairingError.server(library.statusMessage ?? "Não foi possível conectar a biblioteca.")
                    }
                    setCatalog(result.catalog == true ? invite.origin.absoluteString : "")
                    await client.acknowledge(claim)
                    link = ""
                    router.pairingLink = nil
                    return
                }
                throw PairingError.timeout
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }
}
