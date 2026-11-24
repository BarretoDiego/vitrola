import DiscotecaCore
import Foundation
import Observation

enum SidebarItem: String, Hashable, CaseIterable {
    case listenNow, artists, albums, songs, playlists, podcasts, downloads
    /// Pilha própria para os resultados de busca; não aparece na barra lateral.
    case search
}

enum Page: Hashable {
    case album(Album)
    case artist(Artist)
    case playlist(Playlist)
}

enum InfoItem: Identifiable {
    case song(Song)
    case album(Album)

    var id: String {
        switch self {
        case let .song(song): "song/\(song.id)"
        case let .album(album): "album/\(album.id)"
        }
    }
}

enum SidePanel {
    case queue, lyrics
}

/// Estado de navegação da janela principal. Cada seção da barra lateral mantém a própria pilha de páginas,
/// então voltar a ela restaura onde você estava.
@MainActor
@Observable
final class Navigator {
    var selection: SidebarItem = .listenNow
    var searchText = "" {
        // Ao limpar a busca, as páginas abertas a partir dos resultados não voltam na próxima busca.
        didSet { if !isSearching { paths[.search] = [] } }
    }
    /// Pedido de foco para o campo de busca da barra lateral (⌘F).
    var focusSearch = false
    /// Verdadeiro depois que a pessoa usa a busca (clique, ⌘F ou texto); até lá o foco inicial é removido.
    var searchTouched = false
    var info: InfoItem?
    var panel: SidePanel?
    private(set) var paths: [SidebarItem: [Page]] = [:]

    var isSearching: Bool { !searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    var displayed: SidebarItem { isSearching ? .search : selection }

    func path(for item: SidebarItem) -> [Page] { paths[item] ?? [] }
    func setPath(_ path: [Page], for item: SidebarItem) { paths[item] = path }

    func open(_ page: Page) {
        paths[displayed, default: []].append(page)
    }

    func show(album song: Song) {
        guard let id = song.albumId else { return }
        open(.album(Album(id: id, name: song.album ?? "Álbum", artist: song.artist, artistId: song.artistId,
                          coverArt: song.coverArt)))
    }

    func show(artist song: Song) {
        guard let id = song.artistId, let name = song.artist else { return }
        open(.artist(Artist(id: id, name: name)))
    }

    func openPlaylist(_ playlist: Playlist) {
        if isSearching { searchText = "" }
        selection = .playlists
        paths[.playlists] = [.playlist(playlist)]
    }

    /// Escolher uma seção limpa a busca; tocar de novo na seção atual volta ao início dela.
    func select(_ item: SidebarItem) {
        if isSearching { searchText = "" }
        if selection == item { paths[item] = [] }
        selection = item
    }
}

enum SettingsTab: Hashable {
    case connection, server, appearance, local
}

@MainActor
@Observable
final class SettingsRouter {
    var tab: SettingsTab = .connection
    var pairingLink: URL?
    var suggestedEndpoint: String?
}
