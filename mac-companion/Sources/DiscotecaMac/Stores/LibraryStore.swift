import AppKit
import AVFoundation
import DiscotecaCore
import Foundation
import ImageIO
import Network
import Observation

@MainActor
@Observable
final class LibraryStore {
    private(set) var connection: LibraryConnection?
    private(set) var downloadedTracks: [Song] = []
    private(set) var localFiles: [String: URL] = [:]
    private(set) var downloading: Set<String> = []
    private(set) var isLoading = false
    private(set) var isOnline = false
    private(set) var isReconnecting = false
    private(set) var statusMessage: String?
    private(set) var playerMessage: String?
    private(set) var current: Song?
    private(set) var artwork: NSImage?
    private(set) var coverPalette: CoverPalette = .fallback
    private(set) var lyrics: Lyrics?
    private(set) var resolvedLyrics: ResolvedLyrics?
    private(set) var lyricsLoading = false
    private(set) var lyricOffsetMs: Int = 0
    private(set) var translatedLyrics: TranslatedLyrics?
    private(set) var translationLoading = false
    private(set) var translationError: String?
    private(set) var elapsed = 0.0
    private(set) var duration = 0.0
    private(set) var isPlaying = false
    private(set) var isBuffering = false
    /// Verdadeiro entre o clique em tocar e a faixa começar a carregar (ex.: buscando as faixas de um álbum).
    private(set) var isPreparing = false
    /// Proposta não-intrusiva de retomar fila de outro aparelho via `QueueSync`.
    private(set) var remoteSessionProposal: RemoteSessionProposal?
    /// Rádio ao vivo em execução (se houver).
    private(set) var activeRadio: InternetRadioStation?
    /// Ganho ReplayGain aplicado atualmente à faixa em execução.
    private(set) var currentReplayGain: ReplayGainResult = .unity
    /// Pins fixados na barra lateral (álbuns, artistas ou playlists).
    private(set) var pins: [PinnedItem] = []
    /// Colunas visíveis na tabela de faixas (`TrackList` modo `.table`).
    private(set) var visibleColumns: Set<TrackTableColumn> = TrackTableColumn.defaultVisible

    let sleepTimer = SleepTimer()

    /// Estado de ordenações persistido por conexão, sincronizado com `LibraryBrowser`.
    private(set) var persistedSortsVersion = 0
    private(set) var persistedAlbumSortRaw: String = "title"
    private(set) var persistedSongsSort: SongSort = .default
    private(set) var persistedDownloadsSort: SongSort = .default
    private(set) var persistedPlaylistSort: SongSort = .default

    /// Preferências P1 de reprodução & biblioteca (persistidas por conexão).
    var replayGainMode: ReplayGainMode = .auto {
        didSet {
            guard replayGainMode != oldValue else { return }
            reapplyAudioMixForCurrentAndNext()
            schedulePersistence(immediate: true)
        }
    }

    var replayGainPreampDb: Double = 0.0 {
        didSet {
            let clamped = max(-6.0, min(6.0, replayGainPreampDb))
            if clamped != replayGainPreampDb { replayGainPreampDb = clamped; return }
            guard replayGainPreampDb != oldValue else { return }
            reapplyAudioMixForCurrentAndNext()
            schedulePersistence(immediate: false)
        }
    }

    var pureRandomShuffle: Bool = false {
        didSet {
            guard pureRandomShuffle != oldValue else { return }
            schedulePersistence(immediate: true)
        }
    }

    var showStarRatings: Bool = false {
        didSet {
            guard showStarRatings != oldValue else { return }
            if showStarRatings {
                visibleColumns.insert(.rating)
            } else {
                visibleColumns.remove(.rating)
            }
            schedulePersistence(immediate: true)
        }
    }

    var treatOneStarAsDislike: Bool = true {
        didSet {
            guard treatOneStarAsDislike != oldValue else { return }
            annotationRevision += 1
            schedulePersistence(immediate: true)
        }
    }

    var playbackRate: Float = 1.0 {
        didSet {
            let clamped = max(0.5, min(2.0, playbackRate))
            if clamped != playbackRate { playbackRate = clamped; return }
            guard playbackRate != oldValue else { return }
            if isPlaying && !isRadio {
                player.rate = playbackRate
            }
            updateNowPlaying()
            schedulePersistence(immediate: true)
        }
    }

    var ollamaEndpoint: String = "" {
        didSet {
            guard ollamaEndpoint != oldValue else { return }
            schedulePersistence(immediate: true)
        }
    }

    var ollamaModel: String = "llama3.2" {
        didSet {
            guard ollamaModel != oldValue else { return }
            schedulePersistence(immediate: true)
        }
    }

    var volume: Double = 0.8 {
        didSet {
            let clamped = max(0, min(1, volume))
            if clamped != volume { volume = clamped; return }
            applyPlayerVolume()
            schedulePersistence(immediate: false)
        }
    }

    var api: SubsonicClient? { client }
    var shuffle: Bool { playbackQueue.shuffle }
    var repeatMode: RepeatMode { playbackQueue.repeatMode }
    var autoplayEnabled: Bool { playbackQueue.autoplayEnabled }
    var hasPrevious: Bool { isRadio ? false : (isPodcast ? current != nil : playbackQueue.hasPrevious) }
    var hasNext: Bool { (isPodcast || isRadio) ? false : playbackQueue.hasNext }
    var isPodcast: Bool { podcastPlayback != nil }
    var isRadio: Bool { activeRadio != nil }
    var upNext: [QueueEntry] { playbackQueue.upNext }
    var queueHistory: [QueueEntry] { playbackQueue.history }

    var lyricsSource: LyricsSource? {
        resolvedLyrics?.source ?? lyrics?.source
    }

    var availableEmbeddedLyricLanguages: [String] {
        guard let resolvedLyrics else { return [] }
        return LyricsTranslator.availableEmbeddedLanguages(in: resolvedLyrics)
    }

    var currentSignalPath: SignalPath? {
        guard let song = current, !isPodcast, !isRadio else { return nil }
        return SignalPathBuilder.build(SignalPathInput(
            song: song,
            isOffline: localFiles[song.id] != nil,
            isAdaptiveStream: false,
            replayGainDb: currentReplayGain.appliedGainDb,
            outputDeviceName: outputDevice.name,
            outputSampleRateHz: outputDevice.sampleRateHz
        ))
    }

    /// Versão reativa de curtidas/avaliações (observada por todas as listas e botões de coração/estrela).
    private var annotationRevision = 0
    private var playbackQueue = PlaybackQueue()
    private var podcastPlayback: PodcastPlayback?
    private var outputDevice = AudioOutputDeviceInfo(name: nil, sampleRateHz: nil)

    @ObservationIgnored private var annotations = AnnotationState()
    @ObservationIgnored private var starredAlbums: Set<String> = []
    @ObservationIgnored private var annotationTasks: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private let player = AVQueuePlayer()
    @ObservationIgnored private let offline = OfflineLibrary()
    @ObservationIgnored private let persistence = PlaybackPersistence()
    @ObservationIgnored private let lyricsResolver = LyricsResolver()
    @ObservationIgnored private let lyricsTranslator = LyricsTranslator()
    @ObservationIgnored private let queueSync = QueueSyncService()
    @ObservationIgnored private let nowPlaying = NowPlayingService()
    @ObservationIgnored private let coverCache = {
        let cache = NSCache<NSString, NSImage>()
        cache.countLimit = 400
        return cache
    }()
    @ObservationIgnored private let coverDisk = CoverDisk()
    @ObservationIgnored private var coverRequests: [String: Task<DecodedCover?, Never>] = [:]
    @ObservationIgnored private var coverMisses: Set<String> = []
    @ObservationIgnored private var scrobbledID: String?
    @ObservationIgnored private var client: SubsonicClient?
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var observers: [NSObjectProtocol] = []
    @ObservationIgnored private var itemStatusObserver: NSKeyValueObservation?
    @ObservationIgnored private var timeControlObserver: NSKeyValueObservation?
    @ObservationIgnored private var currentItemObserver: NSKeyValueObservation?
    @ObservationIgnored private var activePlayerItem: AVPlayerItem?
    @ObservationIgnored private var prequeuedItem: AVPlayerItem?
    @ObservationIgnored private var prequeuedEntry: QueueEntry?
    @ObservationIgnored private var prequeueAudioMixTask: Task<Void, Never>?
    @ObservationIgnored private var lyricTask: Task<Void, Never>?
    @ObservationIgnored private var translationTask: Task<Void, Never>?
    @ObservationIgnored private var artworkTask: Task<Void, Never>?
    @ObservationIgnored private var spectrumTask: Task<Void, Never>?
    @ObservationIgnored private var persistTask: Task<Void, Never>?
    @ObservationIgnored private var remoteSyncTask: Task<Void, Never>?
    @ObservationIgnored private var autoplayTask: Task<Void, Never>?
    @ObservationIgnored private var reconnectTask: Task<Bool, Never>?
    @ObservationIgnored private var autoReconnectTask: Task<Void, Never>?
    @ObservationIgnored private var pathMonitor: NWPathMonitor?
    @ObservationIgnored private var wakeObserver: NSObjectProtocol?
    @ObservationIgnored private var lastNetworkInterfaceSignature: String = ""
    @ObservationIgnored private var lastTickPersistAt = Date.distantPast
    @ObservationIgnored private var lastQueueUpdatedAt: Date?
    @ObservationIgnored private var dismissedRemoteQueueAt: Date?
    @ObservationIgnored private var pendingRestoreSeek: Double?
    @ObservationIgnored private var cachedLyricOffsets: [String: Int] = [:]
    @ObservationIgnored private var spectrum: PlaybackSpectrum?
    @ObservationIgnored private var reactiveWaveform = false
    @ObservationIgnored private var musicFilter = MusicFilter()

