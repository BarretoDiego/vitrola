import DiscotecaCore
import SwiftUI

/// Menu de contexto para uma ou mais faixas (curtir, sugerir menos, 1–5★, playlists, rádio, fila, downloads).
struct SongMenu: View {
    let library: LibraryStore
    var browser: LibraryBrowser? = nil
    let navigator: Navigator
    let songs: [Song]
    var onRemoveFromPlaylist: (([Song]) -> Void)? = nil

    private var musicSongs: [Song] {
        songs.filter { !$0.id.hasPrefix("podcast/") && !$0.id.hasPrefix("radio/") }
    }

    private var allStarred: Bool {
        !musicSongs.isEmpty && musicSongs.allSatisfy { library.isStarred($0) }
    }

    private var allDisliked: Bool {
        !musicSongs.isEmpty && musicSongs.allSatisfy { library.isDisliked($0) }
    }

    var body: some View {
        if !musicSongs.isEmpty {
            let title: String = {
                if musicSongs.count == 1 {
                    return allStarred ? "Remover curtida" : "Curtir"
                }
                return allStarred
                    ? "Remover curtida de \(musicSongs.count) faixas"
                    : "Curtir \(musicSongs.count) faixas"
            }()
            Button(title, systemImage: allStarred ? "heart.slash" : "heart") {
                library.setStarred(!allStarred, for: musicSongs)
            }
            .disabled(!library.isOnline)

            Button(
                allDisliked ? "Remover “Sugerir menos”" : "Sugerir menos",
                systemImage: allDisliked ? "hand.thumbsdown.fill" : "hand.thumbsdown"
            ) {
                library.suggestLess(musicSongs)
            }
            .disabled(!library.isOnline)

            Menu("Avaliação") {
                Button("Sem avaliação") { library.setRating(0, for: musicSongs) }
                Divider()
                ForEach(1...5, id: \.self) { stars in
                    Button(String(repeating: "★", count: stars)) {
                        library.setRating(stars, for: musicSongs)
                    }
                }
            }
            .disabled(!library.isOnline)

            Divider()
        }

        Button("Tocar a seguir", systemImage: "text.insert") { library.playNext(songs) }
        Button("Tocar por último", systemImage: "text.append") { library.enqueue(songs) }

        if let first = musicSongs.first, musicSongs.count == 1 {
            Button("Criar rádio a partir desta faixa", systemImage: "dot.radiowaves.left.and.right") {
                Task { await library.startRadio(from: first) }
            }
            .disabled(!library.isOnline)
        }

        if let browser, !musicSongs.isEmpty {
            Menu("Adicionar à playlist") {
                Button("Nova playlist…", systemImage: "plus") {
                    navigator.playlistSheet = .create(initialSongs: musicSongs)
                }
                if !browser.playlists.isEmpty {
                    Divider()
                    ForEach(browser.playlists) { playlist in
                        Button(playlist.name) {
                            Task { try? await browser.addSongs(musicSongs, to: playlist) }
                        }
                    }
                }
            }
            .disabled(!library.isOnline)
        }

        if let onRemoveFromPlaylist {
            Button("Remover desta playlist", systemImage: "minus.circle", role: .destructive) {
                onRemoveFromPlaylist(songs)
            }
        }

        Divider()

        Button("Baixar para o Mac", systemImage: "arrow.down.circle") {
            Task { for song in songs { await library.download(song) } }
        }
        .disabled(!library.isOnline || songs.allSatisfy { library.localFiles[$0.id] != nil })
        if songs.contains(where: { library.localFiles[$0.id] != nil }) {
            Button("Remover download", systemImage: "trash", role: .destructive) {
                Task { for song in songs where library.localFiles[song.id] != nil { await library.removeDownload(song) } }
            }
        }
        if let song = songs.first, songs.count == 1 {
            Divider()
            if song.albumId != nil { Button("Ir para o álbum") { navigator.show(album: song) } }
            if song.artistId != nil { Button("Ir para o artista") { navigator.show(artist: song) } }
            Button("Informações", systemImage: "info.circle") { navigator.info = .song(song) }
        }
    }
}

