import DiscotecaCore
import SwiftUI

/// Tela "Favoritas" alimentada por `getStarred2` (músicas, álbuns e artistas curtidos).
struct FavoritesView: View {
    enum Tab: String, CaseIterable, Identifiable {
        case songs = "Músicas"
        case albums = "Álbuns"
        case artists = "Artistas"
        var id: Self { self }
    }

    let library: LibraryStore
    @Bindable var browser: LibraryBrowser
    @Bindable var navigator: Navigator

    @State private var tab: Tab = .songs

    private var filteredSongs: [Song] {
        let base = SongSorter.sort(
            browser.starredSongs,
            by: browser.songsSort,
            isStarred: { library.isStarred($0) },
            rating: { library.rating($0) }
        )
        return QuickFilterMatcher.filter(base, query: navigator.quickFilterVisible ? navigator.quickFilterText : "")
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Picker("Tipo de favoritas", selection: $tab) {
                    ForEach(Tab.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(maxWidth: 300)

                Spacer()

                if tab == .songs && !filteredSongs.isEmpty {
                    Button {
                        library.play(filteredSongs)
                    } label: {
                        Label("Tocar", systemImage: "play.fill")
                    }
                    .buttonStyle(ActionPillStyle())

                    Button {
                        library.play(filteredSongs, shuffled: true)
                    } label: {
                        Label("Aleatório", systemImage: "shuffle")
                    }
                    .buttonStyle(ActionPillStyle(prominent: false))
                }
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 12)

            if navigator.quickFilterVisible && tab == .songs {
                QuickFilterBar(navigator: navigator)
            }

            Group {
                if browser.favoritesFailed && !browser.favoritesLoaded {
                    LoadFailure { Task { await browser.loadFavorites(force: true) } }
                } else if !browser.favoritesLoaded {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    switch tab {
                    case .songs:
                        if filteredSongs.isEmpty {
                            ContentUnavailableView(
                                "Nenhuma música curtida",
                                systemImage: "heart",
                                description: Text("Clique no coração em qualquer música ou no player para montar suas Favoritas.")
                            )
                        } else {
                            TrackList(
                                library: library,
                                browser: browser,
                                navigator: navigator,
                                songs: filteredSongs,
                                layout: .table,
                                sort: $browser.songsSort
                            )
                        }
                    case .albums:
                        if browser.starredAlbums.isEmpty {
                            ContentUnavailableView(
                                "Nenhum álbum curtido",
                                systemImage: "square.stack",
                                description: Text("Use “Curtir álbum” no menu de contexto de qualquer álbum.")
                            )
                        } else {
                            ScrollView {
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: 158, maximum: 230), spacing: 20, alignment: .top)], spacing: 24) {
                                    ForEach(browser.starredAlbums) { album in
                                        AlbumCard(library: library, browser: browser, navigator: navigator, album: album)
                                    }
                                }
                                .padding(24)
                            }
                        }
                    case .artists:
                        if browser.starredArtists.isEmpty {
                            ContentUnavailableView(
                                "Nenhum artista curtido",
                                systemImage: "music.mic",
                                description: Text("Artistas curtidos na biblioteca aparecerão aqui.")
                            )
                        } else {
                            ScrollView {
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150, maximum: 200), spacing: 20, alignment: .top)], spacing: 24) {
                                    ForEach(browser.starredArtists) { artist in
                                        Button { navigator.open(.artist(artist)) } label: {
                                            VStack(spacing: 8) {
                                                ArtworkView(library: library, coverArt: artist.coverArt, pixels: 320, corner: 80, icon: "music.mic")
                                                    .frame(width: 120, height: 120)
                                                    .clipShape(Circle())
                                                Text(artist.name).font(.callout.weight(.medium)).lineLimit(1)
                                            }
                                            .frame(maxWidth: .infinity)
                                        }
                                        .buttonStyle(.plain)
                                        .contextMenu {
                                            ArtistMenu(library: library, browser: browser, artist: artist)
                                        }
                                    }
                                }
                                .padding(24)
                            }
                        }
                    }
                }
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") {
            await browser.loadFavorites()
        }
        .discotecaScreen()
    }
}

