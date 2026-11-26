import AppKit
import DiscotecaCore
import SwiftUI

struct ContentView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    @Bindable var navigator: Navigator
    let settings: SettingsRouter

    @Namespace private var coverNamespace
    @State private var podcasts = PodcastStore()
    @AppStorage("podcastServerAddress") private var podcastServerAddress = ""
    @AppStorage("discoteca.appearance") private var appearance = DiscotecaAppearance.system
    @Environment(\.openSettings) private var openSettings
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var podcastAddress: String? {
        podcastServerAddress.isEmpty ? PodcastClient.companionAddress(for: library.connection?.server) : podcastServerAddress
    }

    var body: some View {
        ZStack {
            VStack(spacing: 0) {
                NavigationSplitView {
                    SidebarView(library: library, browser: browser, navigator: navigator) { openConnection() }
                        .navigationSplitViewColumnWidth(min: 200, ideal: 224, max: 280)
                } detail: {
                    detail
                        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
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
                            if navigator.supportsQuickFilter {
                                ToolbarItem(placement: .primaryAction) {
                                    Button {
                                        navigator.toggleQuickFilter()
                                    } label: {
                                        Label("Filtrar lista", systemImage: navigator.quickFilterVisible ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                                    }
                                    .help("Filtro rápido na lista (⌥⌘F)")
                                }
                            }
                            ToolbarItem(placement: .primaryAction) {
                                Button { refresh() } label: {
                                    if library.isLoading { ProgressView().controlSize(.small) }
                                    else { Label("Atualizar biblioteca", systemImage: "arrow.clockwise") }
                                }
                                .disabled(library.connection == nil || library.isLoading)
                                .help("Atualizar biblioteca (⇧⌘R)")
                            }
                        }
                }
                .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)

                PlayerBar(library: library, navigator: navigator, coverNamespace: coverNamespace)
            }
            .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
            .opacity(navigator.isFullScreenPlayer ? 0 : 1)
            .allowsHitTesting(!navigator.isFullScreenPlayer)
            .accessibilityHidden(navigator.isFullScreenPlayer)

            if navigator.isFullScreenPlayer {
                FullScreenPlayerView(
                    library: library,
                    browser: browser,
                    navigator: navigator,
                    coverNamespace: coverNamespace
                ) {
                    withAnimation(reduceMotion ? nil : .spring(response: 0.34, dampingFraction: 0.86)) {
                        navigator.isFullScreenPlayer = false
                    }
                }
                .transition(.opacity)
                .zIndex(10)
            }
        }
        .toolbar(navigator.isFullScreenPlayer ? .hidden : .visible, for: .windowToolbar)
        .modifier(ImmersiveToolbarBackgroundModifier(isImmersive: navigator.isFullScreenPlayer))
        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
        .background(
            FullScreenWindowChromeBridge(
                isImmersive: navigator.isFullScreenPlayer,
                userAppearance: appearance
            )
        )
        .animation(reduceMotion ? nil : .spring(response: 0.34, dampingFraction: 0.86), value: navigator.isFullScreenPlayer)
        .tint(palette.accent)
        .sheet(item: $navigator.info) { InfoSheet(item: $0, browser: browser) }
        .sheet(item: $navigator.playlistSheet) { mode in
            PlaylistSheetView(mode: mode, browser: browser, navigator: navigator) {
                navigator.playlistSheet = nil
            }
        }
        .onOpenURL { url in
            handleDeepLink(url)
        }
        .onChange(of: library.connection?.identity) { _, _ in
            browser.syncConnection()
            navigator.select(.listenNow)
        }
        .onChange(of: library.persistedSortsVersion) { _, _ in
            browser.applyPersistedSorts()
        }
        .onChange(of: navigator.refreshRequestID) { _, _ in
            refresh()
        }
        .onChange(of: library.current == nil) { _, noTrack in
            if noTrack {
                if navigator.panel == .lyrics { navigator.panel = nil }
                if navigator.isFullScreenPlayer { navigator.isFullScreenPlayer = false }
            }
        }
        .onChange(of: library.isPodcast) { _, isPodcast in
            if isPodcast, navigator.panel == .lyrics { navigator.panel = nil }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            Task {
                if library.connection != nil && !library.isOnline {
                    await library.reconnectIfNeeded(silent: true)
                }
                await library.reconcileStarred()
                await library.checkRemoteQueue()
            }
        }
        .task {
            for _ in 0..<12 {
                try? await Task.sleep(for: .milliseconds(250))
                if navigator.searchTouched { break }
                NSApp.keyWindow?.makeFirstResponder(nil)
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") {
            if library.connection != nil {
                await browser.loadPlaylists()
                await library.checkRemoteQueue()
            }
        }
    }

    private func handleDeepLink(_ url: URL) {
        guard let link = DeepLink.parse(url) else { return }
        switch link {
        case let .album(id):
            navigator.openAlbum(id: id)
        case let .artist(id):
            navigator.openArtist(id: id)
        case let .search(query, _):
            navigator.openSearch(query: query)
        case .pair, .legacyPair:
            settings.pairingLink = url
            settings.tab = .connection
            openSettings()
        }
    }

    private var windowTitle: String {
        switch navigator.displayed {
        case .listenNow: return "Ouvir agora"
        case .radios: return "Rádios"
        case .favorites: return "Favoritas"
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
            if browser.songsIndexing {
                return "Indexando \(browser.songsIndexedCount.formatted()) músicas para ordenação completa…"
            }
            return browser.songs.isEmpty ? "" : "\(browser.songs.count.formatted())\(browser.songsDone ? "" : "+") músicas"
        case .favorites:
            return browser.starredSongs.isEmpty ? "" : "\(browser.starredSongs.count.formatted()) curtidas"
        case .radios:
            return browser.radioStations.isEmpty ? "" : "\(browser.radioStations.count.formatted()) estações"
        case .search: return navigator.searchText
        default: return ""
        }
    }

    private var panelPresented: Binding<Bool> {
        Binding(get: { navigator.panel != nil }, set: { if !$0 { navigator.panel = nil } })
    }

    private func refresh() {
        guard library.connection != nil, !library.isLoading else { return }
        Task {
            await library.reload()
            browser.refresh()
            await podcasts.reload()
        }
    }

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
        case .radios:
            RadiosView(library: library, browser: browser)
        case .favorites:
            FavoritesView(library: library, browser: browser, navigator: navigator)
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

