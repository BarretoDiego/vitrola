import DiscotecaCore
import Foundation
import Observation

enum AlbumSort: String, CaseIterable, Identifiable {
    case title, artist, added
    var id: Self { self }

    var label: String {
        switch self {
        case .title: "Título"
        case .artist: "Artista"
        case .added: "Adicionados recentemente"
        }
    }

    var list: AlbumListType {
        switch self {
        case .title: .alphabeticalByName
        case .artist: .alphabeticalByArtist
        case .added: .newest
        }
    }
}

/// Navega pela biblioteca do Navidrome sob demanda: cada tela pede só o que vai mostrar e o resultado
/// fica em cache até a conexão mudar ou o usuário atualizar.
@MainActor
@Observable
final class LibraryBrowser {
    private(set) var recent: [Album] = []
    private(set) var newest: [Album] = []
    private(set) var frequent: [Album] = []
    private(set) var random: [Album] = []
    private(set) var homeLoaded = false
    private(set) var homeFailed = false

    private(set) var albums: [Album] = []
    private(set) var albumsDone = false
    private(set) var albumsLoading = false
    private(set) var albumsFailed = false
    @ObservationIgnored private var rawAlbumOffset = 0
    var albumSort = AlbumSort.title {
        didSet { if albumSort != oldValue { resetAlbums() } }
    }

    private(set) var artists: [Artist] = []
    private(set) var artistsLoaded = false
    private(set) var artistsFailed = false

    private(set) var songs: [Song] = []
    private(set) var songsDone = false
    private(set) var songsLoading = false
    private(set) var songsFailed = false
    @ObservationIgnored private var rawSongOffset = 0

    private(set) var playlists: [Playlist] = []
    private(set) var playlistsLoaded = false

    /// Separa música de podcast; ver `MusicFilter`. Só música aparece aqui, podcasts ficam na seção Podcasts.
    private(set) var filter = MusicFilter()

    /// As listas guardadas da última sessão aparecem na hora e são atualizadas em segundo plano.
    /// Muda a cada atualização manual ou troca de conexão; as telas recarregam quando ele muda.
    private(set) var epoch = 0
    private(set) var albumsStale = false
    private(set) var songsStale = false

    @ObservationIgnored private let library: LibraryStore
    @ObservationIgnored private let disk = BrowseDisk()
    @ObservationIgnored private var restoreTask: Task<Void, Never>?
    @ObservationIgnored private var homeRefreshed = false
    @ObservationIgnored private var artistsRefreshed = false
    @ObservationIgnored private var playlistsRefreshed = false
    @ObservationIgnored private var indexTask: Task<Void, Never>?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var identity: String?
    @ObservationIgnored private var albumDetails: [String: AlbumDetail] = [:]
    @ObservationIgnored private var artistDetails: [String: ArtistDetail] = [:]
    @ObservationIgnored private var playlistSongs: [String: [Song]] = [:]

    private let albumPage = 60
    private let songPage = 150

    init(library: LibraryStore) {
        self.library = library
    }

    /// Esquece tudo quando a conexão muda. Retorna se a biblioteca anterior foi descartada.
    func syncConnection() {
        let current = library.connection?.identity
        guard current != identity else { return }
        identity = current
        reset()
    }

    /// Atualização manual: mantém o que está na tela e busca tudo de novo em segundo plano.
    func refresh() {
        generation += 1
        epoch += 1
        indexTask?.cancel()
        indexTask = nil
        homeRefreshed = false; artistsRefreshed = false; playlistsRefreshed = false
        albumsDone = false; songsDone = false
        albumsStale = !albums.isEmpty
        songsStale = !songs.isEmpty
        albumsLoading = false; songsLoading = false
        albumsFailed = false; songsFailed = false
        albumDetails = [:]; artistDetails = [:]; playlistSongs = [:]
    }

    func reset() {
        generation += 1
        epoch += 1
        filter = MusicFilter()
        indexTask?.cancel()
        indexTask = nil
        restoreTask = nil
        homeRefreshed = false; artistsRefreshed = false; playlistsRefreshed = false
        albumsStale = false; songsStale = false
        recent = []; newest = []; frequent = []; random = []
        homeLoaded = false; homeFailed = false
        resetAlbums()
        artists = []; artistsLoaded = false; artistsFailed = false
        songs = []; rawSongOffset = 0; songsDone = false; songsLoading = false; songsFailed = false
        playlists = []; playlistsLoaded = false
        albumDetails = [:]; artistDetails = [:]; playlistSongs = [:]
    }

