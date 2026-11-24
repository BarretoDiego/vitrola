import DiscotecaCore
import SwiftUI

struct TrackLibrary: View {
    let library: LibraryStore
    let onlyDownloads: Bool
    let connect: () -> Void
    let search: String
    @Binding var selectedAlbum: Song?
    var embedded = false
    @Environment(\.colorScheme) private var scheme
    @State private var browseArtists = false
    @State private var artistFilter: String?

    private var source: [Song] { onlyDownloads ? library.downloadedTracks : library.tracks }

    private var songs: [Song] {
        let terms = search.split(whereSeparator: \.isWhitespace)
        guard selectedAlbum != nil || !terms.isEmpty else { return source }
        return source.filter { song in
            if let album = selectedAlbum {
                guard song.album == album.album else { return false }
                if let id = album.albumId, let songAlbumId = song.albumId {
                    guard songAlbumId == id else { return false }
                } else {
                    guard song.artist == album.artist else { return false }
                }
            }
            let searchable = "\(song.title) \(song.detail) \(song.genre ?? "")"
            return terms.allSatisfy { searchable.localizedStandardContains(String($0)) }
        }
    }

    var body: some View {
        let visible = songs
        return VStack(spacing: 0) {
            if let message = library.statusMessage {
                Label(message, systemImage: "info.circle")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .background(.bar)
            }
            if let album = selectedAlbum {
                HStack(spacing: 10) {
                    Button("Todos os álbuns", systemImage: "chevron.left") { selectedAlbum = nil }
                        .buttonStyle(.borderless)
                    Text(album.album ?? album.title).font(.headline).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 18)
                .padding(.vertical, 10)
                if let size = downloadSizeText(visible) {
                    Text(size).font(.caption).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 18).padding(.bottom, 8)
                }
            } else {
                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(onlyDownloads ? "Downloads" : artistFilter ?? (browseArtists ? "Artistas" : "Músicas"))
                            .font(.system(size: 33, weight: .bold)).tracking(-1.2)
                            .lineLimit(1).accessibilityAddTraits(.isHeader)
                        if !visible.isEmpty && (!browseArtists || artistFilter != nil || onlyDownloads) {
                            let tracks = onlyDownloads ? visible : artistFilter.map { name in visible.filter { $0.artist == name } } ?? visible
                            Text(trackSummary(tracks)).font(.callout).foregroundStyle(.secondary)
                        }
                    }
                    Spacer(minLength: 0)
                    if !onlyDownloads, !visible.isEmpty || artistFilter != nil {
                        if artistFilter != nil {
                            Button("Todos os artistas", systemImage: "chevron.left") { artistFilter = nil }
                                .buttonStyle(.borderless)
                        } else {
                            Picker("Visualização", selection: $browseArtists) {
                                Text("Faixas").tag(false)
                                Text("Artistas").tag(true)
                            }
                            .labelsHidden().pickerStyle(.segmented).fixedSize()
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 19)
                .padding(.vertical, 13)
            }
            if library.connection == nil && !library.isLoading && search.isEmpty && !onlyDownloads {
                ContentUnavailableView {
                    Label("Biblioteca desconectada", systemImage: "music.note.list")
                } actions: {
                    Button("Conectar biblioteca", action: connect).buttonStyle(.borderedProminent)
                }
            } else if library.isLoading && visible.isEmpty {
                ProgressView("Atualizando biblioteca…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if visible.isEmpty {
                if !search.isEmpty {
                    ContentUnavailableView.search(text: search)
                } else {
                    ContentUnavailableView(
                        onlyDownloads ? "Nenhuma faixa baixada" : "Nenhuma faixa disponível",
                        systemImage: onlyDownloads ? "arrow.down.circle" : "music.note.list",
                        description: Text(onlyDownloads ? "Use o botão de download ao lado de uma faixa." : "O catálogo de músicas aparece assim que o Navidrome indexar seus arquivos.")
                    )
                }
            } else {
                if let artistFilter, !onlyDownloads, selectedAlbum == nil {
                    let matches = visible.filter { $0.artist == artistFilter }
                    if matches.isEmpty {
                        ContentUnavailableView.search(text: search).frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else {
                        trackList(matches)
                    }
                } else if browseArtists && !onlyDownloads && selectedAlbum == nil {
                    artistList(visible)
                } else {
                    trackList(visible)
                }
            }
        }
        .onChange(of: library.connection?.identity) { _, _ in artistFilter = nil }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(DiscotecaPalette(scheme: scheme).surface.opacity(0.75), in: RoundedRectangle(cornerRadius: 21))
        .clipShape(RoundedRectangle(cornerRadius: 21))
        .overlay(RoundedRectangle(cornerRadius: 21).strokeBorder(DiscotecaPalette(scheme: scheme).border).allowsHitTesting(false))
        .padding(.horizontal, embedded ? 0 : 23)
    }

    private func trackSummary(_ tracks: [Song]) -> String {
        let count = tracks.count.formatted() + (tracks.count == 1 ? " faixa" : " faixas")
        return [count, downloadSizeText(tracks)].compactMap { $0 }.joined(separator: " · ")
    }

    private func artistList(_ tracks: [Song]) -> some View {
        let groups = Dictionary(grouping: tracks) { $0.artist ?? "" }
        let names = groups.keys.filter { !$0.isEmpty }.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        return ScrollView {
            LazyVStack(spacing: 4) {
                ForEach(names, id: \.self) { artist in
                    Button {
                        artistFilter = artist
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "person.crop.circle").foregroundStyle(.secondary)
                            Text(artist).font(.callout.weight(.semibold)).lineLimit(1)
                            Spacer(minLength: 10)
                            Text(trackSummary(groups[artist] ?? [])).font(.caption).foregroundStyle(.secondary)
                            Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.secondary)
                        }
                        .padding(10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(DiscotecaPressStyle())
                }
            }
            .padding(8)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private func trackList(_ visible: [Song]) -> some View {
        let palette = DiscotecaPalette(scheme: scheme)
        return GeometryReader { geometry in
            let wide = geometry.size.width >= 645
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    Text("Faixa").frame(maxWidth: .infinity, alignment: .leading)
                    if wide {
                        Text("Artista").frame(width: metadataWidth(geometry), alignment: .leading)
                        Text("Álbum").frame(width: metadataWidth(geometry), alignment: .leading)
                    }
                    Text("Duração").frame(width: 54, alignment: .trailing)
                    Text("Tamanho").frame(width: 83, alignment: .trailing)
                    Text("Offline").frame(width: 49)
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 18)
                .padding(.vertical, 8)
                .accessibilityHidden(true)
                Divider()
                ScrollView {
                    LazyVStack(spacing: 4) {
                        ForEach(visible) { song in
                            let current = library.current?.id == song.id
                            HStack(spacing: 12) {
                                Button {
                                    if current { library.togglePlayback() }
                                    else { library.play(song, in: visible) }
                                } label: {
                                    HStack(spacing: 9) {
                                        LibraryCover(library: library, song: song, size: 34)
                                            .overlay {
                                                Image(systemName: current && library.isPlaying ? "pause.fill" : "play.fill")
                                                    .font(.system(size: 9, weight: .semibold))
                                                    .foregroundStyle(palette.accentInk)
                                                    .frame(width: 20, height: 20)
                                                    .background(Color.black.opacity(0.62), in: Circle())
                                                    .accessibilityHidden(true)
                                            }
                                        VStack(alignment: .leading, spacing: 3) {
                                            Text(song.title).font(.callout.weight(.semibold)).lineLimit(1)
                                            if !wide && !song.detail.isEmpty {
                                                Text(song.detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                            }
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(DiscotecaPressStyle())
                                .accessibilityLabel("\(current && library.isPlaying ? "Pausar" : "Reproduzir") \(song.title)")
                                .accessibilityHint(song.detail)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                if wide {
                                    metadata(song.artist, width: metadataWidth(geometry))
                                    metadata(song.album, width: metadataWidth(geometry))
                                }
                                Text(song.duration.map(formatDuration) ?? "—")
                                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                                    .frame(width: 54, alignment: .trailing)
                                Text(downloadSizeText(song) ?? "—")
                                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                                    .frame(width: 83, alignment: .trailing)
                                download(song).frame(width: 49)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(current ? palette.accentSoft : palette.surface.opacity(0.65),
                                        in: RoundedRectangle(cornerRadius: 11))
                        }
                    }
                    .padding(8)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
    }

    private func metadataWidth(_ geometry: GeometryProxy) -> CGFloat {
        min(166, geometry.size.width * 0.17)
    }

    private func metadata(_ value: String?, width: CGFloat) -> some View {
        Text(value ?? "—")
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .frame(width: width, alignment: .leading)
    }

    @ViewBuilder private func download(_ song: Song) -> some View {
        if library.localFiles[song.id] != nil {
            Image(systemName: "checkmark.circle.fill")
                .foregroundStyle(.green)
                .accessibilityLabel("Disponível offline")
                .contextMenu {
                    Button("Remover download", role: .destructive) {
                        Task { await library.removeDownload(song) }
                    }
                    .disabled(library.current?.id == song.id)
                }
        } else if library.downloading.contains(song.id) {
            ProgressView().controlSize(.small)
                .accessibilityLabel("Baixando \(song.title)")
        } else {
            Button {
                Task { await library.download(song) }
            } label: {
                Image(systemName: "arrow.down.circle")
            }
            .buttonStyle(.borderless)
            .disabled(!library.isOnline)
            .help("Baixar arquivo original de \(song.title)")
            .accessibilityLabel("Baixar \(song.title)")
        }
    }
}

func formatDuration(_ time: Double) -> String {
    guard time.isFinite, time >= 0, time < Double(Int.max) else { return "0:00" }
    let total = Int(time)
    if total >= 3600 { return String(format: "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60) }
    return String(format: "%d:%02d", total / 60, total % 60)
}