private struct ImmersiveToolbarBackgroundModifier: ViewModifier {
    let isImmersive: Bool

    func body(content: Content) -> some View {
        if #available(macOS 15, *) {
            content.toolbarBackgroundVisibility(isImmersive ? .hidden : .automatic, for: .windowToolbar)
        } else {
            content.toolbarBackground(isImmersive ? .hidden : .automatic, for: .windowToolbar)
        }
    }
}

/// Mantém a barra de título transparente SOMENTE no modo imersivo "Tocando agora" (sem faixa cinza nativa)
/// e restaura integralmente o chrome nativo da janela (barra de ferramentas, título e botões) na biblioteca.
private struct FullScreenWindowChromeBridge: NSViewRepresentable {
    let isImmersive: Bool
    let userAppearance: DiscotecaAppearance

    @MainActor
    final class Coordinator {
        var wasImmersive = false
        var savedTitlebarAppearsTransparent: Bool?
        var savedTitlebarSeparatorStyle: NSTitlebarSeparatorStyle?
        var savedTitleVisibility: NSWindow.TitleVisibility?
        var savedHadFullSizeContentView: Bool?
        var savedBackgroundColor: NSColor?
        var savedMovableByBackground: Bool?
        nonisolated(unsafe) private var transparencyObserver: NSKeyValueObservation?
        nonisolated(unsafe) private var visibilityObserver: NSKeyValueObservation?
        private var isApplying = false

