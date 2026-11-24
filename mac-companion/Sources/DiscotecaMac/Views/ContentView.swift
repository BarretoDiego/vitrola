import DiscotecaCore
import SwiftUI

struct ContentView: View {
    private enum Destination: String, CaseIterable {
        case overview = "Visão geral"
        case library = "Biblioteca"
        case podcasts = "Podcasts"
        case downloads = "Downloads"
        case server = "Servidor local"

        var icon: String {
            switch self {
            case .overview: "waveform"
            case .library: "music.note.list"
            case .podcasts: "mic"
            case .downloads: "arrow.down"
            case .server: "externaldrive.connected.to.line.below"
            }
        }

        var shortcut: KeyEquivalent {
            switch self {
            case .overview: "1"
            case .library: "2"
            case .podcasts: "3"
            case .downloads: "4"
            case .server: "5"
            }
        }
    }

    let library: LibraryStore
    let server: NavidromeHost
    @State private var podcasts = PodcastStore()
    @State private var destination: Destination = .overview
    @State private var showConnection = false
    @State private var showPodcastConnection = false
    @AppStorage("podcastServerAddress") private var podcastServerAddress = ""
    @AppStorage("discoteca.scenery") private var scenery = Scenery.horizonte
    @State private var suggestedEndpoint: String?
    @State private var pairingLink: URL?
    @State private var showLyrics = false
    @State private var search = ""
    @State private var selectedAlbum: Song?
    @State private var catalogSection = CatalogSection.tracks
    @State private var refreshCatalog = 0
    @FocusState private var searchFocused: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var suggestedPodcastAddress: String? { PodcastClient.companionAddress(for: library.connection?.server) }
    private var podcastAddress: String? { podcastServerAddress.isEmpty ? suggestedPodcastAddress : podcastServerAddress }
    private var searchTitle: String { destination == .podcasts ? "Buscar episódio ou programa" : "Faixa, artista ou álbum" }
    private var isRefreshing: Bool { destination == .podcasts ? podcasts.isLoading : library.isLoading }
    private var canRefresh: Bool {
        switch destination {
        case .podcasts: podcastAddress != nil
        case .library: podcastAddress != nil || library.connection != nil
        default: library.connection != nil
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            topBar
                .padding(.horizontal, 23)
                .padding(.top, 8)
                .padding(.bottom, 13)

            HStack(alignment: .top, spacing: 14) {
                screen
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                if showLyrics {
                    LyricsView(library: library, close: { showLyrics = false })
                        .frame(width: 272)
                        .clipShape(RoundedRectangle(cornerRadius: 21))
                        .overlay(RoundedRectangle(cornerRadius: 21).strokeBorder(palette.border).allowsHitTesting(false))
                        .padding(.trailing, 23)
                        .transition(.opacity.combined(with: .offset(x: 12)))
                }
            }
            .animation(reduceMotion ? nil : .easeInOut(duration: 0.23), value: showLyrics)

            PlayerBar(library: library, showLyrics: $showLyrics)
            dock
                .padding(.horizontal, 23)
                .padding(.bottom, 13)
        }
        .background {
            ZStack {
                palette.canvas
                RadialGradient(colors: [palette.accentSoft, .clear], center: .topTrailing,
                               startRadius: 25, endRadius: 720)
                RadialGradient(colors: [palette.ambient, .clear], center: .bottomLeading,
                               startRadius: 0, endRadius: 410)
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
        }
        .sheet(isPresented: $showConnection, onDismiss: { suggestedEndpoint = nil; pairingLink = nil }) {
            ConnectionView(library: library, suggestedEndpoint: suggestedEndpoint, invitedLink: pairingLink) {
                podcastServerAddress = $0
            }
        }
        .onOpenURL { url in
            guard (try? PairInvite(url.absoluteString)) != nil else { return }
            pairingLink = url
            showConnection = true
        }
        .sheet(isPresented: $showPodcastConnection) {
            PodcastConnectionView(savedAddress: $podcastServerAddress, suggestedAddress: suggestedPodcastAddress)
        }
        .tint(palette.accent)
        .onChange(of: library.connection?.identity) { _, _ in selectedAlbum = nil }
        .onChange(of: library.current == nil) { _, noTrack in
            if noTrack { showLyrics = false }
        }
        .onChange(of: library.isPodcast) { _, isPodcast in
            if isPodcast { showLyrics = false }
        }
    }

    private var topBar: some View {
        HStack(spacing: 12) {
            HStack(spacing: 7) {
                DiscotecaMark(color: palette.accent)
                Text("Discoteca").font(.system(size: 17, weight: .bold)).tracking(-0.45)
            }
            .accessibilityElement(children: .combine)
            Button {
                showConnection = true
            } label: {
                HStack(spacing: 7) {
                    Circle().fill(library.isOnline ? palette.online : palette.accent.opacity(0.64))
                        .frame(width: 6, height: 6).accessibilityHidden(true)
                    Text(library.connection?.server.host ?? "Conectar biblioteca")
                        .font(.callout.weight(.semibold))
                        .lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down").font(.system(size: 8, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 11)
                .frame(height: 33)
                .background(palette.glass, in: Capsule())
                .overlay(Capsule().strokeBorder(palette.border))
            }
            .buttonStyle(DiscotecaPressStyle())
            .accessibilityLabel(library.connection == nil ? "Conectar biblioteca" : "Conexão da biblioteca")
            .accessibilityValue(library.isOnline ? "Online" : "Offline")
            .help(library.connection?.server.absoluteString ?? "Configurar a conexão")
            .frame(maxWidth: 235, alignment: .leading)

            Spacer(minLength: 14)
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(palette.accent)
                TextField(searchTitle, text: $search)
                    .textFieldStyle(.plain)
                    .focused($searchFocused)
                    .accessibilityLabel(searchTitle)
                    .onChange(of: search) { _, term in
                        if !term.isEmpty, destination != .podcasts, destination != .library {
                            destination = .library
                            selectedAlbum = nil
                        }
                    }
                    .onSubmit {
                        if destination != .podcasts { destination = .library }
                    }
                if !search.isEmpty {
                    Button("Limpar busca", systemImage: "xmark.circle.fill") { search = "" }
                        .labelStyle(.iconOnly)
                        .buttonStyle(.plain)
                }
            }
            .font(.callout)
            .padding(.horizontal, 12)
            .frame(width: 228)
            .frame(height: 35)
            .background(palette.glass, in: Capsule())
            .overlay(Capsule().strokeBorder(searchFocused ? palette.accent : palette.border).allowsHitTesting(false))
            .background(alignment: .leading) {
                Button("Buscar") { searchFocused = true }
                    .keyboardShortcut("f", modifiers: .command)
                    .frame(width: 0, height: 0)
                    .opacity(0)
                    .accessibilityHidden(true)
            }
            SettingsLink {
                Label("Ajustes de aparência", systemImage: "gearshape")
                    .labelStyle(.iconOnly)
                    .foregroundStyle(palette.accent)
                    .frame(width: 35, height: 35)
                    .background(palette.glass, in: Circle())
                    .overlay(Circle().strokeBorder(palette.border).allowsHitTesting(false))
            }
            .buttonStyle(DiscotecaPressStyle())
            .accessibilityLabel("Ajustes de aparência")
            .help("Ajustes de aparência")
            refreshButton
        }
    }

    @ViewBuilder private var screen: some View {
        switch destination {
        case .overview:
            LibraryHeader(library: library, scenery: scenery, connect: { showConnection = true },
                          browse: { navigate(.library) }, downloads: { navigate(.downloads) },
                          podcasts: { navigate(.podcasts) },
                          openAlbum: { song in
                              navigate(.library)
                              catalogSection = .tracks
                              selectedAlbum = song
                          })
        case .library:
            CatalogLibrary(library: library, address: podcastAddress, search: $search, refreshID: refreshCatalog,
                           configure: { showPodcastConnection = true }, connectMusic: { showConnection = true },
                           selectedLocalAlbum: $selectedAlbum, section: $catalogSection)
        case .downloads:
            TrackLibrary(library: library, onlyDownloads: true, connect: { showConnection = true },
                         search: "", selectedAlbum: $selectedAlbum)
        case .podcasts:
            PodcastLibrary(store: podcasts, library: library, address: podcastAddress, search: search,
                           configure: { showPodcastConnection = true })
                .padding(.leading, 23)
                .padding(.trailing, showLyrics ? 0 : 23)
        case .server:
            ServerView(host: server, connection: library.connection) { localURL in
                suggestedEndpoint = localURL.absoluteString
                showConnection = true
            }
        }
    }

    private var dock: some View {
        HStack(spacing: 4) {
            ForEach(Destination.allCases, id: \.self) { item in
                let selected = item == destination
                Button { navigate(item) } label: {
                    HStack(spacing: 8) {
                        Image(systemName: item.icon)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(selected ? palette.accentInk : palette.accent)
                            .frame(width: 31, height: 31)
                            .background {
                                if selected {
                                    Circle().fill(LinearGradient(colors: palette.control, startPoint: .top, endPoint: .bottom))
                                }
                            }
                        Text(item.rawValue)
                            .font(.caption.weight(selected ? .bold : .medium))
                            .foregroundStyle(selected ? .primary : .secondary)
                            .lineLimit(1)
                    }
                    .padding(.leading, 3).padding(.trailing, 11)
                    .frame(height: 36)
                    .background(selected ? palette.accentSoft : .clear, in: Capsule())
                }
                .buttonStyle(DiscotecaPressStyle())
                .keyboardShortcut(item.shortcut, modifiers: .command)
                .accessibilityLabel(item.rawValue)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .help(item.rawValue)
            }
        }
        .padding(4)
        .background {
            Capsule().fill(palette.surface)
            SceneryArt(scene: scenery, fill: true)
                .frame(width: 170)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .opacity(0.25)
                .clipShape(Capsule())
        }
        .overlay(Capsule().strokeBorder(palette.border).allowsHitTesting(false))
        .frame(maxWidth: .infinity)
    }

    private var refreshButton: some View {
        Button {
            Task {
                if destination == .podcasts { await podcasts.reload() }
                else {
                    if destination == .library { refreshCatalog += 1 }
                    await library.reload()
                }
            }
        } label: {
            Group {
                if isRefreshing {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "arrow.clockwise").font(.system(size: 13, weight: .semibold))
                }
            }
            .foregroundStyle(palette.accent)
            .frame(width: 35, height: 35)
            .background(palette.glass, in: Circle())
            .overlay(Circle().strokeBorder(palette.border).allowsHitTesting(false))
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel(destination == .podcasts ? "Atualizar podcasts" : "Atualizar biblioteca")
        .help(destination == .podcasts ? "Atualizar podcasts" : "Atualizar biblioteca")
        .disabled(!canRefresh || isRefreshing)
        .opacity(canRefresh ? 1 : 0.48)
    }

    private func navigate(_ next: Destination) {
        guard next != destination else { return }
        search = ""
        selectedAlbum = nil
        searchFocused = false
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) { destination = next }
    }
}
