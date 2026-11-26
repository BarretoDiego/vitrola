import DiscotecaCore
import Foundation
import Observation

enum SidebarItem: String, Hashable, CaseIterable {
    case listenNow, radios, favorites, artists, albums, songs, playlists, podcasts, downloads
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

enum PlaylistSheetMode: Identifiable {
    case create(initialSongs: [Song])
    case rename(Playlist)

    var id: String {
        switch self {
        case .create: "create"
        case let .rename(playlist): "rename/\(playlist.id)"
        }
    }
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
    /// Barra recolhível de filtro rápido local (`⌥⌘F`) em Músicas, Playlist, Downloads e Favoritas.
    var quickFilterVisible = false
    var quickFilterText = ""
    var focusQuickFilter = false

    var info: InfoItem?
    var playlistSheet: PlaylistSheetMode?
    var panel: SidePanel?
    /// Tela cheia imersiva "Tocando agora" (`⇧⌘F` ou clique na capa).
    var isFullScreenPlayer = false
    /// Faixas atualmente selecionadas na lista em foco (usado por `⌘I` e `⇧⌘L`).
    var selectedSongs: [Song] = []
    /// Sinaliza pedido de `⌘L` ("Mostrar faixa atual") para a lista ativa rolar até a faixa.
    private(set) var revealSongID: String?
    private(set) var revealRequestID = 0
    /// Incrementado quando o usuário aciona `⇧⌘R` pelo menu para atualizar a biblioteca.
    private(set) var refreshRequestID = 0
    private(set) var paths: [SidebarItem: [Page]] = [:]

    var isSearching: Bool { !searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    var displayed: SidebarItem { isSearching ? .search : selection }

    var supportsQuickFilter: Bool {
        switch displayed {
        case .songs, .downloads, .favorites:
            return paths[displayed]?.isEmpty != false
        case .playlists:
            if case .playlist? = paths[.playlists]?.last { return true }
            return false
        default:
            if case .playlist? = paths[displayed]?.last { return true }
            return false
        }
    }

    func toggleQuickFilter() {
        guard supportsQuickFilter else { return }
        if quickFilterVisible {
            quickFilterText = ""
            quickFilterVisible = false
        } else {
            quickFilterVisible = true
            focusQuickFilter = true
        }
    }

    func dismissQuickFilter() {
        quickFilterText = ""
        quickFilterVisible = false
    }

    func path(for item: SidebarItem) -> [Page] { paths[item] ?? [] }
    func setPath(_ path: [Page], for item: SidebarItem) {
        paths[item] = path
        if !supportsQuickFilter {
            quickFilterVisible = false
            quickFilterText = ""
        }
    }

    func open(_ page: Page) {
        paths[displayed, default: []].append(page)
    }

    func show(album song: Song) {
        guard let id = song.albumId else { return }
        isFullScreenPlayer = false
        open(.album(Album(id: id, name: song.album ?? "Álbum", artist: song.artist, artistId: song.artistId,
                          coverArt: song.coverArt)))
    }

    func show(artist song: Song) {
        guard let id = song.artistId, let name = song.artist else { return }
        isFullScreenPlayer = false
        open(.artist(Artist(id: id, name: name)))
    }

    func openPlaylist(_ playlist: Playlist) {
        if isSearching { searchText = "" }
        selection = .playlists
        paths[.playlists] = [.playlist(playlist)]
        quickFilterVisible = false
        quickFilterText = ""
    }

    func openPin(_ pin: PinnedItem) {
        isFullScreenPlayer = false
        if isSearching { searchText = "" }
        switch pin.kind {
        case .album:
            selection = .albums
            paths[.albums] = [.album(Album(id: pin.itemId, name: pin.title, artist: pin.subtitle, coverArt: pin.coverArt))]
        case .artist:
            selection = .artists
            paths[.artists] = [.artist(Artist(id: pin.itemId, name: pin.title, coverArt: pin.coverArt))]
        case .playlist:
            openPlaylist(Playlist(id: pin.itemId, name: pin.title, coverArt: pin.coverArt))
        }
    }

    func openAlbum(id: String) {
        isFullScreenPlayer = false
        if isSearching { searchText = "" }
        selection = .albums
        paths[.albums] = [.album(Album(id: id, name: "Álbum"))]
    }

    func openArtist(id: String) {
        isFullScreenPlayer = false
        if isSearching { searchText = "" }
        selection = .artists
        paths[.artists] = [.artist(Artist(id: id, name: "Artista"))]
    }

    func openSearch(query: String) {
        isFullScreenPlayer = false
        searchTouched = true
        searchText = query
    }

    /// Mostra a faixa atual na biblioteca (`⌘L`): se não houver lista com a faixa, abre o álbum ou Músicas.
    func revealCurrentTrack(_ song: Song) {
        isFullScreenPlayer = false
        revealSongID = song.id
        revealRequestID += 1
        let onTrackView: Bool = switch displayed {
        case .songs, .downloads, .favorites, .search:
            true
        case .albums, .artists, .listenNow, .playlists:
            if case .album? = paths[displayed]?.last { true }
            else if case .playlist? = paths[displayed]?.last { true }
            else { false }
        case .podcasts, .radios:
            false
        }
        if !onTrackView {
            if let albumId = song.albumId {
                select(.albums)
                open(.album(Album(id: albumId, name: song.album ?? "Álbum", artist: song.artist, artistId: song.artistId, coverArt: song.coverArt)))
            } else {
                select(.songs)
            }
        }
    }

    func requestRefresh() {
        refreshRequestID += 1
    }

    /// Escolher uma seção limpa a busca; tocar de novo na seção atual volta ao início dela.
    func select(_ item: SidebarItem) {
        if isSearching { searchText = "" }
        if selection == item { paths[item] = [] }
        selection = item
        selectedSongs = []
        quickFilterVisible = false
        quickFilterText = ""
    }
}

enum SettingsTab: Hashable {
    case connection, playback, server, appearance, local
}

@MainActor
@Observable
final class SettingsRouter {
    var tab: SettingsTab = .connection
    var pairingLink: URL?
    var suggestedEndpoint: String?
}
