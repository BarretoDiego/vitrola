import AppKit
import AVFoundation
import DiscotecaCore
import Foundation
import ImageIO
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
    private(set) var statusMessage: String?
    private(set) var playerMessage: String?
    private(set) var current: Song?
    private(set) var artwork: NSImage?
    private(set) var lyrics: Lyrics?
    private(set) var lyricsLoading = false
    private(set) var elapsed = 0.0
    private(set) var duration = 0.0
    private(set) var isPlaying = false
    private(set) var isBuffering = false
    /// Verdadeiro entre o clique em tocar e a faixa começar a carregar (ex.: buscando as faixas de um álbum).
    private(set) var isPreparing = false

    var volume: Double = 0.8 {
        didSet { player.volume = Float(volume) }
    }

    var api: SubsonicClient? { client }
    var hasPrevious: Bool { (queueIndex ?? 0) > 0 }
    var hasNext: Bool { queueIndex.map { $0 + 1 < queue.count } ?? false }
    var isPodcast: Bool { podcastPlayback != nil }
    /// Faixa atual e o que vem depois dela, para o painel "A seguir".
    var upNext: [QueueItem] { queueIndex.map { Array(queue.dropFirst($0 + 1)) } ?? [] }

    @ObservationIgnored private let player = AVPlayer()
    @ObservationIgnored private let offline = OfflineLibrary()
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
    struct QueueItem: Identifiable {
        let id = UUID()
        let song: Song
    }

    private var queue: [QueueItem] = []
    private var queueIndex: Int?
    private var podcastPlayback: PodcastPlayback?
    @ObservationIgnored private var timeObserver: Any?
    @ObservationIgnored private var observers: [NSObjectProtocol] = []
    @ObservationIgnored private var itemStatusObserver: NSKeyValueObservation?
    @ObservationIgnored private var timeControlObserver: NSKeyValueObservation?
    @ObservationIgnored private var lyricTask: Task<Void, Never>?
    @ObservationIgnored private var artworkTask: Task<Void, Never>?
    @ObservationIgnored private var spectrumTask: Task<Void, Never>?
    @ObservationIgnored private var spectrum: PlaybackSpectrum?
    @ObservationIgnored private var reactiveWaveform = false

    private struct PodcastPlayback {
        let audio: URL
        let cover: URL?
    }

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
            await load(next)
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
            stopPlayer()
            client = next
            connection = credentials
            isOnline = true
            downloadedTracks.removeAll()
            localFiles.removeAll()
            downloading.removeAll()
            await load(next)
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
        await load(client)
    }

    private func load(_ client: SubsonicClient) async {
        statusMessage = nil
        let saved = await offline.items(identity: client.connection.identity)
        localFiles = Dictionary(saved.map { ($0.song.id, $0.audio) }, uniquingKeysWith: { value, _ in value })
        downloadedTracks = orderedDownloads(saved.map(\.song))
        do {
            try await client.ping()
            isOnline = true
        } catch {
            isOnline = false
            statusMessage = "Biblioteca indisponível. Os downloads continuam disponíveis neste Mac."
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
            try Keychain.remove()
            stopPlayer()
            client = nil
            connection = nil
            isOnline = false
            downloadedTracks.removeAll()
            localFiles.removeAll()
            downloading.removeAll()
            statusMessage = nil
        } catch { statusMessage = error.localizedDescription }
    }

    func play(_ song: Song, in songs: [Song]) {
        guard canPlay(song) else { return }
        if let index = songs.firstIndex(where: { $0.id == song.id }) {
            podcastPlayback = nil
            queue = songs.map { QueueItem(song: $0) }
            play(at: index)
        }
    }

    /// Toca uma lista a partir do início (ou embaralhada).
    func play(_ songs: [Song], shuffled: Bool = false) {
        let list = shuffled ? songs.shuffled() : songs
        guard let first = list.first, canPlay(first) else { return }
        podcastPlayback = nil
        queue = list.map { QueueItem(song: $0) }
        play(at: 0)
    }

    func playNext(_ songs: [Song]) {
        guard !songs.isEmpty, !isPodcast else { return }
        guard let index = queueIndex else { return play(songs) }
        queue.insert(contentsOf: songs.map { QueueItem(song: $0) }, at: index + 1)
    }

    func enqueue(_ songs: [Song]) {
        guard !songs.isEmpty, !isPodcast else { return }
        guard queueIndex != nil else { return play(songs) }
        queue.append(contentsOf: songs.map { QueueItem(song: $0) })
    }

    func jump(to item: QueueItem) {
        guard let index = queue.firstIndex(where: { $0.id == item.id }) else { return }
        play(at: index)
    }

    func removeFromQueue(_ items: [QueueItem]) {
        let ids = Set(items.map(\.id))
        guard let index = queueIndex else { return }
        let current = queue[index].id
        guard !ids.contains(current) else { return }
        queue.removeAll { ids.contains($0.id) }
        queueIndex = queue.firstIndex { $0.id == current }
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
        podcastPlayback = PodcastPlayback(audio: url, cover: cover)
        queue = [QueueItem(song: episode)]
        play(at: 0)
    }

    func previous() {
        guard let index = queueIndex, index > 0 else { return }
        play(at: index - 1)
    }

    func next() {
        guard let index = queueIndex, index + 1 < queue.count else { return }
        play(at: index + 1)
    }

    func togglePlayback() {
        guard let item = player.currentItem else { return }
        if item.status == .failed, let queueIndex {
            play(at: queueIndex)
            return
        }
        if isPlaying { player.pause() } else {
            if duration > 0 && elapsed >= duration - 0.2 { seek(0) }
            player.play()
        }
        isPlaying.toggle()
    }

    func livePlaybackPosition() -> Double {
        let time = player.currentTime().seconds
        return time.isFinite ? max(0, time) : elapsed
    }

    func setReactiveWaveform(_ enabled: Bool) {
        guard reactiveWaveform != enabled else { return }
        reactiveWaveform = enabled
        configureSpectrum(for: player.currentItem)
    }

    func liveAudioSpectrum() -> SIMD32<Float> {
        spectrum?.levels() ?? .zero
    }

    func seek(_ seconds: Double) {
        guard seconds.isFinite, duration > 0, let item = player.currentItem, item.status == .readyToPlay else { return }
        elapsed = max(0, min(seconds, duration))
        player.seek(to: CMTime(seconds: elapsed, preferredTimescale: 600),
                    toleranceBefore: .zero, toleranceAfter: .zero)
    }

    func seekRelative(_ seconds: Double) {
        seek(elapsed + seconds)
    }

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

    private func play(at index: Int) {
        guard queue.indices.contains(index) else { return }
        let song = queue[index].song
        guard let url = (song.id.hasPrefix("podcast/") ? podcastPlayback?.audio : nil) ?? localFiles[song.id] ?? (isOnline ? client?.stream(song.id) : nil) else {
            playerMessage = "Baixe a faixa ou reconecte a biblioteca para ouvir."
            return
        }

        detachPlayerObservers()
        playerMessage = nil
        queueIndex = index
        current = song
        elapsed = 0
        duration = song.duration ?? 0
        let item = AVPlayerItem(url: url)
        player.replaceCurrentItem(with: item)
        configureSpectrum(for: item)
        player.volume = Float(volume)
        isPlaying = true
        isBuffering = true
        installPlayerObservers(for: item)
        player.play()
        loadLyrics(song)
        loadArtwork(song)
        scrobbledID = nil
        if !song.id.hasPrefix("podcast/"), isOnline, let client {
            Task { await client.scrobble(song.id, submission: false) }
        }
    }

    private func scrobbleIfListened(_ elapsed: Double) {
        guard let song = current, scrobbledID != song.id, !isPodcast, isOnline, let client else { return }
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
                if currentItem.status == .failed {
                    self.playerMessage = "O áudio não pôde ser reproduzido. Confira a conexão e tente novamente."
                    self.isBuffering = false
                    self.isPlaying = false
                }
            }
        }
        timeControlObserver = player.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self] _, _ in
            Task { @MainActor [weak self] in
                guard let self, let currentItem = self.player.currentItem, ObjectIdentifier(currentItem) == identity else { return }
                self.isBuffering = self.isPlaying && self.player.timeControlStatus == .waitingToPlayAtSpecifiedRate
            }
        }
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 4), queue: .main) { [weak self] time in
            MainActor.assumeIsolated {
                guard let self, let item = self.player.currentItem else { return }
                if time.seconds.isFinite {
                    self.elapsed = max(0, time.seconds)
                    self.scrobbleIfListened(self.elapsed)
                }
                if item.duration.seconds.isFinite { self.duration = item.duration.seconds }
            }
        }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] event in
                guard let item = event.object as? AVPlayerItem else { return }
                let identity = ObjectIdentifier(item)
                MainActor.assumeIsolated {
                    guard let self, let current = self.player.currentItem, identity == ObjectIdentifier(current) else { return }
                    self.isPlaying = false
                    self.isBuffering = false
                    self.next()
                }
            },
            center.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] event in
                guard let item = event.object as? AVPlayerItem else { return }
                let identity = ObjectIdentifier(item)
                MainActor.assumeIsolated {
                    guard let self, let current = self.player.currentItem, identity == ObjectIdentifier(current) else { return }
                    self.playerMessage = "A reprodução foi interrompida. Confira sua conexão e tente novamente."
                    self.isPlaying = false
                    self.isBuffering = false
                }
            }
        ]
    }

    private func detachPlayerObservers() {
        itemStatusObserver = nil
        timeControlObserver = nil
        if let timeObserver { player.removeTimeObserver(timeObserver); self.timeObserver = nil }
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
    }

    private func configureSpectrum(for item: AVPlayerItem?) {
        spectrumTask?.cancel()
        spectrumTask = nil
        spectrum = nil
        guard let item else { return }
        guard reactiveWaveform, let analyzer = PlaybackSpectrum() else {
            item.audioMix = nil
            return
        }
        spectrumTask = Task { [weak self] in
            guard let track = try? await item.asset.loadTracks(withMediaType: .audio).first,
                  let self, self.player.currentItem === item, !Task.isCancelled,
                  let mix = analyzer.makeMix(for: track) else { return }
            item.audioMix = mix
            self.spectrum = analyzer
        }
    }

    private func stopPlayer() {
        player.pause()
        player.replaceCurrentItem(with: nil)
        configureSpectrum(for: nil)
        detachPlayerObservers()
        lyricTask?.cancel()
        artworkTask?.cancel()
        current = nil
        artwork = nil
        lyrics = nil
        lyricsLoading = false
        elapsed = 0
        duration = 0
        isPlaying = false
        isBuffering = false
        playerMessage = nil
        podcastPlayback = nil
        queue.removeAll()
        queueIndex = nil
    }

    private func loadLyrics(_ song: Song) {
        lyricTask?.cancel()
        lyrics = nil
        lyricsLoading = false
        guard let client, !isPodcast else { return }

        lyricsLoading = true
        let fetchRemote = isOnline
        lyricTask = Task {
            var result = await offline.lyrics(for: song, identity: client.connection.identity)
            if result == nil, fetchRemote { result = try? await client.lyrics(song.id) }
            guard !Task.isCancelled, current?.id == song.id else { return }
            lyrics = result
            lyricsLoading = false
        }
    }

    func cover(for song: Song) async -> NSImage? {
        guard let coverArt = song.coverArt else { return nil }
        return await image(coverArt, pixels: 256)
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
        if let podcastPlayback {
            guard let cover = podcastPlayback.cover else { return }
            let key = cover.absoluteString as NSString
            if let cached = coverCache.object(forKey: key) {
                artwork = cached
                return
            }
            artworkTask = Task {
                let request = URLRequest(url: cover, timeoutInterval: 10)
                guard let (data, response) = try? await URLSession.shared.data(for: request),
                      (response as? HTTPURLResponse)?.statusCode == 200,
                      response.mimeType?.hasPrefix("image/") == true, data.count <= 1_048_576,
                      !Task.isCancelled, current?.id == song.id, let image = NSImage(data: data) else { return }
                coverCache.setObject(image, forKey: key, cost: data.count)
                artwork = image
            }
            return
        }
        guard song.coverArt != nil else { return }
        artworkTask = Task {
            let image = await cover(for: song)
            guard !Task.isCancelled, current?.id == song.id else { return }
            artwork = image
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
