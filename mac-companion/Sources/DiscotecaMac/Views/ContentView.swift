import AppKit
import DiscotecaCore
import SwiftUI

struct ContentView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    @Bindable var navigator: Navigator
    let settings: SettingsRouter

    @State private var podcasts = PodcastStore()
    @AppStorage("podcastServerAddress") private var podcastServerAddress = ""
    @Environment(\.openSettings) private var openSettings
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var podcastAddress: String? {
        podcastServerAddress.isEmpty ? PodcastClient.companionAddress(for: library.connection?.server) : podcastServerAddress
    }

    var body: some View {
        VStack(spacing: 0) {
            NavigationSplitView {
                SidebarView(library: library, browser: browser, navigator: navigator) { openConnection() }
                    .navigationSplitViewColumnWidth(min: 200, ideal: 224, max: 290)
            } detail: {
                detail
                    .inspector(isPresented: panelPresented) {
                        Group {
                            switch navigator.panel {
                            case .queue: QueueView(library: library)
                            case .lyrics: LyricsView(library: library) { navigator.panel = nil }
                            case nil: Color.clear
                            }
                        }
                        .inspectorColumnWidth(min: 260, ideal: 310, max: 400)
                    }
                    .toolbar {
                        if navigator.displayed == .albums, navigator.path(for: .albums).isEmpty {
                            ToolbarItem(placement: .primaryAction) {
                                Picker("Ordenar por", selection: Bindable(browser).albumSort) {
                                    ForEach(AlbumSort.allCases) { Text($0.label).tag($0) }
                                }
                                .pickerStyle(.menu)
                                .help("Ordenar álbuns")
                            }
                        }
                        ToolbarItem(placement: .primaryAction) {
                            Button { refresh() } label: {
                                if library.isLoading { ProgressView().controlSize(.small) }
                                else { Label("Atualizar biblioteca", systemImage: "arrow.clockwise") }
                            }
                            .keyboardShortcut("r", modifiers: .command)
                            .disabled(library.connection == nil || library.isLoading)
                            .help("Atualizar biblioteca")
                        }
                    }
            }
            PlayerBar(library: library, navigator: navigator)
        }
        .tint(palette.accent)
        .sheet(item: $navigator.info) { InfoSheet(item: $0, browser: browser) }
        .onOpenURL { url in
            guard (try? PairInvite(url.absoluteString)) != nil else { return }
            settings.pairingLink = url
            settings.tab = .connection
            openSettings()
        }
        .onChange(of: library.connection?.identity) { _, _ in
            browser.syncConnection()
            navigator.select(.listenNow)
        }
        .onChange(of: library.current == nil) { _, noTrack in
            if noTrack, navigator.panel == .lyrics { navigator.panel = nil }
        }
        .onChange(of: library.isPodcast) { _, isPodcast in
            if isPodcast, navigator.panel == .lyrics { navigator.panel = nil }
        }
        .task {
            // O campo de busca não deve nascer com o foco: espaço precisa tocar/pausar logo ao abrir.
            // A janela vira key em momentos diferentes, então tenta por alguns segundos, até a pessoa usar a busca.
            for _ in 0..<12 {
                try? await Task.sleep(for: .milliseconds(250))
                if navigator.searchTouched { break }
                NSApp.keyWindow?.makeFirstResponder(nil)
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") {
            if library.connection != nil { await browser.loadPlaylists() }
        }
    }

    private var windowTitle: String {
        switch navigator.displayed {
        case .listenNow: return "Ouvir agora"
        case .artists: return "Artistas"
        case .albums: return "Álbuns"
        case .songs: return "Músicas"
        case .playlists: return "Playlists"
        case .podcasts: return "Podcasts"
        case .downloads: return "Downloads"
        case .search: return "Resultados da busca"
        }
    }

    private var windowSubtitle: String {
        guard navigator.path(for: navigator.displayed).isEmpty else { return "" }
        switch navigator.displayed {
        case .songs:
            return browser.songs.isEmpty ? "" : "\(browser.songs.count.formatted())\(browser.songsDone ? "" : "+") músicas"
        case .search: return navigator.searchText
        default: return ""
        }
    }

    private var panelPresented: Binding<Bool> {
        Binding(get: { navigator.panel != nil }, set: { if !$0 { navigator.panel = nil } })
    }

    private func refresh() {
        Task {
            await library.reload()
            browser.refresh()
            await podcasts.reload()
        }
    }

    // MARK: Conteúdo

    /// Uma única pilha por vez; cada seção guarda as páginas abertas e as devolve ao voltar para ela.
    private var detail: some View {
        let item = navigator.displayed
        return NavigationStack(path: Binding(get: { navigator.path(for: item) }, set: { navigator.setPath($0, for: item) })) {
            root(item)
                .navigationTitle(windowTitle)
                .navigationSubtitle(windowSubtitle)
                .navigationDestination(for: Page.self) { page in destination(page) }
        }
        .id(item)
    }

    @ViewBuilder private func root(_ item: SidebarItem) -> some View {
        switch item {
        case .listenNow:
            ListenNowView(library: library, browser: browser, navigator: navigator) { openConnection() }
        case .artists:
            ArtistsView(library: library, browser: browser, navigator: navigator)
        case .albums:
            AlbumsView(library: library, browser: browser, navigator: navigator)
        case .songs:
            SongsView(library: library, browser: browser, navigator: navigator)
        case .playlists:
            PlaylistsView(library: library, browser: browser, navigator: navigator)
        case .podcasts:
            PodcastLibrary(store: podcasts, library: library, address: podcastAddress, search: "") {
                settings.tab = .server
                openSettings()
            }
            .padding(.horizontal, 24)
            .discotecaScreen()
        case .downloads:
            DownloadsView(library: library, browser: browser, navigator: navigator)
        case .search:
            SearchView(library: library, browser: browser, navigator: navigator, query: navigator.searchText)
        }
    }

    @ViewBuilder private func destination(_ page: Page) -> some View {
        switch page {
        case let .album(album):
            AlbumPage(library: library, browser: browser, navigator: navigator, album: album).navigationTitle(album.name)
        case let .artist(artist):
            ArtistPage(library: library, browser: browser, navigator: navigator, artist: artist).navigationTitle(artist.name)
        case let .playlist(playlist):
            PlaylistPage(library: library, browser: browser, navigator: navigator, playlist: playlist).navigationTitle(playlist.name)
        }
    }

    private func openConnection() {
        settings.tab = .connection
        openSettings()
    }
}