    private var localDeviceName: String {
        Host.current().localizedName ?? "Vitrola Mac"
    }

    private struct PodcastPlayback {
        let audio: URL
        let cover: URL?
    }

    init() {
        nowPlaying.configure(handlers: NowPlayingService.Handlers(
            play: { [weak self] in self?.resumePlayback() },
            pause: { [weak self] in self?.pausePlayback() },
            togglePlayPause: { [weak self] in self?.togglePlayback() },
            next: { [weak self] in self?.next(manual: true) },
            previous: { [weak self] in self?.previous() },
            seek: { [weak self] seconds in self?.seek(seconds) },
            seekRelative: { [weak self] delta in self?.seekRelative(delta) },
            setShuffle: { [weak self] enabled in self?.setShuffle(enabled) },
            setRepeat: { [weak self] mode in self?.setRepeatMode(mode) },
            toggleLike: { [weak self] in
                guard let self, let song = self.current, !self.isPodcast, !self.isRadio else { return }
                self.toggleStar(song)
            }
        ))
        startConnectivityMonitoring()
    }

    private func startConnectivityMonitoring() {
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let isSatisfied = path.status == .satisfied
            let signature = path.availableInterfaces.map(\.name).sorted().joined(separator: ",")
            Task { @MainActor [weak self] in
                guard let self else { return }
                let changed = signature != self.lastNetworkInterfaceSignature
                self.lastNetworkInterfaceSignature = signature
                guard isSatisfied, self.connection != nil, !self.isOnline else { return }
                if changed || self.autoReconnectTask == nil {
                    self.scheduleAutoReconnect(initialDelaySeconds: 1)
                }
            }
        }
        monitor.start(queue: DispatchQueue(label: "org.selfstream.vitrola.network-monitor", qos: .utility))
        pathMonitor = monitor

        wakeObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.connection != nil else { return }
                // Após acordar o Mac fora de casa, o Tailscale pode levar alguns segundos para renegociar a rota.
                if !self.isOnline {
                    self.scheduleAutoReconnect(initialDelaySeconds: 2)
                } else {
                    Task { [weak self] in
                        await self?.verifyOnlineAfterWake()
                    }
                }
            }
        }
    }

    private func verifyOnlineAfterWake() async {
        guard let client else { return }
        do {
            try await client.ping()
        } catch is CancellationError {
            return
        } catch {
            // Se caiu após acordar, agenda reconexão silenciosa enquanto o Tailscale reconecta.
            isOnline = false
            scheduleAutoReconnect(initialDelaySeconds: 2)
        }
    }

    func dismissPlayerMessage() {
        playerMessage = nil
    }

    /// Tenta reconectar ao servidor salvo (deduplicado). Retorna `true` se online.
    @discardableResult
    func reconnectIfNeeded(silent: Bool = false) async -> Bool {
        if isOnline { return true }
        guard let client else { return false }
        if let existing = reconnectTask {
            return await existing.value
        }

        isReconnecting = true
        if !silent {
            playerMessage = "Reconectando à biblioteca…"
        }

        let task = Task<Bool, Never> { [weak self] in
            guard let self else { return false }
            defer {
                self.isReconnecting = false
                self.reconnectTask = nil
            }
            do {
                try await client.ping()
                guard self.client?.connection.identity == client.connection.identity else { return false }
                self.autoReconnectTask?.cancel()
                self.autoReconnectTask = nil
                self.coverMisses.removeAll()
                self.isOnline = true
                self.statusMessage = nil
                self.playerMessage = nil
                Task { await self.reconcileStarred() }
                Task { await self.checkRemoteQueue() }
                return true
            } catch is CancellationError {
                return false
            } catch {
                if !silent {
                    self.playerMessage = "Biblioteca indisponível. Verifique o Tailscale ou baixe a faixa para ouvir offline."
                }
                return false
            }
        }
        reconnectTask = task
        return await task.value
    }

    /// Agenda tentativas graduais em segundo plano quando o Mac acorda ou troca de rede (ex.: Tailscale inicializando).
    private func scheduleAutoReconnect(initialDelaySeconds: Int = 2) {
        guard connection != nil, !isOnline else { return }
        autoReconnectTask?.cancel()
        let delays = [initialDelaySeconds, 4, 8, 15, 25]
        autoReconnectTask = Task { [weak self] in
            for delay in delays {
                try? await Task.sleep(for: .seconds(delay))
                guard !Task.isCancelled, let self, self.connection != nil else { return }
                if self.isOnline { return }
                let ok = await self.reconnectIfNeeded(silent: true)
                if ok { return }
            }
        }
    }

    func updateMusicFilter(_ filter: MusicFilter) {
        musicFilter = filter
    }

    // MARK: Conexão & Restauração

    func restore() async {
        guard client == nil, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            // O Keychain pode esperar a resposta do diálogo do macOS: nunca na thread principal.
            guard let saved = try await Task.detached(operation: { try Keychain.read() }).value else { return }
            let next = SubsonicClient(connection: saved)
            client = next
            connection = saved
            await load(next, restoreSession: true)
        } catch {
            statusMessage = "Não foi possível abrir a conexão salva. Conecte a biblioteca novamente."
        }
    }

    func connect(server: String, username: String, password: String, paired: Bool = false) async -> Bool {
        guard !isLoading else { return false }
        isLoading = true
        statusMessage = nil
        defer { isLoading = false }
        do {
            let credentials = try LibraryConnection(server: server, username: username, password: password, paired: paired ? true : nil)
            let next = SubsonicClient(connection: credentials)
            try await next.ping()
            try await Task.detached(operation: { try Keychain.save(credentials) }).value
            flushPersistenceSync()
            stopPlayer()
            annotations.reset()
            starredAlbums.removeAll()
            annotationRevision += 1
            remoteSessionProposal = nil
            await queueSync.resetCapabilities()
            client = next
            connection = credentials
            isOnline = true
            downloadedTracks.removeAll()
            localFiles.removeAll()
            downloading.removeAll()
            await load(next, restoreSession: true)
            return true
        } catch {
            statusMessage = error.localizedDescription
            return false
        }
    }

    func reload() async {
        guard let client, !isLoading else { return }
        coverMisses.removeAll()
        isLoading = true
        defer { isLoading = false }
        await load(client, restoreSession: false)
    }

    private func load(_ client: SubsonicClient, restoreSession: Bool) async {
        statusMessage = nil
        let identity = client.connection.identity
        let saved = await offline.items(identity: identity)
        localFiles = Dictionary(saved.map { ($0.song.id, $0.audio) }, uniquingKeysWith: { value, _ in value })
        downloadedTracks = orderedDownloads(saved.map(\.song))
        do {
            try await client.ping()
            autoReconnectTask?.cancel()
            autoReconnectTask = nil
            isOnline = true
            playerMessage = nil
        } catch {
            isOnline = false
            statusMessage = "Biblioteca indisponível. Os downloads continuam disponíveis neste Mac."
            scheduleAutoReconnect(initialDelaySeconds: 2)
        }

        if restoreSession {
            await restorePersistedPlayback(identity: identity)
        }

        if isOnline {
            Task { await reconcileStarred() }
            Task { await checkRemoteQueue() }
        }
    }

    private func orderedDownloads(_ songs: [Song]) -> [Song] {
        songs.sorted {
            let here = "\($0.artist ?? "")\u{001F}\($0.album ?? "")"
            let there = "\($1.artist ?? "")\u{001F}\($1.album ?? "")"
            let order = here.localizedStandardCompare(there)
            if order != .orderedSame { return order == .orderedAscending }
            if $0.discNumber != $1.discNumber { return ($0.discNumber ?? 1) < ($1.discNumber ?? 1) }
            if $0.track != $1.track { return ($0.track ?? 0) < ($1.track ?? 0) }
            return $0.title.localizedStandardCompare($1.title) == .orderedAscending
        }
    }

    func disconnect() {
        guard !isLoading else { return }
        do {
            reconnectTask?.cancel()
            reconnectTask = nil
            autoReconnectTask?.cancel()
            autoReconnectTask = nil
            isReconnecting = false
            flushPersistenceSync()
            try Keychain.remove()
            stopPlayer()
            annotations.reset()
            starredAlbums.removeAll()
            annotationRevision += 1
            remoteSessionProposal = nil
            client = nil
            connection = nil
            isOnline = false
            downloadedTracks.removeAll()
            localFiles.removeAll()
            downloading.removeAll()
            statusMessage = nil
        } catch { statusMessage = error.localizedDescription }
    }

    // MARK: Pins & Colunas Configuráveis

    func isPinned(kind: PinnedItem.Kind, id: String) -> Bool {
        pins.contains { $0.kind == kind && $0.itemId == id }
    }

    func togglePin(album: Album) {
        togglePin(PinnedItem(kind: .album, itemId: album.id, title: album.name, subtitle: album.artist, coverArt: album.coverArt))
    }

    func togglePin(artist: Artist) {
        togglePin(PinnedItem(kind: .artist, itemId: artist.id, title: artist.name, subtitle: nil, coverArt: artist.coverArt))
    }

    func togglePin(playlist: Playlist) {
        togglePin(PinnedItem(kind: .playlist, itemId: playlist.id, title: playlist.name, subtitle: nil, coverArt: playlist.coverArt))
    }

    func removePin(_ pin: PinnedItem) {
        pins.removeAll { $0.id == pin.id }
        schedulePersistence(immediate: true)
    }

    func removePin(kind: PinnedItem.Kind, id: String) {
        pins.removeAll { $0.kind == kind && $0.itemId == id }
        schedulePersistence(immediate: true)
    }

    private func togglePin(_ item: PinnedItem) {
        if let idx = pins.firstIndex(where: { $0.id == item.id }) {
            pins.remove(at: idx)
        } else {
            pins.insert(item, at: 0)
            if pins.count > 12 {
                pins = Array(pins.prefix(12))
            }
        }
        schedulePersistence(immediate: true)
    }

    func isColumnVisible(_ column: TrackTableColumn) -> Bool {
        visibleColumns.contains(column)
    }

    func toggleColumn(_ column: TrackTableColumn) {
        if visibleColumns.contains(column) {
            visibleColumns.remove(column)
            if column == .rating { showStarRatings = false }
        } else {
            visibleColumns.insert(column)
            if column == .rating { showStarRatings = true }
        }
        schedulePersistence(immediate: true)
    }

    // MARK: Smart Shuffle Config

    private func smartShuffleConfig(context: ShuffleContext) -> SmartShuffleConfig {
        SmartShuffleConfig(
            pureRandom: pureRandomShuffle,
            antiArtistWindow: 2,
            favoriteWeight: 1.6,
            treatOneStarAsDislike: treatOneStarAsDislike,
            context: context
        )
    }

    // MARK: Fila & Reprodução

    func play(_ song: Song, in songs: [Song], context: ShuffleContext = .collection) {
        if localFiles[song.id] == nil && !isOnline && client != nil {
            attemptReconnectAndPlay {
                self.playImmediately(song, in: songs, context: context)
            }
            return
        }
        guard canPlay(song) else { return }
        playImmediately(song, in: songs, context: context)
    }

    private func playImmediately(_ song: Song, in songs: [Song], context: ShuffleContext) {
        if let index = songs.firstIndex(where: { $0.id == song.id }) {
            podcastPlayback = nil
            activeRadio = nil
            if let entry = playbackQueue.play(
                at: index,
                in: songs,
                smartConfig: smartShuffleConfig(context: context),
                isStarred: { self.isStarred($0) },
                rating: { self.rating($0) }
            ) {
                markLocalQueueChanged()
                startEntry(entry, autoplay: true, resumeAt: nil)
                triggerAutoplayIfNeeded()
            }
        }
    }

    /// Toca uma lista a partir do início (ou embaralhada).
    func play(_ songs: [Song], shuffled: Bool = false, context: ShuffleContext = .collection) {
        guard !songs.isEmpty else { return }
        let playable = songs.filter { localFiles[$0.id] != nil || isOnline }
        if playable.isEmpty && !isOnline && client != nil {
            attemptReconnectAndPlay {
                self.play(songs, shuffled: shuffled, context: context)
            }
            return
        }
        guard !playable.isEmpty else {
            playerMessage = "Baixe a faixa ou reconecte a biblioteca para ouvir."
            return
        }
        podcastPlayback = nil
        activeRadio = nil
        if let entry = playbackQueue.play(
            playable,
            shuffled: shuffled,
            smartConfig: smartShuffleConfig(context: context),
            isStarred: { self.isStarred($0) },
            rating: { self.rating($0) }
        ) {
            markLocalQueueChanged()
            startEntry(entry, autoplay: true, resumeAt: nil)
            triggerAutoplayIfNeeded()
        }
    }

    private func attemptReconnectAndPlay(_ onConnected: @escaping @MainActor () -> Void) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.setPreparing(true)
            let ok = await self.reconnectIfNeeded(silent: false)
            self.setPreparing(false)
            if ok {
                onConnected()
            }
        }
    }

    func playNext(_ songs: [Song]) {
        guard !songs.isEmpty, !isPodcast, !isRadio else { return }
        let shouldStart = playbackQueue.playNext(songs)
        markLocalQueueChanged()
        if shouldStart, let entry = playbackQueue.currentEntry {
            startEntry(entry, autoplay: true, resumeAt: nil)
        } else {
            syncPrequeuedNextItem()
            updateNowPlaying()
            schedulePersistence(immediate: true)
            scheduleRemoteQueueSync(immediate: false)
        }
    }

    func enqueue(_ songs: [Song]) {
        guard !songs.isEmpty, !isPodcast, !isRadio else { return }
        let shouldStart = playbackQueue.enqueue(songs)
        markLocalQueueChanged()
        if shouldStart, let entry = playbackQueue.currentEntry {
            startEntry(entry, autoplay: true, resumeAt: nil)
        } else {
            syncPrequeuedNextItem()
            updateNowPlaying()
            schedulePersistence(immediate: true)
            scheduleRemoteQueueSync(immediate: false)
        }
    }

    func toggleShuffle() {
        setShuffle(!playbackQueue.shuffle)
    }

    func setShuffle(_ enabled: Bool) {
        guard !isPodcast, !isRadio else { return }
        playbackQueue.setShuffle(
            enabled,
            smartConfig: smartShuffleConfig(context: .collection),
            isStarred: { self.isStarred($0) },
            rating: { self.rating($0) }
        )
        markLocalQueueChanged()
        reapplyAudioMixForCurrentAndNext()
        syncPrequeuedNextItem()
        updateNowPlaying()
        schedulePersistence(immediate: true)
        scheduleRemoteQueueSync(immediate: false)
    }

    func cycleRepeatMode() {
        guard !isPodcast, !isRadio else { return }
        _ = playbackQueue.cycleRepeatMode()
        syncPrequeuedNextItem()
        updateNowPlaying()
        schedulePersistence(immediate: true)
    }

    func setRepeatMode(_ mode: RepeatMode) {
        guard !isPodcast, !isRadio else { return }
        playbackQueue.repeatMode = mode
        syncPrequeuedNextItem()
        updateNowPlaying()
        schedulePersistence(immediate: true)
    }

    func toggleAutoplay() {
        guard !isPodcast, !isRadio else { return }
        playbackQueue.autoplayEnabled.toggle()
        schedulePersistence(immediate: true)
        if playbackQueue.autoplayEnabled {
            triggerAutoplayIfNeeded()
        }
    }

    func moveUpcoming(fromOffsets source: IndexSet, toOffset destination: Int) {
        guard !isPodcast, !isRadio else { return }
        playbackQueue.moveUpcoming(fromOffsets: source, toOffset: destination)
        markLocalQueueChanged()
        syncPrequeuedNextItem()
        schedulePersistence(immediate: true)
        scheduleRemoteQueueSync(immediate: false)
    }

    func jump(to item: QueueEntry) {
        if localFiles[item.song.id] == nil && !isOnline && client != nil {
            attemptReconnectAndPlay {
                self.jump(to: item)
            }
            return
        }
        guard let entry = playbackQueue.jump(to: item.id) else { return }
        markLocalQueueChanged()
        startEntry(entry, autoplay: true, resumeAt: nil)
        triggerAutoplayIfNeeded()
    }

    func removeFromQueue(_ items: [QueueEntry]) {
        let ids = Set(items.map(\.id))
        playbackQueue.removeUpcoming(ids: ids)
        markLocalQueueChanged()
        syncPrequeuedNextItem()
        updateNowPlaying()
        schedulePersistence(immediate: true)
        scheduleRemoteQueueSync(immediate: false)
    }

    func clearUpcoming() {
        playbackQueue.clearUpcoming()
        markLocalQueueChanged()
        syncPrequeuedNextItem()
        updateNowPlaying()
        schedulePersistence(immediate: true)
        scheduleRemoteQueueSync(immediate: false)
    }

    func replayFromHistory(_ entry: QueueEntry) {
        if localFiles[entry.song.id] == nil && !isOnline && client != nil {
            attemptReconnectAndPlay {
                self.replayFromHistory(entry)
            }
            return
        }
        guard canPlay(entry.song) else { return }
        podcastPlayback = nil
        activeRadio = nil
        let fresh = playbackQueue.replayFromHistory(entry)
        markLocalQueueChanged()
        startEntry(fresh, autoplay: true, resumeAt: nil)
        triggerAutoplayIfNeeded()
    }

    func clearHistory() {
        playbackQueue.clearHistory()
        schedulePersistence(immediate: true)
    }

    private func canPlay(_ song: Song) -> Bool {
        guard localFiles[song.id] != nil || isOnline else {
            playerMessage = "Baixe a faixa ou reconecte a biblioteca para ouvir."
            return false
        }
        return true
    }

    func setPreparing(_ value: Bool) { isPreparing = value }

    func playPodcast(_ episode: Song, url: URL, cover: URL?) {
        activeRadio = nil
        podcastPlayback = PodcastPlayback(audio: url, cover: cover)
        if let entry = playbackQueue.play([episode], shuffled: false) {
            startEntry(entry, autoplay: true, resumeAt: nil)
        }
    }

    func playRadio(_ station: InternetRadioStation) {
        guard let streamURL = URL(string: station.streamUrl.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = streamURL.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else {
            playerMessage = "Endereço de stream de rádio inválido."
            return
        }
        podcastPlayback = nil
        activeRadio = station
        let radioSong = Song(
            id: "radio/\(station.id)",
            title: station.name,
            artist: "Rádio ao vivo",
            album: station.homePageUrl.flatMap { URL(string: $0)?.host }
        )
        detachPlayerObservers()
        clearPrequeuedItem()
        playerMessage = nil
        outputDevice = AudioOutputInspector.currentDevice()
        currentReplayGain = .unity
        current = radioSong
        artwork = nil
        coverPalette = .fallback
        lyrics = nil
        resolvedLyrics = nil
        translatedLyrics = nil
        translationError = nil
        duration = 0
        elapsed = 0
        pendingRestoreSeek = nil

        let item = AVPlayerItem(url: streamURL)
        activePlayerItem = item
        player.removeAllItems()
        player.actionAtItemEnd = .pause
        player.insert(item, after: nil)
        configureAudioMix(for: item, song: nil, attachSpectrum: reactiveWaveform)
        applyPlayerVolume()
        isPlaying = true
        isBuffering = true
        installPlayerObservers(for: item)
        player.play()
        updateNowPlaying()
    }

    // MARK: Autoplay (∞) & Rádios de Faixa / Artista

    func startRadio(from song: Song) async {
        guard isOnline, let client else {
            playerMessage = "Conecte-se à biblioteca para criar uma rádio."
            return
        }
        setPreparing(true)
        defer { setPreparing(false) }

        var candidates: [Song] = (try? await client.similarSongs2(id: song.id, count: 30)) ?? []
        if candidates.isEmpty, let artistId = song.artistId {
            candidates = (try? await client.similarSongs2(id: artistId, count: 30)) ?? []
        }
        if candidates.isEmpty, let genre = song.genre, !genre.isEmpty {
            candidates = (try? await client.songsByGenre(genre, count: 30)) ?? []
        }
        if candidates.isEmpty {
            candidates = (try? await client.randomSongs(count: 25, genre: song.genre)) ?? []
        }

        let filtered = filterAutoplayCandidates(candidates, excluding: [song.id])
        let ordered = SmartShuffleEngine.shuffleSongs(
            filtered,
            config: smartShuffleConfig(context: .discovery),
            isStarred: { self.isStarred($0) },
            rating: { self.rating($0) }
        )
        podcastPlayback = nil
        activeRadio = nil
        playbackQueue.autoplayEnabled = true
        if let entry = playbackQueue.play([song] + ordered.prefix(20), shuffled: false) {
            markLocalQueueChanged()
            startEntry(entry, autoplay: true, resumeAt: nil)
        }
    }

    func startRadio(from artist: Artist) async {
        guard isOnline, let client else {
            playerMessage = "Conecte-se à biblioteca para criar uma rádio."
            return
        }
        setPreparing(true)
        defer { setPreparing(false) }

        async let topFetch = try? client.topSongs(artist: artist.name, count: 10)
        async let similarFetch = try? client.similarSongs2(id: artist.id, count: 30)
        let top = (await topFetch) ?? []
        let similar = (await similarFetch) ?? []
        var combined = top + similar
        if combined.isEmpty {
            combined = (try? await client.randomSongs(count: 25)) ?? []
        }

        let filtered = filterAutoplayCandidates(combined, excluding: [])
        guard !filtered.isEmpty else {
            playerMessage = "Não encontramos faixas suficientes para iniciar esta rádio."
            return
        }
        let ordered = SmartShuffleEngine.shuffleSongs(
            filtered,
            config: smartShuffleConfig(context: .discovery),
            isStarred: { self.isStarred($0) },
            rating: { self.rating($0) }
        )
        podcastPlayback = nil
        activeRadio = nil
        playbackQueue.autoplayEnabled = true
        if let entry = playbackQueue.play(Array(ordered.prefix(25)), shuffled: false) {
            markLocalQueueChanged()
            startEntry(entry, autoplay: true, resumeAt: nil)
        }
    }

    private func triggerAutoplayIfNeeded() {
        guard autoplayEnabled, repeatMode == .off, !isPodcast, !isRadio, isOnline, let client else { return }
        guard upNext.count <= 2, let seed = playbackQueue.entries.last?.song ?? current else { return }
        guard autoplayTask == nil else { return }

        let excluded = Set(playbackQueue.entries.map(\.song.id))
            .union(playbackQueue.history.prefix(25).map(\.song.id))

        autoplayTask = Task { [weak self] in
            defer { Task { @MainActor [weak self] in self?.autoplayTask = nil } }
            var candidates: [Song] = []
            let seedID = seed.artistId ?? seed.id
            if let similar = try? await client.similarSongs2(id: seedID, count: 25), !similar.isEmpty {
                candidates = similar
            } else if let bySong = try? await client.similarSongs2(id: seed.id, count: 25), !bySong.isEmpty {
                candidates = bySong
            } else if let genre = seed.genre, !genre.isEmpty,
                      let byGenre = try? await client.songsByGenre(genre, count: 30), !byGenre.isEmpty {
                candidates = byGenre
            } else if let random = try? await client.randomSongs(count: 25, genre: seed.genre) {
                candidates = random
            }
            guard !Task.isCancelled else { return }
            await MainActor.run { [weak self] in
                guard let self, self.autoplayEnabled, !self.isPodcast, !self.isRadio else { return }
                let picked = Array(self.filterAutoplayCandidates(candidates, excluding: excluded).prefix(10))
                guard !picked.isEmpty else { return }
                self.playbackQueue.appendAutoplay(picked)
                self.markLocalQueueChanged()
                self.syncPrequeuedNextItem()
                self.schedulePersistence(immediate: false)
                self.scheduleRemoteQueueSync(immediate: false)
            }
        }
    }

    private func filterAutoplayCandidates(_ candidates: [Song], excluding: Set<String>) -> [Song] {
        var seen = excluding
        var result: [Song] = []
        for song in musicFilter.music(candidates) {
            if treatOneStarAsDislike && rating(song) == 1 { continue }
            if seen.insert(song.id).inserted {
                result.append(song)
            }
        }
        return result
    }

    // MARK: Sleep Timer

    func setSleepTimer(_ option: SleepTimerOption) {
        sleepTimer.set(
            option,
            onFadeUpdate: { [weak self] _ in self?.applyPlayerVolume() },
            onExpire: { [weak self] in self?.pausePlayback() }
        )
        syncPrequeuedNextItem()
    }

    private func applyPlayerVolume() {
        player.volume = Float(volume) * sleepTimer.fadeMultiplier
    }

    // MARK: Transporte

    func previous() {
        guard !isRadio else { return }
        guard !isPodcast else { seekRelative(-15); return }
        switch playbackQueue.previous(elapsed: elapsed) {
        case .restartCurrent:
            seek(0)
            if !isPlaying { resumePlayback() }
        case let .play(entry):
            markLocalQueueChanged()
            startEntry(entry, autoplay: true, resumeAt: nil)
        case .stop, .none:
            break
        }
    }

    func next(manual: Bool = true) {
        guard !isRadio else { return }
        guard !isPodcast else { seekRelative(15); return }
        switch playbackQueue.next(manual: manual) {
        case let .play(entry):
            markLocalQueueChanged()
            startEntry(entry, autoplay: true, resumeAt: nil)
            triggerAutoplayIfNeeded()
        case .restartCurrent:
            scrobbledID = nil
            seek(0)
            resumePlayback()
        case .stop:
            isPlaying = false
            isBuffering = false
            updateNowPlaying()
            schedulePersistence(immediate: true)
            scheduleRemoteQueueSync(immediate: true)
        case .none:
            break
        }
    }

    private func handleTrackEnded() {
        if isPodcast || isRadio {
            isPlaying = false
            isBuffering = false
            updateNowPlaying()
            return
        }
        if sleepTimer.consumeEndOfTrack() {
            player.pause()
            isPlaying = false
            isBuffering = false
            updateNowPlaying()
            schedulePersistence(immediate: true)
            scheduleRemoteQueueSync(immediate: true)
            return
        }
        switch playbackQueue.handleTrackEnded() {
        case .restartCurrent:
            scrobbledID = nil
            seek(0)
            playAtConfiguredRate()
            isPlaying = true
            isBuffering = false
            syncPrequeuedNextItem()
            updateNowPlaying()
            if let song = current, isOnline, let client {
                Task { await client.scrobble(song.id, submission: false) }
            }
        case let .play(entry):
            markLocalQueueChanged()
            startEntry(entry, autoplay: true, resumeAt: nil)
            triggerAutoplayIfNeeded()
        case .stop, .none:
            isPlaying = false
            isBuffering = false
            updateNowPlaying()
            schedulePersistence(immediate: true)
            scheduleRemoteQueueSync(immediate: true)
        }
    }

    /// Promove um item pré-enfileirado pelo `AVQueuePlayer` após transição gapless nativa (0 ms).
    private func handleGaplessAdvance(to newItem: AVPlayerItem) {
        guard let promoted = prequeuedEntry, prequeuedItem === newItem else { return }
        prequeuedItem = nil
        prequeuedEntry = nil

        if sleepTimer.consumeEndOfTrack() {
            player.pause()
            isPlaying = false
            isBuffering = false
            updateNowPlaying()
            return
        }

        // Sincroniza índice da fila lógica com o item já avançado pelo AVQueuePlayer
        _ = playbackQueue.handleTrackEnded()
        markLocalQueueChanged()

        detachPlayerObservers()
        activePlayerItem = newItem
        playerMessage = nil
        outputDevice = AudioOutputInspector.currentDevice()
        current = promoted.song
        currentReplayGain = computeReplayGain(for: promoted.song)
        duration = newItem.duration.seconds.isFinite && newItem.duration.seconds > 0
            ? newItem.duration.seconds : (promoted.song.duration ?? 0)
        elapsed = 0
        pendingRestoreSeek = nil
        scrobbledID = nil

        configureAudioMix(for: newItem, song: promoted.song, attachSpectrum: reactiveWaveform)
        applyPlayerVolume()
        if isPlaying && playbackRate != 1.0 {
            player.rate = playbackRate
        }
        installPlayerObservers(for: newItem)
        syncPrequeuedNextItem()
        loadLyrics(promoted.song)
        loadArtwork(promoted.song)
        updateNowPlaying()
        schedulePersistence(immediate: true)
        scheduleRemoteQueueSync(immediate: false)
        triggerAutoplayIfNeeded()

        if isOnline, let client {
            Task { await client.scrobble(promoted.song.id, submission: false) }
        }
    }

    func resumePlayback() {
        guard let item = player.currentItem else {
            if let entry = playbackQueue.currentEntry {
                if localFiles[entry.song.id] == nil && !isOnline && client != nil {
                    attemptReconnectAndPlay {
                        self.startEntry(entry, autoplay: true, resumeAt: self.elapsed > 0 ? self.elapsed : nil)
                    }
                } else if canPlay(entry.song) {
                    startEntry(entry, autoplay: true, resumeAt: elapsed > 0 ? elapsed : nil)
                }
            }
            return
        }
        if item.status == .failed, let entry = playbackQueue.currentEntry {
            if localFiles[entry.song.id] == nil && !isOnline && client != nil {
                attemptReconnectAndPlay {
                    self.startEntry(entry, autoplay: true, resumeAt: nil)
                }
            } else {
                startEntry(entry, autoplay: true, resumeAt: nil)
            }
            return
        }
        if !isRadio, duration > 0 && elapsed >= duration - 0.2 { seek(0) }
        playAtConfiguredRate()
        isPlaying = true
        updateNowPlaying()
        schedulePersistence(immediate: true)
    }

    func pausePlayback() {
        player.pause()
        isPlaying = false
        updateNowPlaying()
        schedulePersistence(immediate: true)
        scheduleRemoteQueueSync(immediate: true)
    }

    func togglePlayback() {
        guard player.currentItem != nil || playbackQueue.currentEntry != nil else { return }
        if isPlaying {
            pausePlayback()
        } else {
            resumePlayback()
        }
    }

    private func playAtConfiguredRate() {
        if isRadio {
            player.play()
        } else {
            player.playImmediately(atRate: playbackRate)
        }
    }

    func adjustVolume(by delta: Double) {
        volume = max(0, min(1, volume + delta))
    }

    func livePlaybackPosition() -> Double {
        let time = player.currentTime().seconds
        return time.isFinite ? max(0, time) : elapsed
    }

    func setReactiveWaveform(_ enabled: Bool) {
        guard reactiveWaveform != enabled else { return }
        reactiveWaveform = enabled
        configureAudioMix(for: player.currentItem, song: current, attachSpectrum: enabled)
    }

    func liveAudioSpectrum() -> SIMD32<Float> {
        spectrum?.levels() ?? .zero
    }

    func liveAudioSpectrumSnapshot() -> SpectrumSnapshot {
        spectrum?.snapshot() ?? .zero
    }

    func seek(_ seconds: Double) {
        guard !isRadio, seconds.isFinite else { return }
        let limit = duration > 0 ? duration : max(0, seconds)
        let target = max(0, min(seconds, limit))
        elapsed = target
        guard let item = player.currentItem else { return }
        if item.status == .readyToPlay {
            pendingRestoreSeek = nil
            player.seek(
                to: CMTime(seconds: target, preferredTimescale: 600),
                toleranceBefore: .zero,
                toleranceAfter: .zero
            )
            updateNowPlaying()
            schedulePersistence(immediate: false)
        } else {
            pendingRestoreSeek = target
        }
    }

    func seekRelative(_ seconds: Double) {
        seek(elapsed + seconds)
    }

    // MARK: Sincronização de Fila Multi-Dispositivo (`QueueSync`)

    private func markLocalQueueChanged() {
        lastQueueUpdatedAt = Date()
    }

    func checkRemoteQueue() async {
        guard isOnline, let client, !isPodcast, !isRadio else { return }
        guard let remote = try? await queueSync.fetchRemoteQueue(using: client) else { return }
        let proposal = QueueSyncReconciler.evaluateProposal(
            remote: remote,
            localChanged: lastQueueUpdatedAt,
            localDeviceName: localDeviceName,
            isLocallyPlaying: isPlaying,
            dismissedChangedAt: dismissedRemoteQueueAt
        )
        remoteSessionProposal = proposal
    }

    func acceptRemoteSessionProposal() {
        guard let proposal = remoteSessionProposal else { return }
        remoteSessionProposal = nil
        podcastPlayback = nil
        activeRadio = nil
        let restoredState = QueueSyncReconciler.toPlaybackQueueState(from: proposal.snapshot)
        playbackQueue.restore(restoredState)
        lastQueueUpdatedAt = proposal.snapshot.changed ?? Date()
        if let entry = playbackQueue.currentEntry, canPlay(entry.song) {
            startEntry(entry, autoplay: true, resumeAt: proposal.positionSeconds)
        }
    }

    func dismissRemoteSessionProposal() {
        if let changed = remoteSessionProposal?.snapshot.changed {
            dismissedRemoteQueueAt = changed
        }
        remoteSessionProposal = nil
        schedulePersistence(immediate: true)
    }

    private func scheduleRemoteQueueSync(immediate: Bool) {
        guard isOnline, let client, !isPodcast, !isRadio else { return }
        let songs = playbackQueue.entries.map(\.song)
        guard !songs.isEmpty else { return }
        remoteSyncTask?.cancel()
        let sync = queueSync
        let capturedIndex = playbackQueue.currentIndex
        let capturedPosMs = Int64(max(0, livePlaybackPosition()) * 1000)

        if immediate {
            remoteSyncTask = Task {
                try? await sync.saveRemoteQueue(
                    using: client,
                    songs: songs,
                    currentIndex: capturedIndex,
                    positionMs: capturedPosMs
                )
            }
        } else {
            remoteSyncTask = Task { [weak self] in
                try? await Task.sleep(for: .seconds(3))
                guard !Task.isCancelled, let self, self.isOnline, let liveClient = self.client,
                      !self.isPodcast, !self.isRadio else { return }
                let latestSongs = self.playbackQueue.entries.map(\.song)
                guard !latestSongs.isEmpty else { return }
                let latestIdx = self.playbackQueue.currentIndex
                let latestPosMs = Int64(max(0, self.livePlaybackPosition()) * 1000)
                try? await sync.saveRemoteQueue(
                    using: liveClient,
                    songs: latestSongs,
                    currentIndex: latestIdx,
                    positionMs: latestPosMs
                )
            }
        }
    }

    // MARK: Curtidas, "Sugerir menos" & Avaliações 1–5★ (AnnotationState)

    func isStarred(_ song: Song) -> Bool {
        _ = annotationRevision
        return annotations.isStarred(song)
    }

    func isAlbumStarred(_ album: Album) -> Bool {
        _ = annotationRevision
        return starredAlbums.contains(album.id) || album.starred != nil
    }

    func rating(_ song: Song) -> Int {
        _ = annotationRevision
        return annotations.rating(song)
    }

    func isDisliked(_ song: Song) -> Bool {
        treatOneStarAsDislike && rating(song) == 1
    }

    func toggleStar(_ song: Song) {
        guard !song.id.hasPrefix("podcast/"), !song.id.hasPrefix("radio/") else { return }
        setStarred(!isStarred(song), for: [song])
    }

    func setStarred(_ starred: Bool, for songs: [Song]) {
        let music = songs.filter { !$0.id.hasPrefix("podcast/") && !$0.id.hasPrefix("radio/") }
        guard !music.isEmpty else { return }
        guard isOnline, let client else {
            playerMessage = "Conecte-se à biblioteca para salvar curtidas."
            return
        }
        let linkDislike = treatOneStarAsDislike
        for song in music {
            let mutation = annotations.beginSetStarred(starred, for: song, treatOneStarAsDislike: linkDislike)
            enqueueAnnotationSync(mutation, song: song, client: client, errorText: "Não foi possível salvar a curtida. Confira a conexão.")
        }
    }

    func setRating(_ rating: Int, for songs: [Song]) {
        let music = songs.filter { !$0.id.hasPrefix("podcast/") && !$0.id.hasPrefix("radio/") }
        guard !music.isEmpty else { return }
        guard isOnline, let client else {
            playerMessage = "Conecte-se à biblioteca para salvar avaliações."
            return
        }
        let linkDislike = treatOneStarAsDislike
        for song in music {
            let mutation = annotations.beginSetRating(rating, for: song, treatOneStarAsDislike: linkDislike)
            enqueueAnnotationSync(mutation, song: song, client: client, errorText: "Não foi possível salvar a avaliação. Confira a conexão.")
        }
    }

    func suggestLess(_ songs: [Song]) {
        let music = songs.filter { !$0.id.hasPrefix("podcast/") && !$0.id.hasPrefix("radio/") }
        guard !music.isEmpty else { return }
        let allAlreadyDisliked = music.allSatisfy { rating($0) == 1 }
        let targetRating = allAlreadyDisliked ? 0 : 1
        guard isOnline, let client else {
            playerMessage = "Conecte-se à biblioteca para salvar sua preferência."
            return
        }
        for song in music {
            // "Sugerir menos" sempre descurte e define rating=1 (ou 0 para desfazer)
            let mutation = annotations.beginSetRating(targetRating, for: song, treatOneStarAsDislike: true)
            enqueueAnnotationSync(mutation, song: song, client: client, errorText: "Não foi possível salvar sua preferência.")
        }
    }

    private func enqueueAnnotationSync(
        _ mutation: AnnotationMutation,
        song: Song,
        client: SubsonicClient,
        errorText: String
    ) {
        annotationRevision += 1
        if song.id == current?.id { updateNowPlaying() }

        annotationTasks[song.id]?.cancel()
        annotationTasks[song.id] = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(60))
            guard !Task.isCancelled else { return }
            do {
                if let action = mutation.syncPlan.starAction {
                    switch action {
                    case .star:
                        try await client.star(songIDs: [song.id])
                    case .unstar:
                        try await client.unstar(songIDs: [song.id])
                    }
                }
                if let newRating = mutation.syncPlan.ratingToSet {
                    try await client.setRating(id: song.id, rating: newRating)
                }
                await MainActor.run { [weak self] in
                    guard let self else { return }
                    if self.annotations.commit(mutation) {
                        self.annotationRevision += 1
                        if song.id == self.current?.id { self.updateNowPlaying() }
                    }
                }
            } catch is CancellationError {
                return
            } catch {
                await MainActor.run { [weak self] in
                    guard let self else { return }
                    if self.annotations.rollback(mutation) {
                        self.annotationRevision += 1
                        self.playerMessage = errorText
                        if song.id == self.current?.id { self.updateNowPlaying() }
                    }
                }
            }
        }
    }

    func toggleStar(album: Album) {
        guard isOnline, let client else {
            playerMessage = "Conecte-se à biblioteca para salvar curtidas."
            return
        }
        let nextStarred = !isAlbumStarred(album)
        if nextStarred { starredAlbums.insert(album.id) } else { starredAlbums.remove(album.id) }
        annotationRevision += 1
        Task { [weak self] in
            do {
                if nextStarred {
                    try await client.star(albumIDs: [album.id])
                } else {
                    try await client.unstar(albumIDs: [album.id])
                }
            } catch {
                await MainActor.run { [weak self] in
                    guard let self else { return }
                    if nextStarred { self.starredAlbums.remove(album.id) } else { self.starredAlbums.insert(album.id) }
                    self.annotationRevision += 1
                    self.playerMessage = "Não foi possível salvar a curtida do álbum."
                }
            }
        }
    }

    func reconcileStarred() async {
        guard isOnline, let client else { return }
        guard let starred = try? await client.starred() else { return }
        let songIDs = Set(starred.songs.map(\.id))
        var ratings: [String: Int] = [:]
        for song in starred.songs {
            if let r = song.userRating { ratings[song.id] = r }
        }
        annotations.reconcile(starredSongIDs: songIDs, ratings: ratings)
        starredAlbums = Set(starred.albums.map(\.id))
        annotationRevision += 1
        updateNowPlaying()
    }

    // MARK: Letras Unificadas & Tradução

    func reloadLyrics() {
        guard let song = current, !isPodcast, !isRadio else { return }
        loadLyrics(song, ignoreCache: true)
    }

    func adjustLyricOffset(byMs delta: Int) {
        guard let song = current, !isPodcast, !isRadio else { return }
        let songId = song.id
        let next = (cachedLyricOffsets[songId] ?? 0) + delta
        if next == 0 {
            cachedLyricOffsets.removeValue(forKey: songId)
        } else {
            cachedLyricOffsets[songId] = next
        }
        lyricOffsetMs = next
        let resolver = lyricsResolver
        Task { await resolver.setOffset(for: songId, ms: next) }
        schedulePersistence(immediate: true)
    }

    func resetLyricOffset() {
        guard let song = current, !isPodcast, !isRadio else { return }
        cachedLyricOffsets.removeValue(forKey: song.id)
        lyricOffsetMs = 0
        let resolver = lyricsResolver
        Task { await resolver.setOffset(for: song.id, ms: 0) }
        schedulePersistence(immediate: true)
    }

    func translateCurrentLyrics(to languageCode: String) {
        guard let song = current, let resolved = resolvedLyrics, !isPodcast, !isRadio else { return }
        translationTask?.cancel()
        translationError = nil
        translationLoading = true
        let translator = lyricsTranslator
        let config = OllamaTranslationConfig(endpoint: ollamaEndpoint, model: ollamaModel)

        translationTask = Task {
            do {
                let result = try await translator.translate(
                    song: song,
                    resolved: resolved,
                    targetLang: languageCode,
                    ollama: config.isConfigured ? config : nil
                )
                guard !Task.isCancelled, current?.id == song.id else { return }
                translatedLyrics = result
                translationLoading = false
            } catch is CancellationError {
                return
            } catch {
                guard !Task.isCancelled, current?.id == song.id else { return }
                translationError = error.localizedDescription
                translationLoading = false
            }
        }
    }

    func clearLyricsTranslation() {
        translationTask?.cancel()
        translationTask = nil
        translatedLyrics = nil
        translationError = nil
        translationLoading = false
    }

    private func loadLyrics(_ song: Song, ignoreCache: Bool = false) {
        lyricTask?.cancel()
        clearLyricsTranslation()
        lyrics = nil
        resolvedLyrics = nil
        lyricsLoading = false
        lyricOffsetMs = cachedLyricOffsets[song.id] ?? 0
        guard !isPodcast, !isRadio else { return }

        lyricsLoading = true
        let identity = connection?.identity ?? "default"
        let currentClient = client
        let allowRemote = isOnline
        let resolver = lyricsResolver
        let offlineStore = offline

        lyricTask = Task {
            let offlineData: Lyrics? = ignoreCache ? nil : await offlineStore.lyrics(for: song, identity: identity)
            let resolved = await resolver.resolve(
                song: song,
                client: currentClient,
                identity: identity,
                offlineLyrics: offlineData,
                allowRemote: allowRemote,
                ignoreCache: ignoreCache
            )
            guard !Task.isCancelled, current?.id == song.id else { return }
            resolvedLyrics = resolved
            lyrics = resolved?.primary
            lyricsLoading = false
        }
    }

    // MARK: Downloads

    func download(_ song: Song) async {
        guard isOnline, let client, localFiles[song.id] == nil, downloading.insert(song.id).inserted else { return }
        let identity = client.connection.identity
        defer {
            if connection?.identity == identity { _ = downloading.remove(song.id) }
        }
        do {
            async let storedLyrics = try? client.lyrics(song.id)
            let temporary = try await client.download(song.id)
            let saved = try await offline.save(song, from: temporary, lyrics: await storedLyrics, identity: identity)
            if connection?.identity == identity {
                localFiles[song.id] = saved
                let stored = (try? saved.resourceValues(forKeys: [.fileSizeKey]).fileSize).map { song.withFileSize(Int64($0)) } ?? song
                downloadedTracks = orderedDownloads(downloadedTracks.filter { $0.id != song.id } + [stored])
            }
        } catch {
            if connection?.identity == identity { statusMessage = "Não foi possível baixar esta faixa. Tente novamente." }
        }
    }

    func removeDownload(_ song: Song) async {
        guard let identity = connection?.identity, current?.id != song.id else { return }
        do {
            try await offline.remove(song, identity: identity)
            guard connection?.identity == identity else { return }
            localFiles[song.id] = nil
            downloadedTracks.removeAll { $0.id == song.id }
        } catch {
            if connection?.identity == identity { statusMessage = "Não foi possível remover este download." }
        }
    }

    // MARK: Persistência de Sessão & Ordenações

    func updatePersistedSorts(
        albumSortRaw: String? = nil,
        songsSort: SongSort? = nil,
        downloadsSort: SongSort? = nil,
        playlistSort: SongSort? = nil
    ) {
        if let albumSortRaw { persistedAlbumSortRaw = albumSortRaw }
        if let songsSort { persistedSongsSort = songsSort }
        if let downloadsSort { persistedDownloadsSort = downloadsSort }
        if let playlistSort { persistedPlaylistSort = playlistSort }
        schedulePersistence(immediate: true)
    }

    func flushPersistenceSync() {
        persistTask?.cancel()
        persistTask = nil
        guard let identity = connection?.identity else { return }
        PlaybackPersistence.writeSync(buildPersistedState(), identity: identity)
    }

    private func buildPersistedState() -> PersistedPlaybackState {
        let queueSnapshot = (isPodcast || isRadio) ? PlaybackQueueState() : playbackQueue.persistedState(maxEntries: 500)
        return PersistedPlaybackState(
            queue: queueSnapshot,
            elapsed: (isPodcast || isRadio) ? 0 : elapsed,
            volume: volume,
            albumSort: persistedAlbumSortRaw,
            songsSort: persistedSongsSort,
            downloadsSort: persistedDownloadsSort,
            playlistSort: persistedPlaylistSort,
            lyricOffsetsMs: cachedLyricOffsets,
            pins: pins,
            visibleColumns: Array(visibleColumns),
            lastQueueUpdatedAt: lastQueueUpdatedAt,
            dismissedRemoteQueueAt: dismissedRemoteQueueAt,
            replayGainMode: replayGainMode,
            replayGainPreampDb: replayGainPreampDb,
            pureRandomShuffle: pureRandomShuffle,
            showStarRatings: showStarRatings,
            treatOneStarAsDislike: treatOneStarAsDislike,
            playbackRate: playbackRate,
            ollamaEndpoint: ollamaEndpoint,
            ollamaModel: ollamaModel
        )
    }

    private func schedulePersistence(immediate: Bool) {
        guard let identity = connection?.identity else { return }
        persistTask?.cancel()
        let snapshot = buildPersistedState()
        let store = persistence
        if immediate {
            persistTask = Task.detached(priority: .utility) {
                await store.save(snapshot, identity: identity)
            }
        } else {
            persistTask = Task { [weak self] in
                try? await Task.sleep(for: .seconds(5))
                guard !Task.isCancelled, let self, self.connection?.identity == identity else { return }
                let latest = self.buildPersistedState()
                await store.save(latest, identity: identity)
            }
        }
    }

    private func restorePersistedPlayback(identity: String) async {
        guard let saved = await persistence.load(identity: identity) else { return }
        guard connection?.identity == identity else { return }
        volume = saved.volume
        persistedAlbumSortRaw = saved.albumSort
        persistedSongsSort = saved.songsSort
        persistedDownloadsSort = saved.downloadsSort
        persistedPlaylistSort = saved.playlistSort
        persistedSortsVersion += 1
        cachedLyricOffsets = saved.lyricOffsetsMs
        pins = saved.pins
        visibleColumns = Set(saved.visibleColumns)
        lastQueueUpdatedAt = saved.lastQueueUpdatedAt
        dismissedRemoteQueueAt = saved.dismissedRemoteQueueAt
        replayGainMode = saved.replayGainMode
        replayGainPreampDb = saved.replayGainPreampDb
        pureRandomShuffle = saved.pureRandomShuffle
        showStarRatings = saved.showStarRatings
        treatOneStarAsDislike = saved.treatOneStarAsDislike
        playbackRate = saved.playbackRate
        ollamaEndpoint = saved.ollamaEndpoint
        ollamaModel = saved.ollamaModel
        await lyricsResolver.setManualOffsets(saved.lyricOffsetsMs)

        playbackQueue.restore(saved.queue)
        if let entry = playbackQueue.currentEntry {
            if localFiles[entry.song.id] != nil || isOnline {
                // Restaura a última faixa PAUSADA na posição exata salva.
                startEntry(entry, autoplay: false, resumeAt: saved.elapsed)
            } else {
                // Mantém a faixa selecionada e a posição para retomar assim que reconectar, sem erro prematuro.
                current = entry.song
                duration = entry.song.duration ?? 0
                elapsed = max(0, min(saved.elapsed, duration > 0 ? duration : saved.elapsed))
                loadArtwork(entry.song)
            }
        }
    }

    // MARK: Execução interna do AVQueuePlayer (Gapless + ReplayGain)

    private func computeReplayGain(for song: Song) -> ReplayGainResult {
        guard !song.id.hasPrefix("podcast/"), !song.id.hasPrefix("radio/") else { return .unity }
        let context = ReplayGainCalculator.inferContext(
            entries: playbackQueue.entries,
            currentIndex: playbackQueue.currentIndex,
            shuffle: playbackQueue.shuffle
        )
        return ReplayGainCalculator.calculate(
            replayGain: song.replayGain,
            mode: replayGainMode,
            context: context,
            preampDb: replayGainPreampDb
        )
    }

    private func mediaURL(for song: Song) -> URL? {
        if song.id.hasPrefix("podcast/") {
            return podcastPlayback?.audio
        }
        return localFiles[song.id] ?? (isOnline ? client?.stream(song.id) : nil)
    }

    private func makePlayerItem(for song: Song, url: URL) -> AVPlayerItem {
        let item = AVPlayerItem(url: url)
        item.audioTimePitchAlgorithm = song.id.hasPrefix("podcast/") ? .timeDomain : .spectral
        return item
    }

    private func startEntry(_ entry: QueueEntry, autoplay: Bool, resumeAt: Double?) {
        let song = entry.song
        guard let url = mediaURL(for: song) else {
            playerMessage = "Baixe a faixa ou reconecte a biblioteca para ouvir."
            return
        }

        detachPlayerObservers()
        clearPrequeuedItem()
        playerMessage = nil
        outputDevice = AudioOutputInspector.currentDevice()
        current = song
        currentReplayGain = computeReplayGain(for: song)
        duration = song.duration ?? 0
        elapsed = max(0, min(resumeAt ?? 0, duration > 0 ? duration : (resumeAt ?? 0)))
        pendingRestoreSeek = (resumeAt ?? 0) > 0 ? elapsed : nil

        let item = makePlayerItem(for: song, url: url)
        activePlayerItem = item
        player.removeAllItems()
        player.insert(item, after: nil)
        configureAudioMix(for: item, song: song, attachSpectrum: reactiveWaveform)
        applyPlayerVolume()
        isPlaying = autoplay
        isBuffering = autoplay
        installPlayerObservers(for: item)
        syncPrequeuedNextItem()

        if autoplay {
            playAtConfiguredRate()
        } else {
            player.pause()
        }
        loadLyrics(song)
        loadArtwork(song)
        scrobbledID = nil
        updateNowPlaying()
        schedulePersistence(immediate: true)
        scheduleRemoteQueueSync(immediate: false)
        if autoplay, !song.id.hasPrefix("podcast/"), !song.id.hasPrefix("radio/"), isOnline, let client {
            Task { await client.scrobble(song.id, submission: false) }
        }
    }

    private func clearPrequeuedItem() {
        prequeueAudioMixTask?.cancel()
        prequeueAudioMixTask = nil
        if let existing = prequeuedItem {
            player.remove(existing)
        }
        prequeuedItem = nil
        prequeuedEntry = nil
    }

    /// Mantém a próxima faixa pré-enfileirada no `AVQueuePlayer` para transição gapless real.
    private func syncPrequeuedNextItem() {
        guard !isPodcast, !isRadio, !sleepTimer.isEndOfTrack, let currentItem = player.currentItem else {
            clearPrequeuedItem()
            player.actionAtItemEnd = .pause
            return
        }

        // Quando `repeat == .all && shuffle` está na última faixa, deixamos `handleTrackEnded()` re-embaralhar
        let wrappingShuffledAll: Bool = {
            guard playbackQueue.repeatMode == .all, playbackQueue.shuffle,
                  let idx = playbackQueue.currentIndex else { return false }
            return idx + 1 >= playbackQueue.entries.count && playbackQueue.entries.count > 1
        }()

        // Quando `repeat == .one`, deixamos o `didPlayToEndTime` reiniciar a mesma faixa em 0s sem duplicar stream
        guard !wrappingShuffledAll, playbackQueue.repeatMode != .one,
              let nextEntry = playbackQueue.peekNext(),
              let nextURL = mediaURL(for: nextEntry.song) else {
            clearPrequeuedItem()
            player.actionAtItemEnd = .pause
            return
        }

        if prequeuedEntry?.id == nextEntry.id, let existing = prequeuedItem, player.items().contains(existing) {
            player.actionAtItemEnd = .advance
            return
        }

        clearPrequeuedItem()
        let nextItem = makePlayerItem(for: nextEntry.song, url: nextURL)
        if player.canInsert(nextItem, after: currentItem) {
            player.insert(nextItem, after: currentItem)
            player.actionAtItemEnd = .advance
            prequeuedItem = nextItem
            prequeuedEntry = nextEntry
            configurePrequeuedReplayGain(for: nextItem, song: nextEntry.song)
        } else {
            player.actionAtItemEnd = .pause
        }
    }

    private func configurePrequeuedReplayGain(for item: AVPlayerItem, song: Song) {
        prequeueAudioMixTask?.cancel()
        let rg = computeReplayGain(for: song)
        guard rg.linearGain < 0.9999 else {
            item.audioMix = nil
            return
        }
        prequeueAudioMixTask = Task { [weak self] in
            guard let track = try? await item.asset.loadTracks(withMediaType: .audio).first,
                  let self, !Task.isCancelled, self.prequeuedItem === item else { return }
            item.audioMix = PlaybackSpectrum.makeVolumeMix(for: track, linearVolume: rg.linearGain)
        }
    }

    private func reapplyAudioMixForCurrentAndNext() {
        if let song = current, !isPodcast, !isRadio {
            currentReplayGain = computeReplayGain(for: song)
            configureAudioMix(for: player.currentItem, song: song, attachSpectrum: reactiveWaveform)
        }
        if let nextItem = prequeuedItem, let nextEntry = prequeuedEntry {
            configurePrequeuedReplayGain(for: nextItem, song: nextEntry.song)
        }
    }

    private func scrobbleIfListened(_ elapsed: Double) {
        guard let song = current, scrobbledID != song.id, !isPodcast, !isRadio, isOnline, let client else { return }
        let length = duration > 0 ? duration : (song.duration ?? 0)
        guard length >= 30, elapsed >= min(length / 2, 240) else { return }
        scrobbledID = song.id
        Task { await client.scrobble(song.id, submission: true) }
    }

    private func installPlayerObservers(for item: AVPlayerItem) {
        let identity = ObjectIdentifier(item)
        itemStatusObserver = item.observe(\.status, options: [.initial, .new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in
                guard let self, let currentItem = self.player.currentItem, ObjectIdentifier(currentItem) == identity else { return }
                if currentItem.status == .readyToPlay {
                    if currentItem.duration.seconds.isFinite && currentItem.duration.seconds > 0 {
                        self.duration = currentItem.duration.seconds
                    }
                    if let target = self.pendingRestoreSeek {
                        self.pendingRestoreSeek = nil
                        let clamped = self.duration > 0 ? min(target, self.duration) : target
                        self.elapsed = clamped
                        self.player.seek(
                            to: CMTime(seconds: clamped, preferredTimescale: 600),
                            toleranceBefore: .zero,
                            toleranceAfter: .zero
                        )
                    }
                    self.updateNowPlaying()
                } else if currentItem.status == .failed {
                    self.playerMessage = "O áudio não pôde ser reproduzido. Confira a conexão e tente novamente."
                    self.isBuffering = false
                    self.isPlaying = false
                    self.updateNowPlaying()
                }
            }
        }
        timeControlObserver = player.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in
                guard let self, let currentItem = self.player.currentItem, ObjectIdentifier(currentItem) == identity else { return }
                self.isBuffering = self.isPlaying && self.player.timeControlStatus == .waitingToPlayAtSpecifiedRate
            }
        }
        currentItemObserver = player.observe(\.currentItem, options: [.new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in
                guard let self, let nowCurrent = self.player.currentItem else { return }
                if nowCurrent === self.prequeuedItem {
                    self.handleGaplessAdvance(to: nowCurrent)
                }
            }
        }
        // Intervalo de 100 ms (1/10 s) para sincronia fluida das letras.
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 10), queue: .main) { [weak self] time in
            MainActor.assumeIsolated {
                guard let self, let item = self.player.currentItem else { return }
                if !self.isRadio, self.pendingRestoreSeek == nil, time.seconds.isFinite {
                    self.elapsed = max(0, time.seconds)
                    self.scrobbleIfListened(self.elapsed)
                }
                if !self.isRadio, item.duration.seconds.isFinite && item.duration.seconds > 0 {
                    self.duration = item.duration.seconds
                }
                if self.isPlaying, Date().timeIntervalSince(self.lastTickPersistAt) >= 5 {
                    self.lastTickPersistAt = Date()
                    self.schedulePersistence(immediate: false)
                }
            }
        }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] event in
                guard let endedItem = event.object as? AVPlayerItem else { return }
                let endedID = ObjectIdentifier(endedItem)
                MainActor.assumeIsolated {
                    guard let self else { return }
                    // Se o AVQueuePlayer já promoveu o item pré-enfileirado (gapless), não duplicamos o avanço
                    if let currentItem = self.player.currentItem, currentItem === self.prequeuedItem {
                        self.handleGaplessAdvance(to: currentItem)
                        return
                    }
                    guard let active = self.activePlayerItem, endedID == ObjectIdentifier(active) else { return }
                    self.handleTrackEnded()
                }
            },
            center.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] event in
                guard let failedItem = event.object as? AVPlayerItem else { return }
                let failedID = ObjectIdentifier(failedItem)
                MainActor.assumeIsolated {
                    guard let self, let current = self.player.currentItem, failedID == ObjectIdentifier(current) else { return }
                    self.playerMessage = "A reprodução foi interrompida. Confira sua conexão e tente novamente."
                    self.isPlaying = false
                    self.isBuffering = false
                    self.updateNowPlaying()
                }
            }
        ]
    }

    private func detachPlayerObservers() {
        itemStatusObserver = nil
        timeControlObserver = nil
        currentItemObserver = nil
        if let timeObserver { player.removeTimeObserver(timeObserver); self.timeObserver = nil }
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
    }

    private func configureAudioMix(for item: AVPlayerItem?, song: Song?, attachSpectrum: Bool) {
        spectrumTask?.cancel()
        spectrumTask = nil
        spectrum = nil
        guard let item else { return }
        let linearGain: Float = song.map { computeReplayGain(for: $0).linearGain } ?? 1.0
        let needsVolumeMix = linearGain < 0.9999
        let analyzer = attachSpectrum ? PlaybackSpectrum() : nil
        guard analyzer != nil || needsVolumeMix else {
            item.audioMix = nil
            return
        }
        spectrumTask = Task { [weak self] in
            guard let track = try? await item.asset.loadTracks(withMediaType: .audio).first,
                  let self, self.player.currentItem === item, !Task.isCancelled else { return }
            if let analyzer, let mix = analyzer.makeMix(for: track, linearVolume: linearGain) {
                item.audioMix = mix
                self.spectrum = analyzer
            } else if needsVolumeMix {
                item.audioMix = PlaybackSpectrum.makeVolumeMix(for: track, linearVolume: linearGain)
            } else {
                item.audioMix = nil
            }
        }
    }

    private func stopPlayer() {
        sleepTimer.cancel()
        player.pause()
        clearPrequeuedItem()
        player.removeAllItems()
        activePlayerItem = nil
        configureAudioMix(for: nil, song: nil, attachSpectrum: false)
        detachPlayerObservers()
        lyricTask?.cancel()
        clearLyricsTranslation()
        artworkTask?.cancel()
        remoteSyncTask?.cancel()
        autoplayTask?.cancel()
        autoplayTask = nil
        pendingRestoreSeek = nil
        current = nil
        currentReplayGain = .unity
        artwork = nil
        coverPalette = .fallback
        lyrics = nil
        resolvedLyrics = nil
        lyricsLoading = false
        lyricOffsetMs = 0
        elapsed = 0
        duration = 0
        isPlaying = false
        isBuffering = false
        playerMessage = nil
        podcastPlayback = nil
        activeRadio = nil
        playbackQueue.stopAndClear()
        updateNowPlaying()
    }

    private func updateNowPlaying() {
        nowPlaying.update(
            song: current,
            artwork: artwork,
            elapsed: elapsed,
            duration: duration,
            isPlaying: isPlaying,
            isPodcast: isPodcast,
            isRadio: isRadio,
            playbackRate: isRadio ? 1.0 : playbackRate,
            hasNext: hasNext,
            hasPrevious: hasPrevious,
            shuffle: shuffle,
            repeatMode: repeatMode,
            isStarred: current.map { isStarred($0) } ?? false
        )
    }

    // MARK: Capas & Paleta Dinâmica

    func cover(for song: Song) async -> NSImage? {
        guard let coverArt = song.coverArt else { return nil }
        return await image(coverArt, pixels: 512)
    }

    /// Capa já em memória, sem rede nem disco: permite desenhar na hora ao voltar para uma tela.
    func cachedImage(_ coverArt: String, pixels: Int) -> NSImage? {
        guard let identity = connection?.identity else { return nil }
        return coverCache.object(forKey: "\(identity)/\(coverArt)@\(pixels)" as NSString)
    }

    /// Capa em memória, depois em disco e só então no servidor. Pedidos iguais compartilham a mesma requisição
    /// e a imagem é decodificada fora da thread principal, para a rolagem não travar.
    func image(_ coverArt: String, pixels: Int) async -> NSImage? {
        guard let client else { return nil }
        let identity = client.connection.identity
        let key = "\(identity)/\(coverArt)@\(pixels)"
        if let cached = coverCache.object(forKey: key as NSString) { return cached }
        if coverMisses.contains(key) { return nil }
        let task: Task<DecodedCover?, Never>
        if let running = coverRequests[key] {
            task = running
        } else {
            let disk = coverDisk
            let online = isOnline
            task = Task.detached(priority: .userInitiated) {
                var data = await disk.read(identity: identity, id: coverArt, pixels: pixels)
                if data == nil, online, let fetched = await client.artwork(coverArt, size: pixels) {
                    await disk.write(fetched, identity: identity, id: coverArt, pixels: pixels)
                    data = fetched
                }
                guard let data else { return nil }
                return DecodedCover(data: data, pixels: pixels)
            }
            coverRequests[key] = task
        }
        let decoded = await task.value
        coverRequests[key] = nil
        guard let decoded else {
            if isOnline, !Task.isCancelled { coverMisses.insert(key) }
            return nil
        }
        guard connection?.identity == identity else { return nil }
        let image = NSImage(cgImage: decoded.image, size: NSSize(width: decoded.image.width, height: decoded.image.height))
        coverCache.setObject(image, forKey: key as NSString, cost: decoded.image.width * decoded.image.height * 4)
        return image
    }

    private func loadArtwork(_ song: Song) {
        artworkTask?.cancel()
        artwork = nil
        coverPalette = .fallback
        if let podcastPlayback {
            guard let cover = podcastPlayback.cover else { return }
            let key = cover.absoluteString
            if let cached = coverCache.object(forKey: key as NSString) {
                artwork = cached
                updatePalette(for: cached, key: key, songID: song.id)
                updateNowPlaying()
                return
            }
            artworkTask = Task {
                let request = URLRequest(url: cover, timeoutInterval: 10)
                guard let (data, response) = try? await URLSession.shared.data(for: request),
                      (response as? HTTPURLResponse)?.statusCode == 200,
                      response.mimeType?.hasPrefix("image/") == true, data.count <= 1_048_576,
                      !Task.isCancelled, current?.id == song.id, let image = NSImage(data: data) else { return }
                coverCache.setObject(image, forKey: key as NSString, cost: data.count)
                artwork = image
                updatePalette(for: image, key: key, songID: song.id)
                updateNowPlaying()
            }
            return
        }
        guard let coverArt = song.coverArt else { return }
        let paletteKey = "\(connection?.identity ?? "")/\(coverArt)"
        artworkTask = Task {
            let image = await cover(for: song)
            guard !Task.isCancelled, current?.id == song.id else { return }
            artwork = image
            if let image {
                updatePalette(for: image, key: paletteKey, songID: song.id)
            }
            updateNowPlaying()
        }
    }

    private func updatePalette(for image: NSImage, key: String, songID: String) {
        guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return }
        Task { [weak self] in
            let extracted = await ArtworkPaletteExtractor.shared.extract(key: key, cgImage: cgImage)
            await MainActor.run { [weak self] in
                guard let self, self.current?.id == songID else { return }
                self.coverPalette = extracted
            }
        }
    }
}

/// Capa decodificada em tamanho reduzido (ImageIO), pronta para virar `NSImage` na thread principal.
private struct DecodedCover: @unchecked Sendable {
    let image: CGImage

    init?(data: Data, pixels: Int) {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: max(pixels, 64),
        ]
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        self.image = image
    }
}