    private func resetAlbums() {
        generation += 1
        albums = []
        rawAlbumOffset = 0
        albumsDone = false
        albumsLoading = false
        albumsFailed = false
    }

    // MARK: Cache em disco

    /// Carrega a última foto da biblioteca (uma vez por conexão) para mostrar algo antes da rede responder.
    private func restoreSnapshot() async {
        if let restoreTask { return await restoreTask.value }
        guard let identity = library.connection?.identity else { return }
        let stamp = generation
        let task = Task { [weak self] in
            guard let snapshot = await self?.disk.read(identity: identity) else { return }
            guard let self, stamp == self.generation else { return }
            if self.recent.isEmpty && self.newest.isEmpty && self.frequent.isEmpty && self.random.isEmpty {
                self.recent = snapshot.recent; self.newest = snapshot.newest
                self.frequent = snapshot.frequent; self.random = snapshot.random
                self.homeLoaded = !(snapshot.recent + snapshot.newest + snapshot.frequent + snapshot.random).isEmpty
            }
            if self.artists.isEmpty, !snapshot.artists.isEmpty {
                self.artists = snapshot.artists
                self.artistsLoaded = true
            }
            if self.albums.isEmpty, self.albumSort == .title, !snapshot.albums.isEmpty {
                self.albums = snapshot.albums
                self.albumsStale = true
            }
            if self.songs.isEmpty, !snapshot.songs.isEmpty {
                self.songs = snapshot.songs
                self.songsStale = true
            }
            if self.playlists.isEmpty, !snapshot.playlists.isEmpty {
                self.playlists = snapshot.playlists
                self.playlistsLoaded = true
            }
        }
        restoreTask = task
        await task.value
    }

    private func persist() {
        guard let identity = library.connection?.identity, !albumsStale, !songsStale else { return }
        let snapshot = BrowseSnapshot(
            recent: recent, newest: newest, frequent: frequent, random: random,
            albums: albumSort == .title ? Array(albums.prefix(albumPage)) : [],
            artists: artists, songs: Array(songs.prefix(songPage)), playlists: playlists)
        let disk = disk
        Task.detached(priority: .utility) { await disk.write(snapshot, identity: identity) }
    }

    // MARK: Música x podcast

    /// Indexa os álbuns que o servidor classifica como podcast (gênero), para filtrar artistas e álbuns sem gênero.
    func ensureIndex() async {
        guard let api = library.api else { return }
        if let indexTask { return await indexTask.value }
        let stamp = generation
        let task = Task { [weak self] in
            let names = ((try? await api.genres()) ?? []).filter(MusicFilter.isPodcastGenre)
            var found: [Album] = []
            for name in names {
                var offset = 0
                while offset < 5_000, !Task.isCancelled {
                    guard let page = try? await api.albums(genre: name, size: 500, offset: offset) else { break }
                    found += page
                    if page.count < 500 { break }
                    offset += page.count
                }
            }
            guard let self, stamp == self.generation, !Task.isCancelled else { return }
            self.filter.index(podcastAlbums: found)
            self.refilter()
        }
        indexTask = task
        await task.value
    }

    /// Remove das listas já carregadas o que acabou de ser identificado como podcast.
    private func refilter() {
        recent = filter.music(recent); newest = filter.music(newest)
        frequent = filter.music(frequent); random = filter.music(random)
        albums = filter.music(albums)
        artists = filter.music(artists)
        songs = filter.music(songs)
    }

    private func learn(_ page: [Song]) {
        let before = (filter.podcastAlbumIDs.count, filter.podcastArtistIDs.count)
        filter.learn(from: page)
        if before != (filter.podcastAlbumIDs.count, filter.podcastArtistIDs.count) { refilter() }
    }

    // MARK: Ouvir agora

    func loadHome() async {
        syncConnection()
        await restoreSnapshot()
        guard let api = library.api, !homeRefreshed else { return }
        homeRefreshed = true
        let stamp = generation
        homeFailed = false
        // Uma falha passageira numa das listas não deve deixar a prateleira vazia: tenta de novo uma vez.
        func fetch(_ type: AlbumListType) async -> [Album]? {
            if let list = try? await api.albums(type, size: 20) { return list }
            try? await Task.sleep(for: .milliseconds(600))
            return try? await api.albums(type, size: 20)
        }
        async let recent = fetch(.recent)
        async let newest = fetch(.newest)
        async let frequent = fetch(.frequent)
        async let random = fetch(.random)
        let results = await (recent, newest, frequent, random)
        guard stamp == generation else { return }
        if results.0 == nil && results.1 == nil && results.2 == nil && results.3 == nil {
            homeRefreshed = false
            if !homeLoaded { homeFailed = true }
            return
        }
        self.recent = filter.music(results.0 ?? [])
        self.newest = filter.music(results.1 ?? [])
        self.frequent = filter.music(results.2 ?? [])
        self.random = filter.music(results.3 ?? [])
        homeLoaded = true
        persist()
        Task { await ensureIndex() }
    }

