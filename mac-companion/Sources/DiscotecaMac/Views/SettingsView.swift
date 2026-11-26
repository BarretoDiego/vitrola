import DiscotecaCore
import SwiftUI

/// Janela de Ajustes (⌘,): tudo o que antes ficava em engrenagens e folhas espalhadas pela janela principal.
struct SettingsView: View {
    let library: LibraryStore
    let server: NavidromeHost
    let router: SettingsRouter

    @AppStorage("podcastServerAddress") private var serverAddress = ""
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.tab) {
            ConnectionView(library: library, router: router) { serverAddress = $0 }
                .tabItem { Label("Conexão", systemImage: "network") }
                .tag(SettingsTab.connection)
            PlaybackSettingsView(library: library)
                .tabItem { Label("Reprodução", systemImage: "play.circle") }
                .tag(SettingsTab.playback)
            ServerAddressSettings(suggestedAddress: PodcastClient.companionAddress(for: library.connection?.server))
                .tabItem { Label("Servidor da Discoteca", systemImage: "antenna.radiowaves.left.and.right") }
                .tag(SettingsTab.server)
            AppearanceSettingsView()
                .tabItem { Label("Aparência", systemImage: "paintpalette") }
                .tag(SettingsTab.appearance)
            ServerView(host: server, connection: library.connection) { localURL in
                router.suggestedEndpoint = localURL.absoluteString
                router.tab = .connection
            }
            .frame(width: 640, height: 560)
            .tabItem { Label("Servidor local", systemImage: "externaldrive.connected.to.line.below") }
            .tag(SettingsTab.local)
        }
        .tint(DiscotecaPalette(scheme: scheme).accent)
    }
}

/// Endereço HTTPS do servidor da Discoteca (podcasts e downloads de episódios).
struct ServerAddressSettings: View {
    let suggestedAddress: String?

    @AppStorage("podcastServerAddress") private var savedAddress = ""
    @State private var address = ""
    @State private var error: String?
    @State private var saved = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Label("Servidor da Discoteca", systemImage: "antenna.radiowaves.left.and.right")
                .font(.title2.weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            Text("Informe o endereço HTTPS da Discoteca no homelab. Os podcasts e os downloads de episódios usam esse endereço.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 6) {
                Text("Endereço").font(.callout.weight(.semibold))
                TextField("https://seu-servidor.exemplo:8475", text: $address)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Endereço da Discoteca")
                    .onChange(of: address) { _, _ in error = nil; saved = false }
                    .onSubmit(save)
            }
            if let error {
                Label(error, systemImage: "exclamationmark.circle").font(.callout).foregroundStyle(.secondary)
            } else if saved {
                Label("Endereço salvo.", systemImage: "checkmark.circle").font(.callout).foregroundStyle(.secondary)
            }
            HStack {
                if !savedAddress.isEmpty {
                    Button("Restaurar padrão") {
                        savedAddress = ""
                        address = suggestedAddress ?? ""
                    }
                }
                Spacer()
                Button("Salvar", action: save)
                    .buttonStyle(.borderedProminent)
                    .disabled(address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(26)
        .frame(width: 520, alignment: .topLeading)
        .onAppear { address = savedAddress.isEmpty ? suggestedAddress ?? "" : savedAddress }
    }

    private func save() {
        do {
            savedAddress = try PodcastClient(address: address).base.absoluteString
            address = savedAddress
            saved = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}
