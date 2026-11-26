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
        didSet {
            if albumSort != oldValue {
                resetAlbums()
                if !suppressSortPersist {
                    library.updatePersistedSorts(albumSortRaw: albumSort.rawValue)
                }
            }
        }
    }

    private(set) var artists: [Artist] = []
    private(set) var artistsLoaded = false
    private(set) var artistsFailed = false

    private(set) var songs: [Song] = []
    private(set) var songsDone = false
    private(set) var songsLoading = false
    private(set) var songsFailed = false
    /// Verdadeiro enquanto o índice completo de Músicas é carregado em segundo plano para ordenação completa.
    private(set) var songsIndexing = false
    private(set) var songsIndexedCount = 0
    @ObservationIgnored private var rawSongOffset = 0

    var songsSort: SongSort = .default {
        didSet {
            if songsSort != oldValue {
                if !suppressSortPersist {
                    library.updatePersistedSorts(songsSort: songsSort)
                }
                if songsSort.field != .defaultOrder && !songsDone {
                    startFullSongsIndexing()
                }
            }
        }
    }

    var downloadsSort: SongSort = .default {
        didSet {
            if downloadsSort != oldValue, !suppressSortPersist {
                library.updatePersistedSorts(downloadsSort: downloadsSort)
            }
        }
    }

    var playlistSort: SongSort = .default {
        didSet {
            if playlistSort != oldValue, !suppressSortPersist {
                library.updatePersistedSorts(playlistSort: playlistSort)
            }
        }
    }

    var sortedSongs: [Song] {
        SongSorter.sort(
            songs,
            by: songsSort,
            isStarred: { library.isStarred($0) },
            rating: { library.rating($0) }
        )
    }

    private(set) var playlists: [Playlist] = []
    private(set) var playlistsLoaded = false
    private(set) var playlistRevision = 0

    private(set) var starredSongs: [Song] = []
    private(set) var starredAlbums: [Album] = []
    private(set) var starredArtists: [Artist] = []
    private(set) var favoritesLoaded = false
    private(set) var favoritesFailed = false

    private(set) var radioStations: [InternetRadioStation] = []
    private(set) var radiosLoaded = false
    private(set) var radiosFailed = false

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
    /// Carga da tela inicial em andamento. Fica fora da `.task` da view para que trocar o
    /// estado da conexão (que cancela a `.task`) não derrube a carga e deixe a tela em erro.
    @ObservationIgnored private var homeLoad: Task<Void, Never>?
    @ObservationIgnored private var artistsRefreshed = false
    @ObservationIgnored private var playlistsRefreshed = false
    @ObservationIgnored private var favoritesRefreshed = false
    @ObservationIgnored private var radiosRefreshed = false
    @ObservationIgnored private var indexTask: Task<Void, Never>?
    @ObservationIgnored private var fullSongsTask: Task<Void, Never>?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var identity: String?
    @ObservationIgnored private var suppressSortPersist = false
    @ObservationIgnored private var albumDetails: [String: AlbumDetail] = [:]
    @ObservationIgnored private var artistDetails: [String: ArtistDetail] = [:]
    @ObservationIgnored private var playlistSongs: [String: [Song]] = [:]
    @ObservationIgnored private var artistInfos: [String: ArtistInfo] = [:]
    @ObservationIgnored private var albumInfos: [String: AlbumInfo] = [:]

    private let albumPage = 60
    private let songPage = 150

    init(library: LibraryStore) {
        self.library = library
    }

    /// Aplica as ordenações restauradas do disco (`PlaybackPersistence`) sem regravá-las.
    func applyPersistedSorts() {
        suppressSortPersist = true
        defer { suppressSortPersist = false }
        if let restoredAlbum = AlbumSort(rawValue: library.persistedAlbumSortRaw), restoredAlbum != albumSort {
            albumSort = restoredAlbum
        }
        songsSort = library.persistedSongsSort
        downloadsSort = library.persistedDownloadsSort
        playlistSort = library.persistedPlaylistSort
    }

    /// Esquece tudo quando a conexão muda.
    func syncConnection() {
        let current = library.connection?.identity
        guard current != identity else { return }
        identity = current
        reset()
        applyPersistedSorts()
    }

    /// Atualização manual: mantém o que está na tela e busca tudo de novo em segundo plano.
    func refresh() {
        generation += 1
        epoch += 1
        indexTask?.cancel()
        indexTask = nil
        fullSongsTask?.cancel()
        fullSongsTask = nil
        songsIndexing = false
        homeRefreshed = false; artistsRefreshed = false; playlistsRefreshed = false
        favoritesRefreshed = false; radiosRefreshed = false
        albumsDone = false; songsDone = false
        albumsStale = !albums.isEmpty
        songsStale = !songs.isEmpty
        albumsLoading = false; songsLoading = false
        albumsFailed = false; songsFailed = false
        albumDetails = [:]; artistDetails = [:]; playlistSongs = [:]
        artistInfos = [:]; albumInfos = [:]
    }

    func reset() {
        generation += 1
        epoch += 1
        filter = MusicFilter()
        library.updateMusicFilter(filter)
        indexTask?.cancel()
        indexTask = nil
        fullSongsTask?.cancel()
        fullSongsTask = nil
        songsIndexing = false
        songsIndexedCount = 0
        restoreTask = nil
        homeRefreshed = false; artistsRefreshed = false; playlistsRefreshed = false
        favoritesRefreshed = false; radiosRefreshed = false
        albumsStale = false; songsStale = false
        recent = []; newest = []; frequent = []; random = []
        homeLoaded = false; homeFailed = false
        resetAlbums()
        artists = []; artistsLoaded = false; artistsFailed = false
        songs = []; rawSongOffset = 0; songsDone = false; songsLoading = false; songsFailed = false
        playlists = []; playlistsLoaded = false
        starredSongs = []; starredAlbums = []; starredArtists = []; favoritesLoaded = false; favoritesFailed = false
        radioStations = []; radiosLoaded = false; radiosFailed = false
        albumDetails = [:]; artistDetails = [:]; playlistSongs = [:]
        artistInfos = [:]; albumInfos = [:]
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
                if snapshot.songsComplete == true {
                    self.songsDone = true
                    self.songsStale = false
                } else {
                    self.songsStale = true
                }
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
        let storedSongs = songsDone ? Array(songs.prefix(25_000)) : Array(songs.prefix(songPage))
        let snapshot = BrowseSnapshot(
            recent: recent, newest: newest, frequent: frequent, random: random,
            albums: albumSort == .title ? Array(albums.prefix(albumPage)) : [],
            artists: artists, songs: storedSongs, playlists: playlists,
            songsComplete: songsDone && songs.count <= 25_000
        )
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
            self.library.updateMusicFilter(self.filter)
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
        starredSongs = filter.music(starredSongs)
        starredAlbums = filter.music(starredAlbums)
        starredArtists = filter.music(starredArtists)
    }

    private func learn(_ page: [Song]) {
        let before = (filter.podcastAlbumIDs.count, filter.podcastArtistIDs.count)
        filter.learn(from: page)
        if before != (filter.podcastAlbumIDs.count, filter.podcastArtistIDs.count) {
            library.updateMusicFilter(filter)
            refilter()
        }
    }

    // MARK: Ouvir agora

    func loadHome() async {
        syncConnection()
        await restoreSnapshot()
        // Espera a carga anterior: se ela falhou (servidor ainda inalcançável na abertura),
        // `homeRefreshed` volta a false e esta chamada tenta de novo com a conexão atual.
        if let running = homeLoad { await running.value }
        guard library.api != nil, !homeRefreshed else { return }
        let load = Task { await fetchHome() }
        homeLoad = load
        await load.value
        if homeLoad == load { homeLoad = nil }
    }

    private func fetchHome() async {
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
        if songsSort.field != .defaultOrder && !songsDone {
            startFullSongsIndexing()
            return
        }
        guard let api = library.api, !songsDone, !songsLoading, !songsIndexing else { return }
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

    /// Carga paginada completa em segundo plano (cancelável, lote 500) para ordenação completa de `Músicas`.
    func startFullSongsIndexing() {
        guard !songsDone, !songsIndexing, let api = library.api else { return }
        fullSongsTask?.cancel()
        let stamp = generation
        songsIndexing = true
        songsIndexedCount = songs.count

        fullSongsTask = Task { [weak self] in
            defer {
                Task { @MainActor [weak self] in
                    guard let self, stamp == self.generation else { return }
                    self.songsIndexing = false
                }
            }
            guard let self else { return }
            let batchSize = 500
            var offset = self.songsStale ? 0 : self.rawSongOffset
            var replace = self.songsStale
            var seen: Set<String> = replace ? [] : Set(self.songs.map(\.id))
            var accumulated: [Song] = replace ? [] : self.songs

            while !Task.isCancelled {
                do {
                    let page = try await api.songsPage(offset: offset, count: batchSize)
                    guard !Task.isCancelled, stamp == self.generation else { return }
                    offset += page.count
                    self.rawSongOffset = offset
                    self.learn(page)
                    let fresh = self.filter.music(page).filter { seen.insert($0.id).inserted }
                    accumulated.append(contentsOf: fresh)
                    self.songs = accumulated
                    self.songsStale = false
                    replace = false
                    self.songsIndexedCount = accumulated.count

                    if page.count < batchSize || page.isEmpty {
                        self.songsDone = true
                        self.persist()
                        break
                    }
                } catch {
                    if !(error is CancellationError), self.songs.isEmpty {
                        self.songsFailed = true
                    }
                    break
                }
            }
            if !Task.isCancelled, stamp == self.generation {
                Task { await self.ensureIndex() }
            }
        }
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

    func play(_ playlist: Playlist, shuffled: Bool = false) async {
        library.setPreparing(true)
        defer { library.setPreparing(false) }
        let list = (try? await songs(ofPlaylist: playlist.id)) ?? []
        library.play(list, shuffled: shuffled)
    }

    func fallbackCover(for album: Album) async -> String? {
        await songs(of: album).compactMap(\.coverArt).first { $0 != album.coverArt }
    }

    func prefetch(_ album: Album) {
        guard albumDetails[album.id] == nil else { return }
        Task { _ = try? await albumDetail(album.id) }
    }

    func playNext(_ album: Album) async { library.playNext(await songs(of: album)) }
    func enqueue(_ album: Album) async { library.enqueue(await songs(of: album)) }

    func playNext(_ artist: Artist) async { library.playNext(await songs(of: artist)) }
    func enqueue(_ artist: Artist) async { library.enqueue(await songs(of: artist)) }

    func playNext(_ playlist: Playlist) async {
        let list = (try? await songs(ofPlaylist: playlist.id)) ?? []
        library.playNext(list)
    }

    func enqueue(_ playlist: Playlist) async {
        let list = (try? await songs(ofPlaylist: playlist.id)) ?? []
        library.enqueue(list)
    }

    func download(_ album: Album) async {
        for song in await songs(of: album) { await library.download(song) }
    }

    func download(_ playlist: Playlist) async {
        let list = (try? await songs(ofPlaylist: playlist.id)) ?? []
        for song in list { await library.download(song) }
    }

    func removeDownloads(of playlist: Playlist) async {
        let list = (try? await songs(ofPlaylist: playlist.id)) ?? []
        for song in list where library.localFiles[song.id] != nil {
            await library.removeDownload(song)
        }
    }

    // MARK: Favoritas & Rádios Internet

    func loadFavorites(force: Bool = false) async {
        syncConnection()
        guard let api = library.api else { return }
        if !force && favoritesRefreshed { return }
        favoritesRefreshed = true
        favoritesFailed = false
        let stamp = generation
        do {
            let items = try await api.starred()
            guard stamp == generation else { return }
            learn(items.songs)
            starredSongs = filter.music(items.songs)
            starredAlbums = filter.music(items.albums)
            starredArtists = filter.music(items.artists)
            favoritesLoaded = true
        } catch {
            guard stamp == generation, !(error is CancellationError) else { return }
            favoritesRefreshed = false
            if !favoritesLoaded { favoritesFailed = true }
        }
    }

    func loadRadios(force: Bool = false) async {
        syncConnection()
        guard let api = library.api else { return }
        if !force && radiosRefreshed { return }
        radiosRefreshed = true
        radiosFailed = false
        let stamp = generation
        do {
            let stations = try await api.internetRadioStations()
            guard stamp == generation else { return }
            radioStations = stations
            radiosLoaded = true
        } catch {
            guard stamp == generation, !(error is CancellationError) else { return }
            radiosRefreshed = false
            if !radiosLoaded { radiosFailed = true }
        }
    }

    func artistInfo(_ id: String) async -> ArtistInfo? {
        if let cached = artistInfos[id] { return cached }
        guard let api = library.api else { return nil }
        guard let info = try? await api.artistInfo2(id) else { return nil }
        artistInfos[id] = info
        return info
    }

    func albumInfo(_ id: String) async -> AlbumInfo? {
        if let cached = albumInfos[id] { return cached }
        guard let api = library.api else { return nil }
        guard let info = try? await api.albumInfo2(id) else { return nil }
        albumInfos[id] = info
        return info
    }

    // MARK: Playlists CRUD

    @discardableResult
    func createPlaylist(name: String, songs: [Song] = []) async throws -> Playlist? {
        guard let api = library.api else { throw LibraryError.unavailable }
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let created = try await api.createPlaylist(name: trimmed, songIDs: songs.map(\.id))
        playlistsRefreshed = false
        playlistSongs.removeAll()
        await loadPlaylists()
        playlistRevision += 1
        return created ?? playlists.first { $0.name == trimmed }
    }

    func renamePlaylist(_ playlist: Playlist, to newName: String) async throws {
        guard let api = library.api else { throw LibraryError.unavailable }
        let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        try await api.updatePlaylist(id: playlist.id, name: trimmed)
        playlistsRefreshed = false
        await loadPlaylists()
        playlistRevision += 1
    }

    func addSongs(_ songs: [Song], to playlist: Playlist) async throws {
        guard let api = library.api else { throw LibraryError.unavailable }
        let music = filter.music(songs)
        guard !music.isEmpty else { return }
        try await api.updatePlaylist(id: playlist.id, songIDsToAdd: music.map(\.id))
        playlistSongs.removeValue(forKey: playlist.id)
        playlistsRefreshed = false
        await loadPlaylists()
        playlistRevision += 1
    }

    func removeSongs(atIndices indices: [Int], from playlist: Playlist) async throws {
        guard let api = library.api else { throw LibraryError.unavailable }
        let sorted = Array(Set(indices)).sorted(by: >)
        guard !sorted.isEmpty else { return }
        try await api.updatePlaylist(id: playlist.id, songIndicesToRemove: sorted)
        playlistSongs.removeValue(forKey: playlist.id)
        playlistsRefreshed = false
        await loadPlaylists()
        playlistRevision += 1
    }

    func deletePlaylist(_ playlist: Playlist) async throws {
        guard let api = library.api else { throw LibraryError.unavailable }
        try await api.deletePlaylist(id: playlist.id)
        playlists.removeAll { $0.id == playlist.id }
        playlistSongs.removeValue(forKey: playlist.id)
        library.removePin(kind: .playlist, id: playlist.id)
        playlistRevision += 1
        persist()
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
    var songsComplete: Bool? = nil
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
