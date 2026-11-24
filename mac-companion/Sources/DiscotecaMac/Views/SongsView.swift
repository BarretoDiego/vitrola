import DiscotecaCore
import SwiftUI

/// Todas as músicas em rolagem contínua: o próximo trecho chega do servidor conforme a lista desce.
struct SongsView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator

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
                table
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") {
            if browser.songs.isEmpty || browser.songsStale { await browser.loadMoreSongs() }
        }
        .discotecaScreen()
    }

    private var table: some View {
        TrackList(library: library, navigator: navigator, songs: browser.songs, layout: .table,
                  onAppearRow: loadMoreIfNeeded)
    }

    private func loadMoreIfNeeded(_ song: Song) {
        guard !browser.songsDone, browser.songs.suffix(40).contains(where: { $0.id == song.id }) else { return }
        Task { await browser.loadMoreSongs() }
    }
}

struct DownloadsView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator

    private var tracks: [Song] { browser.filter.music(library.downloadedTracks) }

    var body: some View {
        Group {
            if tracks.isEmpty {
                ContentUnavailableView("Nenhuma faixa baixada", systemImage: "arrow.down.circle",
                                       description: Text("Use “Baixar para o Mac” no menu de uma faixa ou álbum para ouvir sem conexão."))
            } else {
                TrackList(library: library, navigator: navigator, songs: tracks, layout: .cover) {
                    let size = downloadSizeText(tracks)
                    Text([count, size].compactMap { $0 }.joined(separator: " · "))
                        .font(.callout).foregroundStyle(.secondary)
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
                ContentUnavailableView("Nenhuma playlist", systemImage: "music.note.list",
                                       description: Text("Crie playlists no Navidrome para vê-las aqui."))
            } else {
                ScrollView {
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
                            .accessibilityElement(children: .combine)
                            .accessibilityAddTraits(.isButton)
                            .accessibilityAction { navigator.open(.playlist(playlist)) }
                        }
                    }
                    .padding(24)
                }
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") { await browser.loadPlaylists() }
        .discotecaScreen()
    }
}

struct PlaylistPage: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let playlist: Playlist

    @State private var songs: [Song]?
    @State private var failed = false

    var body: some View {
        Group {
            if let songs {
                TrackList(library: library, navigator: navigator, songs: songs, layout: .cover) {
                    HStack(alignment: .bottom, spacing: 20) {
                        ArtworkView(library: library, coverArt: playlist.coverArt, pixels: 600, corner: 10, icon: "music.note.list")
                            .frame(width: 160, height: 160)
                        VStack(alignment: .leading, spacing: 8) {
                            Text(playlist.name).font(.system(size: 28, weight: .bold)).lineLimit(2)
                            Text("\(songs.count) \(songs.count == 1 ? "faixa" : "faixas")").foregroundStyle(.secondary)
                            HStack(spacing: 10) {
                                Button { library.play(songs) } label: { Label("Tocar", systemImage: "play.fill") }
                                    .buttonStyle(ActionPillStyle())
                                Button { library.play(songs, shuffled: true) } label: { Label("Aleatório", systemImage: "shuffle") }
                                    .buttonStyle(ActionPillStyle(prominent: false))
                            }
                            .disabled(songs.isEmpty)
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
        .task(id: playlist.id) { await load() }
        .discotecaScreen()
    }

    private func load() async {
        failed = false
        do { songs = try await browser.songs(ofPlaylist: playlist.id) }
        catch { if !(error is CancellationError) { failed = true } }
    }
}