    // MARK: Listas

    func loadMoreAlbums() async {
        syncConnection()
        await restoreSnapshot()
        guard let api = library.api, !albumsDone, !albumsLoading else { return }
        let stamp = generation
        albumsLoading = true
        albumsFailed = false
        defer { if stamp == generation { albumsLoading = false } }
        var replace = albumsStale
        var offset = replace ? 0 : rawAlbumOffset
        var rounds = 0
        var fetched = 0
        do {
            // Páginas que só trazem podcasts não rendem linhas; continua até aparecer música ou acabar.
            while rounds < 12 {
                rounds += 1
                let page = try await api.albums(albumSort.list, size: albumPage, offset: offset)
                guard stamp == generation else { return }
                offset += page.count
                rawAlbumOffset = offset
                let known = replace ? [] : Set(albums.map(\.id))
                let music = filter.music(page).filter { !known.contains($0.id) }
                if replace { albums = music; albumsStale = false; replace = false } else { albums += music }
                fetched += music.count
                if page.count < albumPage { albumsDone = true; break }
                if fetched >= albumPage / 2 { break }
            }
            persist()
        } catch {
            guard stamp == generation, !(error is CancellationError) else { return }
            if albums.isEmpty { albumsFailed = true }
        }
        Task { await ensureIndex() }
    }

    func loadArtists() async {
        syncConnection()
        await restoreSnapshot()
        guard let api = library.api, !artistsRefreshed else { return }
        artistsRefreshed = true
        let stamp = generation
        artistsFailed = false
        do {
            async let list = api.artists()
            await ensureIndex()
            let all = try await list
            guard stamp == generation else { return }
            artists = filter.music(all)
            artistsLoaded = true
            persist()
        } catch {
            guard stamp == generation, !(error is CancellationError) else { return }
            artistsRefreshed = false
            if !artistsLoaded { artistsFailed = true }
        }
    }

    func loadMoreSongs() async {
        syncConnection()
        await restoreSnapshot()
        guard let api = library.api, !songsDone, !songsLoading else { return }
        let stamp = generation
        songsLoading = true
        songsFailed = false
        defer { if stamp == generation { songsLoading = false } }
        var replace = songsStale
        var offset = replace ? 0 : rawSongOffset
        var rounds = 0
        var fetched = 0
        do {
            while rounds < 12 {
                rounds += 1
                let page = try await api.songsPage(offset: offset, count: songPage)
                guard stamp == generation else { return }
                offset += page.count
                rawSongOffset = offset
                learn(page)
                let known = replace ? [] : Set(songs.map(\.id))
                let music = filter.music(page).filter { !known.contains($0.id) }
                if replace { songs = music; songsStale = false; replace = false } else { songs += music }
                fetched += music.count
                if page.count < songPage { songsDone = true; break }
                if fetched >= songPage / 2 { break }
            }
            persist()
        } catch {
            guard stamp == generation, !(error is CancellationError) else { return }
            if songs.isEmpty { songsFailed = true }
        }
        Task { await ensureIndex() }
    }

    func loadPlaylists() async {
        syncConnection()
        await restoreSnapshot()
        guard let api = library.api, !playlistsRefreshed else { return }
        playlistsRefreshed = true
        let stamp = generation
        guard let list = try? await api.playlists() else { playlistsRefreshed = false; return }
        // Playlists de podcast (.m3u8 da pasta de podcasts) só trazem episódios: ficam de fora.
        let checked = await withTaskGroup(of: (Int, Playlist, [Song]?).self) { group in
            for (index, playlist) in list.enumerated() {
                group.addTask { (index, playlist, try? await api.playlistSongs(playlist.id)) }
            }
            var result: [(Int, Playlist, [Song]?)] = []
            for await item in group { result.append(item) }
            return result.sorted { $0.0 < $1.0 }
        }
        guard stamp == generation else { return }
        var kept: [Playlist] = []
        for (_, playlist, entries) in checked {
            if let entries {
                learn(entries)
                let music = filter.music(entries)
                if !entries.isEmpty && music.isEmpty { continue }
                playlistSongs[playlist.id] = music
            }
            kept.append(playlist)
        }
        playlists = kept
        playlistsLoaded = true
        persist()
    }

