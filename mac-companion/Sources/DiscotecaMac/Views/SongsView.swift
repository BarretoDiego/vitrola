import DiscotecaCore
import SwiftUI

/// Todas as músicas em rolagem contínua com cabeçalhos clicáveis ordenáveis, colunas configuráveis e filtro rápido (`⌥⌘F`).
struct SongsView: View {
    let library: LibraryStore
    @Bindable var browser: LibraryBrowser
    @Bindable var navigator: Navigator

    private var displayedSongs: [Song] {
        QuickFilterMatcher.filter(
            browser.sortedSongs,
            query: navigator.quickFilterVisible ? navigator.quickFilterText : ""
        )
    }

    var body: some View {
        Group {
            if browser.songsFailed && browser.songs.isEmpty {
                LoadFailure { Task { await browser.loadMoreSongs() } }
            } else if browser.songs.isEmpty && !browser.songsDone {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if browser.songs.isEmpty {
                ContentUnavailableView("Nenhuma música", systemImage: "music.note.list",
                                       description: Text("As músicas aparecem quando o Navidrome indexa a biblioteca."))
            } else {
                VStack(spacing: 0) {
                    if navigator.quickFilterVisible {
                        QuickFilterBar(navigator: navigator)
                    }
                    if browser.songsIndexing {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.mini)
                            Text("Indexando \(browser.songsIndexedCount.formatted()) músicas para ordenação completa…")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Spacer()
                        }
                        .padding(.horizontal, 24)
                        .padding(.vertical, 6)
                    }
                    table
                }
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") {
            if browser.songs.isEmpty || browser.songsStale { await browser.loadMoreSongs() }
        }
        .discotecaScreen()
    }

    private var table: some View {
        TrackList(
            library: library,
            browser: browser,
            navigator: navigator,
            songs: displayedSongs,
            layout: .table,
            sort: $browser.songsSort,
            onAppearRow: loadMoreIfNeeded
        )
    }

    private func loadMoreIfNeeded(_ song: Song) {
        guard !browser.songsDone, !browser.songsIndexing,
              browser.sortedSongs.suffix(40).contains(where: { $0.id == song.id }) else { return }
        Task { await browser.loadMoreSongs() }
    }
}

struct DownloadsView: View {
    let library: LibraryStore
    @Bindable var browser: LibraryBrowser
    @Bindable var navigator: Navigator

    private var tracks: [Song] {
        let filtered = browser.filter.music(library.downloadedTracks)
        let sorted = SongSorter.sort(
            filtered,
            by: browser.downloadsSort,
            isStarred: { library.isStarred($0) },
            rating: { library.rating($0) }
        )
        return QuickFilterMatcher.filter(
            sorted,
            query: navigator.quickFilterVisible ? navigator.quickFilterText : ""
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            if navigator.quickFilterVisible {
                QuickFilterBar(navigator: navigator)
            }
            Group {
                if tracks.isEmpty && !navigator.quickFilterVisible {
                    ContentUnavailableView("Nenhuma faixa baixada", systemImage: "arrow.down.circle",
                                           description: Text("Use “Baixar para o Mac” no menu de uma faixa ou álbum para ouvir sem conexão."))
                } else {
                    TrackList(
                        library: library,
                        browser: browser,
                        navigator: navigator,
                        songs: tracks,
                        layout: .cover,
                        sort: $browser.downloadsSort
                    ) {
                        let size = downloadSizeText(tracks)
                        Text([count, size].compactMap { $0 }.joined(separator: " · "))
                            .font(.callout).foregroundStyle(.secondary)
                            .padding(.vertical, 8)
                    }
                }
            }
        }
        .discotecaScreen()
    }

    private var count: String {
        let value = tracks.count
        return "\(value.formatted()) \(value == 1 ? "faixa" : "faixas")"
    }
}

