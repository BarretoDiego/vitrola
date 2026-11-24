import DiscotecaCore
import SwiftUI

/// Menu de contexto para uma ou mais faixas.
struct SongMenu: View {
    let library: LibraryStore
    let navigator: Navigator
    let songs: [Song]

    var body: some View {
        Button("Tocar a seguir", systemImage: "text.insert") { library.playNext(songs) }
        Button("Adicionar à fila", systemImage: "text.append") { library.enqueue(songs) }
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
        Button("Tocar", systemImage: "play.fill") { Task { await browser.play(album) } }
        Button("Embaralhar", systemImage: "shuffle") { Task { await browser.play(album, shuffled: true) } }
        Divider()
        Button("Tocar a seguir", systemImage: "text.insert") { Task { await browser.playNext(album) } }
        Button("Adicionar à fila", systemImage: "text.append") { Task { await browser.enqueue(album) } }
        Button("Baixar para o Mac", systemImage: "arrow.down.circle") { Task { await browser.download(album) } }
            .disabled(!library.isOnline)
        Divider()
        Button("Informações", systemImage: "info.circle") { navigator.info = .album(album) }
    }
}
