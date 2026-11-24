import DiscotecaCore
import Foundation
import Observation

@MainActor
@Observable
final class PodcastStore {
    private(set) var shows: [PodcastShow] = []
    private(set) var isLoading = false
    private(set) var isAvailable = false
    private(set) var loadError: String?
    private(set) var requestError: String?
    private(set) var submissions: Set<String> = []

    @ObservationIgnored private var client: PodcastClient?
    @ObservationIgnored private var revision = 0
    @ObservationIgnored private var loadTask: Task<Void, Never>?

    var hasPendingDownloads: Bool {
        shows.contains { $0.episodes.contains { $0.status == .queued || $0.status == .downloading } }
    }

    func configure(address: String?) async {
        let next = address.flatMap { try? PodcastClient(address: $0) }
        if next?.base != client?.base {
            revision += 1
            loadTask?.cancel()
            loadTask = nil
            shows = []
            submissions = []
            isLoading = false
            isAvailable = false
            requestError = nil
            loadError = nil
            client = next
        }
        await reload()
    }

    func reload() async {
        guard let client else { return }
        if let loadTask {
            await loadTask.value
            return
        }
        let stamp = revision
        isLoading = true
        let task = Task { await fetch(client, revision: stamp) }
        loadTask = task
        await task.value
    }

    private func fetch(_ client: PodcastClient, revision stamp: Int) async {
        defer {
            if stamp == revision {
                isLoading = false
                loadTask = nil
            }
        }

        do {
            let catalog = try await client.catalog()
            guard !Task.isCancelled, stamp == revision else { return }
            shows = catalog
            isAvailable = true
            loadError = nil
        } catch {
            guard !Task.isCancelled, stamp == revision else { return }
            loadError = (error as? PodcastError)?.localizedDescription ?? PodcastError.unavailable.localizedDescription
        }
    }

    func requestDownload(_ episode: PodcastEpisode, in show: PodcastShow) async {
        let key = episode.track(in: show).id
        guard let client, submissions.insert(key).inserted else { return }
        let stamp = revision
        requestError = nil
        defer { if stamp == revision { _ = submissions.remove(key) } }
        do {
            try await client.requestDownload(showID: show.id, episodeID: episode.id)
            await loadTask?.value
            guard stamp == revision else { return }
            await reload()
        } catch {
            guard !Task.isCancelled, stamp == revision else { return }
            requestError = (error as? PodcastError)?.localizedDescription ?? PodcastError.unavailable.localizedDescription
        }
    }

    func mediaURL(_ path: String?) -> URL? {
        client?.mediaURL(path)
    }
}
