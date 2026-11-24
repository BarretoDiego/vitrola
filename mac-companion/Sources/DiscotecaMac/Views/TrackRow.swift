import AppKit
import DiscotecaCore
import SwiftUI

/// Linha de faixa: número ou capa à esquerda; passar o mouse mostra o botão de tocar.
struct TrackRow: View {
    enum Lead {
        case number(Int?)
        case cover
    }

    /// Larguras das colunas de artista e álbum na lista de Músicas (o cabeçalho usa as mesmas).
    static let artistColumn: CGFloat = 190
    static let albumColumn: CGFloat = 210
    static let durationColumn: CGFloat = 52

    let library: LibraryStore
    let song: Song
    var lead = Lead.cover
    /// Mostra artista e álbum em colunas (lista de Músicas) em vez de só o artista sob o título.
    var columns = false
    /// Mostra o álbum à direita (playlists, downloads, busca).
    var showAlbum = false
    var showArtist = true
    let play: () -> Void

    @State private var hovered = false
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var isCurrent: Bool { library.current?.id == song.id }
    private var isPlayingNow: Bool { isCurrent && library.isPlaying }

    var body: some View {
        HStack(spacing: 12) {
            leading
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(song.title)
                        .foregroundStyle(isCurrent ? palette.accent : .primary)
                        .lineLimit(1)
                    if showArtist, !columns, let artist = song.artist {
                        Text(artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                status
                Spacer(minLength: 8)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if columns {
                Text(song.artist ?? "").foregroundStyle(.secondary).lineLimit(1)
                    .frame(width: Self.artistColumn, alignment: .leading)
                Text(song.album ?? "").foregroundStyle(.secondary).lineLimit(1)
                    .frame(width: Self.albumColumn, alignment: .leading)
            } else if showAlbum, let album = song.album {
                Text(album).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                    .frame(maxWidth: 220, alignment: .trailing)
            }
            Text(song.duration.map(formatDuration) ?? "")
                .font(.callout.monospacedDigit()).foregroundStyle(.secondary)
                .frame(width: Self.durationColumn, alignment: .trailing)
        }
        .padding(.vertical, 3)
        .contentShape(Rectangle())
        .onHover { hovered = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
        .accessibilityAction(named: isPlayingNow ? "Pausar" : "Tocar") { activate() }
    }

    private func activate() {
        if isCurrent { library.togglePlayback() } else { play() }
    }

    @ViewBuilder private var status: some View {
        if library.downloading.contains(song.id) {
            ProgressView().controlSize(.mini)
        } else if library.localFiles[song.id] != nil {
            Image(systemName: "arrow.down.circle.fill").font(.caption).foregroundStyle(.secondary)
                .help("Disponível offline").accessibilityLabel("Disponível offline")
        }
    }

    private var isCover: Bool {
        if case .cover = lead { return true }
        return false
    }

    private var leading: some View {
        ZStack {
            switch lead {
            case let .number(number):
                Text(number.map(String.init) ?? "")
                    .font(.callout.monospacedDigit()).foregroundStyle(.secondary)
                    .opacity(hovered || isCurrent ? 0 : 1)
            case .cover:
                ArtworkView(library: library, coverArt: song.coverArt, pixels: 128, corner: 5)
                    .overlay { if hovered || isCurrent { Color.black.opacity(0.42).clipShape(RoundedRectangle(cornerRadius: 5)) } }
            }
            if hovered {
                Button(action: activate) {
                    Image(systemName: isPlayingNow ? "pause.fill" : "play.fill").font(.callout)
                        .foregroundStyle(isCover ? Color.white : palette.accent)
                        .frame(width: 30, height: 30).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHidden(true)
            } else if isCurrent {
                Image(systemName: isPlayingNow ? "waveform" : "speaker.fill")
                    .foregroundStyle(isCover ? Color.white : palette.accent)
                    .symbolEffect(.variableColor.iterative, isActive: isPlayingNow)
            }
        }
        .frame(width: 36, height: isCover ? 36 : 28)
    }
}

/// Lista de faixas preguiçosa, com seleção na cor do app, clique duplo/Enter para tocar, setas e menu de contexto.
struct TrackList<Header: View>: View {
    enum Layout {
        /// Números de faixa (página de álbum).
        case album
        /// Capa + artista sob o título e álbum à direita (playlist, downloads).
        case cover
        /// Colunas de título, artista, álbum e duração, com cabeçalho fixo (Músicas).
        case table
    }

    let library: LibraryStore
    let navigator: Navigator
    let songs: [Song]
    var layout = Layout.cover
    /// Chamado quando uma linha aparece; usado para buscar o próximo trecho da biblioteca.
    var onAppearRow: ((Song) -> Void)? = nil
    @ViewBuilder let header: Header

    @State private var selection = Set<String>()
    @State private var anchor: String?
    @FocusState private var focused: Bool
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 0, pinnedViews: layout == .table ? [.sectionHeaders] : []) {
                    header.padding(.horizontal, 24)
                    Section {
                        ForEach(songs) { song in row(song) }
                    } header: {
                        if layout == .table { columnHeader }
                    }
                }
                .padding(.bottom, 16)
            }
            .focusable()
            .focused($focused)
            .focusEffectDisabled()
            .onKeyPress(.return) { playSelection(); return .handled }
            .onKeyPress(.downArrow) { move(1, proxy); return .handled }
            .onKeyPress(.upArrow) { move(-1, proxy); return .handled }
        }
    }