/// Tela "Rádios" (estações de rádio internet cadastradas no Navidrome via `getInternetRadioStations`).
struct RadiosView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        Group {
            if browser.radiosFailed && browser.radioStations.isEmpty {
                LoadFailure { Task { await browser.loadRadios(force: true) } }
            } else if !browser.radiosLoaded {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if browser.radioStations.isEmpty {
                ContentUnavailableView(
                    "Nenhuma estação de rádio",
                    systemImage: "dot.radiowaves.left.and.right",
                    description: Text("Cadastre rádios no Navidrome ou use “Criar rádio” no menu de qualquer faixa ou artista.")
                )
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 220, maximum: 300), spacing: 18, alignment: .top)], spacing: 18) {
                        ForEach(browser.radioStations) { station in
                            let active = library.activeRadio?.id == station.id
                            Button {
                                if active { library.togglePlayback() } else { library.playRadio(station) }
                            } label: {
                                HStack(spacing: 12) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            .fill(active ? palette.accent : palette.accentSoft)
                                            .frame(width: 48, height: 48)
                                        Image(systemName: active && library.isPlaying ? "waveform" : "dot.radiowaves.left.and.right")
                                            .font(.title3)
                                            .foregroundStyle(active ? Color.white : palette.accent)
                                    }
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(station.name)
                                            .font(.callout.weight(.semibold))
                                            .foregroundStyle(.primary)
                                            .lineLimit(1)
                                        Text(active ? (library.isPlaying ? "Tocando ao vivo" : "Pausada") : (station.homePageUrl ?? "Rádio internet"))
                                            .font(.caption)
                                            .foregroundStyle(active ? palette.accent : .secondary)
                                            .lineLimit(1)
                                    }
                                    Spacer(minLength: 0)
                                    Image(systemName: active && library.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                                        .font(.title2)
                                        .foregroundStyle(palette.accent)
                                }
                                .padding(14)
                                .background(palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                                        .strokeBorder(active ? palette.accent : palette.border, lineWidth: active ? 1.5 : 1)
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(24)
                }
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") {
            await browser.loadRadios()
        }
        .discotecaScreen()
    }
}

/// Barra recolhível de filtro rápido local (`⌥⌘F`).
struct QuickFilterBar: View {
    @Bindable var navigator: Navigator
    @FocusState private var focused: Bool
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        HStack(spacing: 8) {
            Image(systemName: "line.3.horizontal.decrease.circle")
                .foregroundStyle(palette.accent)
            TextField("Filtrar nesta lista (título, artista, álbum)…", text: $navigator.quickFilterText)
                .textFieldStyle(.plain)
                .focused($focused)
                .onExitCommand { navigator.dismissQuickFilter() }
            if !navigator.quickFilterText.isEmpty {
                Button { navigator.quickFilterText = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            Button("Fechar") { navigator.dismissQuickFilter() }
                .buttonStyle(.plain)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(palette.border))
        .padding(.horizontal, 24)
        .padding(.vertical, 8)
        .onAppear { focused = true }
        .onChange(of: navigator.focusQuickFilter) { _, want in
            if want { focused = true; navigator.focusQuickFilter = false }
        }
    }
}

enum QuickFilterMatcher {
    static func filter(_ songs: [Song], query: String) -> [Song] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return songs }
        return songs.filter { song in
            song.title.localizedCaseInsensitiveContains(trimmed)
                || (song.artist?.localizedCaseInsensitiveContains(trimmed) ?? false)
                || (song.album?.localizedCaseInsensitiveContains(trimmed) ?? false)
                || (song.genre?.localizedCaseInsensitiveContains(trimmed) ?? false)
        }
    }
}

/// Sheet para criar ou renomear playlists.
struct PlaylistSheetView: View {
    let mode: PlaylistSheetMode
    let browser: LibraryBrowser
    let navigator: Navigator
    let dismiss: () -> Void

    @State private var name: String
    @State private var busy = false
    @State private var error: String?

