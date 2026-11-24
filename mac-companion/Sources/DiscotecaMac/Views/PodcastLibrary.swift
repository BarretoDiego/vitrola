import DiscotecaCore
import SwiftUI

struct PodcastLibrary: View {
    let store: PodcastStore
    let library: LibraryStore
    let address: String?
    let search: String
    let configure: () -> Void

    @State private var selectedShowID: String?
    @State private var downloadedOnly = false
    @State private var page = 1
    private let pageSize = 30
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var term: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            heading
            if address == nil {
                ContentUnavailableView {
                    Label("Conecte a Discoteca", systemImage: "antenna.radiowaves.left.and.right")
                } description: {
                    Text("Use o endereço da Discoteca no homelab para acessar os programas.")
                } actions: {
                    Button("Configurar endereço", action: configure).buttonStyle(.borderedProminent)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let error = store.loadError, !store.isAvailable {
                ContentUnavailableView {
                    Label("Catálogo indisponível", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error)
                } actions: {
                    Button("Tentar novamente") { Task { await store.reload() } }.buttonStyle(.borderedProminent)
                    Button("Configurar endereço", action: configure)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if !store.isAvailable {
                ProgressView("Buscando episódios…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if store.shows.isEmpty {
                ContentUnavailableView("Nenhum programa disponível", systemImage: "mic",
                                       description: Text("Os programas aparecem aqui quando o homelab termina de indexá-los."))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                catalog
            }
        }
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task(id: address) { await store.configure(address: address) }
        .onChange(of: search) { _, _ in page = 1 }
        .onChange(of: downloadedOnly) { _, _ in page = 1 }
        .onChange(of: selectedShowID) { _, _ in page = 1 }
        .task(id: store.hasPendingDownloads) {
            guard store.hasPendingDownloads else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(7)) } catch { return }
                await store.reload()
            }
        }
    }

    private var heading: some View {
        let summary = store.isAvailable
            ? [catalogCount(store.shows.count, "programa", "programas"),
               catalogCount(store.shows.reduce(0) { $0 + $1.episodes.count }, "episódio", "episódios")].joined(separator: " · ")
            : nil
        return CatalogHeading(title: "Podcasts", subtitle: summary) {
            Button("Configurar podcasts", systemImage: "gearshape", action: configure)
                .labelStyle(.iconOnly).buttonStyle(.bordered).buttonBorderShape(.circle)
                .help("Configurar o endereço dos podcasts")
        }
    }