    private func row(_ song: Song) -> some View {
        let selected = selection.contains(song.id)
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        return TrackRow(library: library, song: song,
                        lead: layout == .album ? .number(song.track) : .cover,
                        columns: layout == .table, showAlbum: layout == .cover,
                        showArtist: layout != .album) {
            library.play(song, in: songs)
        }
        .padding(.horizontal, 12)
        .background(selected ? palette.accent.opacity(scheme == .dark ? 0.26 : 0.2) : .clear, in: shape)
        .contentShape(shape)
        .padding(.horizontal, 12)
        .id(song.id)
        .onTapGesture(count: 2) { activate(song) }
        .onTapGesture { click(song) }
        .contextMenu {
            let chosen = selected ? songs.filter { selection.contains($0.id) } : [song]
            SongMenu(library: library, navigator: navigator, songs: chosen)
        }
        .onAppear { onAppearRow?(song) }
    }

    private var columnHeader: some View {
        HStack(spacing: 12) {
            Color.clear.frame(width: 36, height: 1)
            Text("Título").frame(maxWidth: .infinity, alignment: .leading)
            Text("Artista").frame(width: TrackRow.artistColumn, alignment: .leading)
            Text("Álbum").frame(width: TrackRow.albumColumn, alignment: .leading)
            Text("Duração").frame(width: TrackRow.durationColumn, alignment: .trailing)
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)
        .padding(.horizontal, 24)
        .frame(height: 30)
        .background(palette.canvas)
        .overlay(alignment: .bottom) { Divider() }
        .accessibilityHidden(true)
    }

    private func activate(_ song: Song) {
        selection = [song.id]
        anchor = song.id
        if library.current?.id == song.id { library.togglePlayback() } else { library.play(song, in: songs) }
    }

    private func click(_ song: Song) {
        focused = true
        let flags = NSEvent.modifierFlags
        if flags.contains(.command) {
            if !selection.insert(song.id).inserted { selection.remove(song.id) }
            anchor = song.id
        } else if flags.contains(.shift), let anchor,
                  let from = songs.firstIndex(where: { $0.id == anchor }), let to = songs.firstIndex(where: { $0.id == song.id }) {
            selection = Set(songs[min(from, to)...max(from, to)].map(\.id))
        } else {
            selection = [song.id]
            anchor = song.id
        }
    }

    private func playSelection() {
        guard let song = songs.first(where: { selection.contains($0.id) }) else { return }
        activate(song)
    }

    private func move(_ step: Int, _ proxy: ScrollViewProxy) {
        guard !songs.isEmpty else { return }
        let current = songs.lastIndex { selection.contains($0.id) }
        let next = min(max((current ?? (step > 0 ? -1 : songs.count)) + step, 0), songs.count - 1)
        selection = [songs[next].id]
        anchor = songs[next].id
        proxy.scrollTo(songs[next].id)
    }
}

extension TrackList where Header == EmptyView {
    init(library: LibraryStore, navigator: Navigator, songs: [Song], layout: Layout = .cover,
         onAppearRow: ((Song) -> Void)? = nil) {
        self.init(library: library, navigator: navigator, songs: songs, layout: layout, onAppearRow: onAppearRow) { EmptyView() }
    }
}