    init(mode: PlaylistSheetMode, browser: LibraryBrowser, navigator: Navigator, dismiss: @escaping () -> Void) {
        self.mode = mode
        self.browser = browser
        self.navigator = navigator
        self.dismiss = dismiss
        switch mode {
        case .create:
            _name = State(initialValue: "")
        case let .rename(playlist):
            _name = State(initialValue: playlist.name)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(title)
                .font(.title3.bold())
            TextField("Nome da playlist", text: $name)
                .textFieldStyle(.roundedBorder)
                .onSubmit { submit() }
            if let error {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
            }
            HStack {
                Spacer()
                Button("Cancelar", action: dismiss)
                    .keyboardShortcut(.cancelAction)
                Button(actionLabel) { submit() }
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(22)
        .frame(width: 380)
    }

    private var title: String {
        switch mode {
        case let .create(songs):
            songs.isEmpty ? "Nova playlist" : "Nova playlist (\(songs.count) \(songs.count == 1 ? "faixa" : "faixas"))"
        case .rename:
            "Renomear playlist"
        }
    }

    private var actionLabel: String {
        switch mode {
        case .create: "Criar"
        case .rename: "Salvar"
        }
    }

    private func submit() {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !busy else { return }
        busy = true
        error = nil
        Task {
            do {
                switch mode {
                case let .create(initialSongs):
                    if let created = try await browser.createPlaylist(name: trimmed, songs: initialSongs) {
                        navigator.openPlaylist(created)
                    }
                case let .rename(playlist):
                    try await browser.renamePlaylist(playlist, to: trimmed)
                }
                dismiss()
            } catch {
                self.error = error.localizedDescription
                busy = false
            }
        }
    }
}

/// Aba "Reprodução" em Ajustes: ReplayGain, Shuffle Inteligente, Estrelas 1–5, Modo Vinil/Visualizador e Ollama.
struct PlaybackSettingsView: View {
    @Bindable var library: LibraryStore
    @AppStorage("discoteca.vinylMode") private var vinylMode = false
    @AppStorage("discoteca.visualizer") private var visualizer = VisualizerStyle.aura
    @State private var showAdvancedTranslation = false

    var body: some View {
        Form {
            Section("Áudio & Normalização") {
                Picker("ReplayGain", selection: $library.replayGainMode) {
                    ForEach(ReplayGainMode.allCases, id: \.self) { mode in
                        Text(mode.label).tag(mode)
                    }
                }
                HStack {
                    Text("Pré-amp ReplayGain")
                    Slider(value: $library.replayGainPreampDb, in: -6...6, step: 0.5)
                    Text(String(format: "%+.1f dB", library.replayGainPreampDb))
                        .font(.caption.monospacedDigit())
                        .frame(width: 56, alignment: .trailing)
                }
                .disabled(library.replayGainMode == .off)
            }

            Section("Reprodução & Biblioteca") {
                Toggle("Modo aleatório puro (desativar inteligência anti-artista/curtidas)", isOn: $library.pureRandomShuffle)
                Toggle("Mostrar avaliações de 1–5 estrelas nas listas", isOn: $library.showStarRatings)
                Toggle("Tratar 1 estrela como “Sugerir menos”", isOn: $library.treatOneStarAsDislike)
            }

            Section("Experiência Visual do Player") {
                Toggle("Modo Vinil 33⅓ RPM na tela cheia", isOn: $vinylMode)
                Picker("Visualizador reativo", selection: $visualizer) {
                    ForEach(VisualizerStyle.allCases) { style in
                        Text(style.label).tag(style)
                    }
                }
            }

            Section {
                DisclosureGroup("Avançado: Tradução de letras via Ollama (local)", isExpanded: $showAdvancedTranslation) {
                    TextField("Endpoint Ollama (ex.: http://127.0.0.1:11434)", text: $library.ollamaEndpoint)
                    TextField("Modelo (ex.: llama3.2, qwen2.5)", text: $library.ollamaModel)
                    Text("Quando a biblioteca não tiver faixa no idioma pedido, a tradução linha-a-linha usa seu servidor Ollama local.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 560, height: 470)
    }
}