struct PlaylistsView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator

    var body: some View {
        Group {
            if !browser.playlistsLoaded {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if browser.playlists.isEmpty {
                VStack(spacing: 12) {
                    ContentUnavailableView("Nenhuma playlist", systemImage: "music.note.list",
                                           description: Text("Crie uma playlist agora ou sincronize com o Navidrome."))
                    Button {
                        navigator.playlistSheet = .create(initialSongs: [])
                    } label: {
                        Label("Nova playlist", systemImage: "plus")
                    }
                    .buttonStyle(ActionPillStyle())
                    .disabled(!library.isOnline)
                }
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        HStack {
                            Spacer()
                            Button {
                                navigator.playlistSheet = .create(initialSongs: [])
                            } label: {
                                Label("Nova playlist", systemImage: "plus")
                            }
                            .buttonStyle(ActionPillStyle(prominent: false))
                            .disabled(!library.isOnline)
                        }
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 158, maximum: 230), spacing: 20, alignment: .top)], spacing: 24) {
                            ForEach(browser.playlists) { playlist in
                                VStack(alignment: .leading, spacing: 7) {
                                    ArtworkView(library: library, coverArt: playlist.coverArt, pixels: 400, corner: 10,
                                                icon: "music.note.list")
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(playlist.name).font(.callout.weight(.medium)).lineLimit(1)
                                        if let count = playlist.songCount {
                                            Text("\(count) \(count == 1 ? "faixa" : "faixas")").font(.caption).foregroundStyle(.secondary)
                                        }
                                    }
                                }
                                .contentShape(Rectangle())
                                .onTapGesture { navigator.open(.playlist(playlist)) }
                                .contextMenu {
                                    PlaylistMenu(library: library, browser: browser, navigator: navigator, playlist: playlist)
                                }
                                .accessibilityElement(children: .combine)
                                .accessibilityAddTraits(.isButton)
                                .accessibilityAction { navigator.open(.playlist(playlist)) }
                            }
                        }
                    }
                    .padding(24)
                }
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)/\(browser.playlistRevision)") {
            await browser.loadPlaylists()
        }
        .discotecaScreen()
    }
}

struct PlaylistPage: View {
    let library: LibraryStore
    @Bindable var browser: LibraryBrowser
    @Bindable var navigator: Navigator
    let playlist: Playlist

    @State private var songs: [Song]?
    @State private var failed = false
    @State private var playlistError: String?

    private var displayedSongs: [Song] {
        guard let songs else { return [] }
        let sorted = SongSorter.sort(
            songs,
            by: browser.playlistSort,
            isStarred: { library.isStarred($0) },
            rating: { library.rating($0) }
        )
        return QuickFilterMatcher.filter(
            sorted,
            query: navigator.quickFilterVisible ? navigator.quickFilterText : ""
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            if navigator.quickFilterVisible {
                QuickFilterBar(navigator: navigator)
            }
            if let playlistError {
                Text(playlistError)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 24)
                    .padding(.top, 6)
            }
            Group {
                if songs != nil {
                    TrackList(
                        library: library,
                        browser: browser,
                        navigator: navigator,
                        songs: displayedSongs,
                        layout: .cover,
                        sort: $browser.playlistSort,
                        onRemoveFromPlaylist: removeSongs
                    ) {
                        HStack(alignment: .bottom, spacing: 20) {
                            ArtworkView(library: library, coverArt: playlist.coverArt, pixels: 600, corner: 10, icon: "music.note.list")
                                .frame(width: 160, height: 160)
                            VStack(alignment: .leading, spacing: 8) {
                                Text(playlist.name).font(.system(size: 28, weight: .bold)).lineLimit(2)
                                Text("\(displayedSongs.count) \(displayedSongs.count == 1 ? "faixa" : "faixas")").foregroundStyle(.secondary)
                                HStack(spacing: 10) {
                                    Button { library.play(displayedSongs) } label: { Label("Tocar", systemImage: "play.fill") }
                                        .buttonStyle(ActionPillStyle())
                                    Button { library.play(displayedSongs, shuffled: true) } label: { Label("Aleatório", systemImage: "shuffle") }
                                        .buttonStyle(ActionPillStyle(prominent: false))
                                    Button {
                                        Task { await browser.download(playlist) }
                                    } label: {
                                        Label("Baixar", systemImage: "arrow.down.circle")
                                    }
                                    .buttonStyle(ActionPillStyle(prominent: false))
                                    .disabled(!library.isOnline)
                                    Menu {
                                        PlaylistMenu(library: library, browser: browser, navigator: navigator, playlist: playlist)
                                    } label: {
                                        Image(systemName: "ellipsis")
                                    }
                                    .menuStyle(.borderlessButton)
                                    .menuIndicator(.hidden)
                                    .frame(width: 30)
                                    .accessibilityLabel("Mais ações da playlist")
                                }
                                .disabled(displayedSongs.isEmpty)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 12)
                    }
                } else if failed {
                    LoadFailure { Task { await load() } }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .task(id: "\(playlist.id)/\(browser.playlistRevision)") { await load() }
        .discotecaScreen()
    }

    private func removeSongs(_ targets: [Song]) {
        guard let original = songs else { return }
        let targetIDs = Set(targets.map(\.id))
        let indices = original.enumerated().compactMap { idx, s in targetIDs.contains(s.id) ? idx : nil }
        guard !indices.isEmpty else { return }
        playlistError = nil
        Task {
            do {
                try await browser.removeSongs(atIndices: indices, from: playlist)
                await load()
            } catch {
                playlistError = "Esta playlist pode ser inteligente (.nsp) ou somente leitura."
            }
        }
    }

    private func load() async {
        failed = false
        do { songs = try await browser.songs(ofPlaylist: playlist.id) }
        catch { if !(error is CancellationError) { failed = true } }
    }
}