    // MARK: Detalhes

    func albumDetail(_ id: String) async throws -> AlbumDetail {
        if let cached = albumDetails[id] { return cached }
        guard let api = library.api else { throw LibraryError.unavailable }
        let stamp = generation
        let detail = try await api.album(id)
        if stamp == generation {
            albumDetails[id] = detail
            learn(detail.songs)
        }
        return detail
    }

    func artistDetail(_ id: String) async throws -> ArtistDetail {
        if let cached = artistDetails[id] { return cached }
        guard let api = library.api else { throw LibraryError.unavailable }
        let stamp = generation
        let detail = try await api.artist(id)
        if stamp == generation { artistDetails[id] = detail }
        return detail
    }

    func songs(ofPlaylist id: String) async throws -> [Song] {
        if let cached = playlistSongs[id] { return cached }
        guard let api = library.api else { throw LibraryError.unavailable }
        let stamp = generation
        let list = filter.music(try await api.playlistSongs(id))
        if stamp == generation { playlistSongs[id] = list }
        return list
    }

    func search(_ query: String) async throws -> SearchResults {
        guard let api = library.api else { throw LibraryError.unavailable }
        var results = try await api.search(query)
        learn(results.songs)
        results.songs = filter.music(results.songs)
        results.albums = filter.music(results.albums)
        results.artists = filter.music(results.artists)
        return results
    }

    // MARK: Ações sobre coleções

    func songs(of album: Album) async -> [Song] {
        (try? await albumDetail(album.id))?.songs ?? []
    }

    func songs(of artist: Artist) async -> [Song] {
        guard let detail = try? await artistDetail(artist.id) else { return [] }
        let groups = await withTaskGroup(of: (Int, [Song]).self) { group in
            for (index, album) in detail.albums.enumerated() {
                group.addTask { [self] in (index, await songs(of: album)) }
            }
            var result: [(Int, [Song])] = []
            for await item in group { result.append(item) }
            return result
        }
        return groups.sorted { $0.0 < $1.0 }.flatMap(\.1)
    }

    func play(_ album: Album, shuffled: Bool = false) async {
        library.setPreparing(true)
        defer { library.setPreparing(false) }
        library.play(await songs(of: album), shuffled: shuffled)
    }

    func play(_ artist: Artist, shuffled: Bool = false) async {
        library.setPreparing(true)
        defer { library.setPreparing(false) }
        library.play(await songs(of: artist), shuffled: shuffled)
    }

    /// Aquece o cache de um álbum quando o mouse passa por ele, para tocar/abrir sem esperar a rede.
    /// Capa alternativa para álbuns cujo `coverArt` falha: a da primeira faixa que tenha uma diferente.
    func fallbackCover(for album: Album) async -> String? {
        await songs(of: album).compactMap(\.coverArt).first { $0 != album.coverArt }
    }

    func prefetch(_ album: Album) {
        guard albumDetails[album.id] == nil else { return }
        Task { _ = try? await albumDetail(album.id) }
    }

    func playNext(_ album: Album) async { library.playNext(await songs(of: album)) }
    func enqueue(_ album: Album) async { library.enqueue(await songs(of: album)) }

    func download(_ album: Album) async {
        for song in await songs(of: album) { await library.download(song) }
    }
}

struct BrowseSnapshot: Codable, Sendable {
    var recent: [Album]
    var newest: [Album]
    var frequent: [Album]
    var random: [Album]
    var albums: [Album]
    var artists: [Artist]
    var songs: [Song]
    var playlists: [Playlist]
}

/// Foto da biblioteca em `~/Library/Caches`, separada por conexão.
actor BrowseDisk {
    private var root: URL {
        URL.cachesDirectory.appending(path: "Discoteca/Browse", directoryHint: .isDirectory)
    }

    func read(identity: String) -> BrowseSnapshot? {
        guard let data = try? Data(contentsOf: root.appending(path: "\(identity).json")) else { return nil }
        return try? JSONDecoder().decode(BrowseSnapshot.self, from: data)
    }

    func write(_ snapshot: BrowseSnapshot, identity: String) {
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        try? data.write(to: root.appending(path: "\(identity).json"), options: .atomic)
    }
}