/// Menu de contexto para álbuns (grade, prateleiras, resultados de busca).
struct AlbumMenu: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let album: Album

    var body: some View {
        let starred = library.isAlbumStarred(album)
        let pinned = library.isPinned(kind: .album, id: album.id)
        Button("Tocar", systemImage: "play.fill") { Task { await browser.play(album) } }
        Button("Embaralhar", systemImage: "shuffle") { Task { await browser.play(album, shuffled: true) } }
        Divider()
        Button(starred ? "Remover curtida do álbum" : "Curtir álbum", systemImage: starred ? "heart.slash" : "heart") {
            library.toggleStar(album: album)
        }
        .disabled(!library.isOnline)
        Button(pinned ? "Desafixar da barra lateral" : "Fixar na barra lateral", systemImage: pinned ? "pin.slash" : "pin") {
            library.togglePin(album: album)
        }
        Divider()
        Button("Tocar a seguir", systemImage: "text.insert") { Task { await browser.playNext(album) } }
        Button("Tocar por último", systemImage: "text.append") { Task { await browser.enqueue(album) } }
        Menu("Adicionar à playlist") {
            Button("Nova playlist…", systemImage: "plus") {
                Task {
                    let tracks = await browser.songs(of: album)
                    navigator.playlistSheet = .create(initialSongs: tracks)
                }
            }
            if !browser.playlists.isEmpty {
                Divider()
                ForEach(browser.playlists) { playlist in
                    Button(playlist.name) {
                        Task {
                            let tracks = await browser.songs(of: album)
                            try? await browser.addSongs(tracks, to: playlist)
                        }
                    }
                }
            }
        }
        .disabled(!library.isOnline)
        Button("Baixar para o Mac", systemImage: "arrow.down.circle") { Task { await browser.download(album) } }
            .disabled(!library.isOnline)
        Divider()
        Button("Informações", systemImage: "info.circle") { navigator.info = .album(album) }
    }
}

/// Menu de contexto para playlists.
struct PlaylistMenu: View {
    var library: LibraryStore? = nil
    let browser: LibraryBrowser
    var navigator: Navigator? = nil
    let playlist: Playlist

    var body: some View {
        Button("Tocar", systemImage: "play.fill") { Task { await browser.play(playlist) } }
        Button("Embaralhar", systemImage: "shuffle") { Task { await browser.play(playlist, shuffled: true) } }
        Divider()
        Button("Tocar a seguir", systemImage: "text.insert") { Task { await browser.playNext(playlist) } }
        Button("Tocar por último", systemImage: "text.append") { Task { await browser.enqueue(playlist) } }
        if let library {
            let pinned = library.isPinned(kind: .playlist, id: playlist.id)
            Button(pinned ? "Desafixar da barra lateral" : "Fixar na barra lateral", systemImage: pinned ? "pin.slash" : "pin") {
                library.togglePin(playlist: playlist)
            }
            Divider()
            Button("Baixar playlist para o Mac", systemImage: "arrow.down.circle") {
                Task { await browser.download(playlist) }
            }
            .disabled(!library.isOnline)
            Button("Remover downloads da playlist", systemImage: "trash") {
                Task { await browser.removeDownloads(of: playlist) }
            }
        }
        if let navigator {
            Divider()
            Button("Renomear playlist…", systemImage: "pencil") {
                navigator.playlistSheet = .rename(playlist)
            }
            Button("Excluir playlist", systemImage: "trash", role: .destructive) {
                Task { try? await browser.deletePlaylist(playlist) }
            }
        }
    }
}

/// Menu de contexto para artistas.
struct ArtistMenu: View {
    var library: LibraryStore? = nil
    let browser: LibraryBrowser
    let artist: Artist

    var body: some View {
        Button("Tocar", systemImage: "play.fill") { Task { await browser.play(artist) } }
        Button("Embaralhar", systemImage: "shuffle") { Task { await browser.play(artist, shuffled: true) } }
        if let library {
            Button("Criar rádio do artista", systemImage: "dot.radiowaves.left.and.right") {
                Task { await library.startRadio(from: artist) }
            }
            .disabled(!library.isOnline)
            let pinned = library.isPinned(kind: .artist, id: artist.id)
            Button(pinned ? "Desafixar da barra lateral" : "Fixar na barra lateral", systemImage: pinned ? "pin.slash" : "pin") {
                library.togglePin(artist: artist)
            }
        }
        Divider()
        Button("Tocar a seguir", systemImage: "text.insert") { Task { await browser.playNext(artist) } }
        Button("Tocar por último", systemImage: "text.append") { Task { await browser.enqueue(artist) } }
    }
}