    private var catalog: some View {
        let shows = store.shows
        let results = shows.map { show in
            let matchesShow = show.title.localizedStandardContains(term)
            return EpisodeGroup(show: show, episodes: show.episodes.filter { episode in
                (!downloadedOnly || episode.status == .ready)
                    && (term.isEmpty || matchesShow || episode.title.localizedStandardContains(term)
                        || episode.number == term.trimmingCharacters(in: CharacterSet(charactersIn: "#")))
            })
        }
        let chosen = results.first(where: { $0.id == selectedShowID })
        let displayed = (term.isEmpty ? chosen : chosen.flatMap { $0.episodes.isEmpty ? nil : $0 })
            ?? results.first(where: { !$0.episodes.isEmpty }) ?? results.first
        return VStack(alignment: .leading, spacing: 10) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 9) {
                    ForEach(results) { group in
                        programCard(group, selected: group.id == displayed?.id).frame(minWidth: 170)
                    }
                }
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 9), GridItem(.flexible())], spacing: 9) {
                    ForEach(results) { group in programCard(group, selected: group.id == displayed?.id) }
                }
            }
            if let message = store.requestError ?? store.loadError {
                Label(message, systemImage: "exclamationmark.circle").font(.caption).foregroundStyle(.secondary)
            }
            if let displayed {
                episodes(displayed)
            }
        }
    }

    private func programCard(_ group: EpisodeGroup, selected: Bool) -> some View {
        Button {
            if !term.isEmpty && group.episodes.isEmpty { return }
            selectedShowID = group.id
        } label: {
            HStack(spacing: 9) {
                CatalogCover(url: store.mediaURL(group.show.coverUrl), icon: "mic.fill").frame(width: 41)
                VStack(alignment: .leading, spacing: 4) {
                    Text(group.show.title).font(.callout.weight(.semibold)).lineLimit(2)
                    Text(catalogCount(group.show.episodes.count, "episódio", "episódios"))
                        .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 1)
                if selected {
                    Image(systemName: "checkmark.circle.fill").font(.caption).foregroundStyle(palette.accent)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 43, alignment: .leading)
            .padding(9)
            .background(selected ? palette.accentSoft : palette.surface, in: RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(selected ? palette.accent.opacity(0.62) : palette.border))
        }
        .buttonStyle(DiscotecaPressStyle())
        .disabled(!term.isEmpty && group.episodes.isEmpty)
        .accessibilityLabel(group.show.title)
        .accessibilityValue(catalogCount(group.show.episodes.count, "episódio", "episódios"))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func episodes(_ group: EpisodeGroup) -> some View {
        let lastPage = max(1, (group.episodes.count + pageSize - 1) / pageSize)
        let current = min(page, lastPage)
        let offset = (current - 1) * pageSize
        let size = group.episodes.count == group.show.episodes.count ? downloadSizeText(group.show.sizeBytes, estimated: group.show.sizeEstimated == true,
                                    partial: group.show.sizedCount.map { $0 < group.show.episodes.count } ?? false)
            : nil
        return VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(group.show.title).font(.title3.bold()).accessibilityAddTraits(.isHeader)
                    let count = catalogCount(group.episodes.count, "episódio", "episódios")
                    Text([count, size].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 4)
                Toggle("Baixados", isOn: $downloadedOnly).toggleStyle(.checkbox)
                    .help("Mostrar apenas episódios salvos no Homelab")
            }
            .padding(.bottom, 3)
            if group.episodes.isEmpty {
                ContentUnavailableView(term.isEmpty && downloadedOnly ? "Nenhum episódio baixado" : "Nenhum episódio encontrado",
                                       systemImage: "mic", description: Text(term.isEmpty ? "Confira outro programa ou filtro." : "Tente outra busca."))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing: 5) {
                        ForEach(group.episodes.dropFirst(offset).prefix(pageSize)) { episode in
                            episodeRow(episode, in: group.show)
                        }
                    }
                }
                .scrollBounceBehavior(.basedOnSize)
                .id("\(group.id)/\(current)")
                CatalogPaging(page: current, totalPages: lastPage,
                              status: "\(offset + 1)–\(min(offset + pageSize, group.episodes.count)) de \(group.episodes.count.formatted(.number.locale(Locale(identifier: "pt_BR"))))") {
                    page = current + $0
                }
            }
        }
        .padding(13).discotecaPanel(palette)
    }

    private func episodeRow(_ episode: PodcastEpisode, in show: PodcastShow) -> some View {
        let track = episode.track(in: show)
        let current = library.current?.id == track.id
        let url = episode.status == .ready ? store.mediaURL(episode.audioUrl) : nil

        return HStack(spacing: 12) {
            Group {
                if let number = episode.number {
                    Text("#" + number).font(.caption2.monospacedDigit().weight(.semibold))
                        .foregroundStyle(palette.accent)
                        .padding(.horizontal, 6).padding(.vertical, 4)
                        .background(palette.accentSoft, in: Capsule())
                } else {
                    Color.clear.frame(height: 1).accessibilityHidden(true)
                }
            }
            .frame(width: 51, alignment: .leading)
            VStack(alignment: .leading, spacing: 4) {
                Text(displayTitle(episode.title)).font(.callout.weight(.semibold)).lineLimit(2)
                    .help(episode.title)
                let metadata = [formattedDate(episode.publishedAt), episode.durationSeconds.map(formatDuration),
                                downloadSizeText(episode.sizeBytes, estimated: episode.sizeEstimated == true) ?? "Tamanho indisponível"]
                    .compactMap { $0 }.joined(separator: " · ")
                if !metadata.isEmpty {
                    Text(metadata).font(.caption.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if current && library.isPlaying {
                Image(systemName: "waveform").foregroundStyle(palette.accent)
                    .accessibilityLabel("Em reprodução")
            }
            if let url {
                Button(current && library.isPlaying ? "Pausar" : "Ouvir",
                       systemImage: current && library.isPlaying ? "pause.fill" : "play.fill") {
                    if current { library.togglePlayback() }
                    else { library.playPodcast(track, url: url, cover: store.mediaURL(show.coverUrl)) }
                }
                .buttonStyle(CatalogActionStyle(prominent: true))
                .help("Reproduzir \(episode.title)")
            } else {
                episodeAction(episode, trackID: track.id, in: show)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(current ? palette.accentSoft : palette.glass.opacity(0.78), in: RoundedRectangle(cornerRadius: 11))
    }

    @ViewBuilder private func episodeAction(_ episode: PodcastEpisode, trackID: String, in show: PodcastShow) -> some View {
        if store.submissions.contains(trackID) || episode.status == .queued || episode.status == .downloading {
            HStack(spacing: 6) {
                ProgressView().controlSize(.mini)
                Text(episode.status == .downloading ? "Baixando" : "Na fila").font(.caption.weight(.medium))
            }
            .foregroundStyle(.secondary)
        } else if episode.status == .ready {
            Label("Áudio indisponível", systemImage: "exclamationmark.circle").font(.caption).foregroundStyle(.secondary)
        } else {
            Button(episode.status == .error ? "Tentar de novo" : "Baixar", systemImage: "arrow.down.to.line") {
                Task { await store.requestDownload(episode, in: show) }
            }
            .buttonStyle(CatalogActionStyle())
            .help("Salvar \(episode.title) no homelab")
            .accessibilityLabel("\(episode.status == .error ? "Repetir download de" : "Baixar no homelab") \(episode.title)")
        }
    }

    private func displayTitle(_ title: String) -> String {
        let short = title
            .replacingOccurrences(of: #"^NerdCast\s+\d+[a-z]?\s*[-–—:]\s*"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"\s*[-–—/]+\s*(?:DESCE A LETRA SHOW|DL\s*SHOW)\s*#?\d+\s*$"#,
                                  with: "", options: [.regularExpression, .caseInsensitive])
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return short.isEmpty ? title : short
    }

    private func formattedDate(_ value: String?) -> String? {
        guard let value else { return nil }
        let parts = value.prefix(10).split(separator: "-")
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              parts.allSatisfy({ Int($0) != nil }) else { return nil }
        return "\(parts[2])/\(parts[1])/\(parts[0])"
    }

    private struct EpisodeGroup: Identifiable {
        let show: PodcastShow
        let episodes: [PodcastEpisode]
        var id: String { show.id }
    }
}
