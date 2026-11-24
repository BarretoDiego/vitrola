import DiscotecaCore
import SwiftUI

struct ConnectionView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    let library: LibraryStore
    let suggestedEndpoint: String?
    let invitedLink: URL?
    let setCatalog: (String) -> Void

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
            Label("Conectar biblioteca", systemImage: "network")
                .font(.title2.weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            if let current = library.connection {
                Label(current.server.host() ?? "Biblioteca conectada", systemImage: library.isOnline ? "checkmark.circle.fill" : "externaldrive")
                    .foregroundStyle(.secondary)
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
                    Button("Desconectar") {
                        library.disconnect()
                        if library.connection == nil { dismiss() }
                    }
                    .disabled(library.isLoading || connecting != nil)
                }
                Spacer()
                Button(connecting == nil ? "Fechar" : "Cancelar pareamento", role: .cancel) {
                    if let connecting {
                        connecting.cancel()
                        self.connecting = nil
                        code = nil
                    } else { dismiss() }
                }
                .disabled(saving)
                .keyboardShortcut(.cancelAction)
            }
        }
        .padding(26)
        .frame(width: 496)
        .background(palette.surface)
        .onAppear {
            let current = library.connection?.paired == true ? nil : library.connection
            server = suggestedEndpoint ?? current?.server.absoluteString ?? ""
            username = suggestedEndpoint == nil ? current?.username ?? "" : ""
            advanced = suggestedEndpoint != nil
            if let invitedLink { link = invitedLink.absoluteString }
        }
        .onChange(of: invitedLink) { _, value in
            if let value, connecting == nil { link = value.absoluteString }
        }
        .onDisappear { connecting?.cancel() }
    }

    private func manual() {
        Task {
            if await library.connect(server: server, username: username, password: password) { dismiss() }
            else { error = library.statusMessage }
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
                    dismiss()
                    return
                }
                throw PairingError.timeout
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }
}