        func applyImmersive(to window: NSWindow) {
            if !wasImmersive {
                savedTitlebarAppearsTransparent = window.titlebarAppearsTransparent
                savedTitlebarSeparatorStyle = window.titlebarSeparatorStyle
                savedTitleVisibility = window.titleVisibility
                savedHadFullSizeContentView = window.styleMask.contains(.fullSizeContentView)
                savedBackgroundColor = window.backgroundColor
                savedMovableByBackground = window.isMovableByWindowBackground
                wasImmersive = true
            }
            enforceImmersiveProperties(on: window)
            installObserversIfNeeded(on: window)
            // Garante reaplicação caso o SwiftUI finalize o layout do toolbar no ciclo seguinte.
            DispatchQueue.main.async { [weak self, weak window] in
                guard let self, let window, self.wasImmersive else { return }
                self.enforceImmersiveProperties(on: window)
            }
        }

        func restoreLibraryChrome(on window: NSWindow, appearancePref: DiscotecaAppearance) {
            clearObservers()
            if wasImmersive {
                isApplying = true
                window.titlebarAppearsTransparent = savedTitlebarAppearsTransparent ?? false
                window.titlebarSeparatorStyle = savedTitlebarSeparatorStyle ?? .automatic
                window.titleVisibility = savedTitleVisibility ?? .visible
                if savedHadFullSizeContentView == false {
                    window.styleMask.remove(.fullSizeContentView)
                }
                window.backgroundColor = savedBackgroundColor ?? .windowBackgroundColor
                window.isMovableByWindowBackground = savedMovableByBackground ?? false
                window.toolbar?.isVisible = true
                isApplying = false
                wasImmersive = false
            }
            switch appearancePref {
            case .system: window.appearance = nil
            case .light: window.appearance = NSAppearance(named: .aqua)
            case .dark: window.appearance = NSAppearance(named: .darkAqua)
            }
        }

        private func enforceImmersiveProperties(on window: NSWindow) {
            guard !isApplying else { return }
            isApplying = true
            defer { isApplying = false }
            if !window.styleMask.contains(.fullSizeContentView) {
                window.styleMask.insert(.fullSizeContentView)
            }
            if !window.titlebarAppearsTransparent {
                window.titlebarAppearsTransparent = true
            }
            if window.titlebarSeparatorStyle != .none {
                window.titlebarSeparatorStyle = .none
            }
            if window.titleVisibility != .hidden {
                window.titleVisibility = .hidden
            }
            if window.toolbar?.isVisible == true {
                window.toolbar?.isVisible = false
            }
            window.isMovableByWindowBackground = true
            window.backgroundColor = NSColor(red: 0.08, green: 0.08, blue: 0.12, alpha: 1)
            window.appearance = NSAppearance(named: .darkAqua)
        }

        private func installObserversIfNeeded(on window: NSWindow) {
            guard transparencyObserver == nil else { return }
            transparencyObserver = window.observe(\.titlebarAppearsTransparent, options: [.new]) { [weak self] win, _ in
                Task { @MainActor [weak self, weak win] in
                    guard let self, let win, self.wasImmersive else { return }
                    self.enforceImmersiveProperties(on: win)
                }
            }
            visibilityObserver = window.observe(\.titleVisibility, options: [.new]) { [weak self] win, _ in
                Task { @MainActor [weak self, weak win] in
                    guard let self, let win, self.wasImmersive else { return }
                    self.enforceImmersiveProperties(on: win)
                }
            }
        }

        func clearObservers() {
            transparencyObserver?.invalidate()
            transparencyObserver = nil
            visibilityObserver?.invalidate()
            visibilityObserver = nil
        }

        deinit {
            transparencyObserver?.invalidate()
            visibilityObserver?.invalidate()
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeNSView(context: Context) -> NSView { NSView() }

    func updateNSView(_ nsView: NSView, context: Context) {
        let coordinator = context.coordinator
        let immersive = isImmersive
        let appearancePref = userAppearance
        DispatchQueue.main.async {
            guard let window = nsView.window else { return }
            if immersive {
                coordinator.applyImmersive(to: window)
            } else {
                coordinator.restoreLibraryChrome(on: window, appearancePref: appearancePref)
            }
        }
    }

    static func dismantleNSView(_ nsView: NSView, coordinator: Coordinator) {
        coordinator.clearObservers()
    }
}
