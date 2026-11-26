import AppKit
import DiscotecaCore
import SwiftUI

/// Linha de faixa com colunas configuráveis, avaliação opcional 1–5★ e coluna fixa de coração (32 pt) antes da duração.
struct TrackRow: View {
    enum Lead {
        case number(Int?)
        case cover
    }

    static let artistColumn: CGFloat = 155
    static let albumColumn: CGFloat = 175
    static let yearColumn: CGFloat = 46
    static let playsColumn: CGFloat = 48
    static let addedColumn: CGFloat = 86
    static let ratingColumn: CGFloat = 82
    static let heartColumn: CGFloat = 32
    static let durationColumn: CGFloat = 50

    let library: LibraryStore
    let song: Song
    var lead = Lead.cover
    var columns = false
    var showAlbum = false
    var showArtist = true
    var selected = false
    let play: () -> Void

    @State private var hovered = false
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var isCurrent: Bool { library.current?.id == song.id }
    private var isPlayingNow: Bool { isCurrent && library.isPlaying }
    private var isStarred: Bool { library.isStarred(song) }
    private var isDisliked: Bool { library.isDisliked(song) }
    private var isMusic: Bool { !song.id.hasPrefix("podcast/") && !song.id.hasPrefix("radio/") }

    var body: some View {
        HStack(spacing: 10) {
            leading
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(song.title)
                        .foregroundStyle(isCurrent ? palette.accent : .primary)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    if showArtist, !columns, let artist = song.artist {
                        Text(artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                status
                Spacer(minLength: 4)
            }
            .frame(minWidth: 110, maxWidth: .infinity, alignment: .leading)

            if columns {
                if library.isColumnVisible(.artist) {
                    Text(song.artist ?? "").foregroundStyle(.secondary).lineLimit(1)
                        .frame(width: Self.artistColumn, alignment: .leading)
                }
                if library.isColumnVisible(.album) {
                    Text(song.album ?? "").foregroundStyle(.secondary).lineLimit(1)
                        .frame(width: Self.albumColumn, alignment: .leading)
                }
                if library.isColumnVisible(.year) {
                    Text(song.year.map(String.init) ?? "").font(.callout.monospacedDigit()).foregroundStyle(.secondary)
                        .frame(width: Self.yearColumn, alignment: .trailing)
                }
                if library.isColumnVisible(.playCount) {
                    Text(song.playCount.map(String.init) ?? "").font(.callout.monospacedDigit()).foregroundStyle(.secondary)
                        .frame(width: Self.playsColumn, alignment: .trailing)
                }
                if library.isColumnVisible(.added) {
                    Text(shortDate(song.created)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        .frame(width: Self.addedColumn, alignment: .trailing)
                }
                if library.showStarRatings || library.isColumnVisible(.rating) {
                    starRatingCell
                }
            } else if showAlbum, let album = song.album {
                Text(album).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                    .frame(maxWidth: 190, alignment: .trailing)
            }

            if !columns || library.isColumnVisible(.starred) {
                heartCell
            }

            if !columns || library.isColumnVisible(.duration) {
                Text(song.duration.map(formatDuration) ?? "")
                    .font(.callout.monospacedDigit()).foregroundStyle(.secondary)
                    .frame(width: Self.durationColumn, alignment: .trailing)
            }
        }
        .padding(.vertical, 3)
        .frame(minWidth: 0, maxWidth: .infinity)
        .opacity(isDisliked ? 0.55 : 1.0)
        .contentShape(Rectangle())
        .onHover { hovered = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
        .accessibilityAction(named: isPlayingNow ? "Pausar" : "Tocar") { activate() }
        .accessibilityAction(named: isStarred ? "Remover curtida" : "Curtir") {
            if isMusic { library.toggleStar(song) }
        }
    }

    @ViewBuilder
    private var starRatingCell: some View {
        if isMusic {
            let currentRating = library.rating(song)
            HStack(spacing: 2) {
                ForEach(1...5, id: \.self) { star in
                    Button {
                        library.setRating(currentRating == star ? 0 : star, for: [song])
                    } label: {
                        Image(systemName: star <= currentRating ? "star.fill" : "star")
                            .font(.system(size: 10))
                            .foregroundStyle(star <= currentRating ? palette.accent : .secondary.opacity(hovered ? 0.55 : 0.25))
                    }
                    .buttonStyle(.plain)
                }
            }
            .disabled(!library.isOnline)
            .frame(width: Self.ratingColumn, alignment: .center)
        } else {
            Color.clear.frame(width: Self.ratingColumn, height: 1)
        }
    }

    @ViewBuilder
    private var heartCell: some View {
        if isMusic {
            let visible = isStarred || hovered || selected
            FavoriteHeartButton(isStarred: isStarred, size: 13, hitSize: 26) {
                library.toggleStar(song)
            }
            .disabled(!library.isOnline)
            .opacity(visible ? 1 : 0)
            .allowsHitTesting(visible)
            .frame(width: Self.heartColumn, alignment: .center)
        } else {
            Color.clear.frame(width: Self.heartColumn, height: 1)
        }
    }

    private func shortDate(_ iso: String?) -> String {
        guard let iso, iso.count >= 10 else { return "" }
        let prefix = String(iso.prefix(10))
        let parts = prefix.split(separator: "-")
        if parts.count == 3 { return "\(parts[2])/\(parts[1])/\(parts[0].suffix(2))" }
        return prefix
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
                ArtworkView(
                    library: library,
                    coverArt: song.coverArt,
                    pixels: 128,
                    corner: 5,
                    fallback: song.albumId.map { albumId in { "al-\(albumId)" } }
                )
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

/// Lista de faixas preguiçosa, com seleção na cor do app, clique duplo/Enter para tocar, setas,
/// cabeçalhos clicáveis ordenáveis, colunas configuráveis e menu de contexto.
struct TrackList<Header: View>: View {
    enum Layout {
        case album
        case cover
        case table
    }

    let library: LibraryStore
    var browser: LibraryBrowser? = nil
    let navigator: Navigator
    let songs: [Song]
    var layout = Layout.cover
    var sort: Binding<SongSort>? = nil
    var onAppearRow: ((Song) -> Void)? = nil
    var onRemoveFromPlaylist: (([Song]) -> Void)? = nil
    @ViewBuilder let header: Header

    @State private var selection = Set<String>()
    @State private var anchor: String?
    @FocusState private var focused: Bool
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var showsColumnHeader: Bool { layout == .table || sort != nil }
    private var hasHeroHeader: Bool { Header.self != EmptyView.self }

    var body: some View {
        ScrollViewReader { proxy in
            VStack(spacing: 0) {
                if showsColumnHeader && !hasHeroHeader {
                    columnHeader
                }
                ScrollView {
                    LazyVStack(spacing: 0, pinnedViews: (showsColumnHeader && hasHeroHeader) ? [.sectionHeaders] : []) {
                        if hasHeroHeader {
                            header.padding(.horizontal, 24)
                        }
                        Section {
                            ForEach(songs) { song in row(song) }
                        } header: {
                            if showsColumnHeader && hasHeroHeader { columnHeader }
                        }
                    }
                    .frame(minWidth: 0, maxWidth: .infinity)
                    .padding(.top, showsColumnHeader && !hasHeroHeader ? 4 : 0)
                    .padding(.bottom, 16)
                }
                .clipped()
                .frame(minWidth: 0, maxWidth: .infinity)
            }
            .frame(minWidth: 0, maxWidth: .infinity)
            .focusable()
            .focused($focused)
            .focusEffectDisabled()
            .onKeyPress(.return) { playSelection(); return .handled }
            .onKeyPress(.downArrow) { move(1, proxy); return .handled }
            .onKeyPress(.upArrow) { move(-1, proxy); return .handled }
            .onChange(of: selection) { _, newSelection in
                navigator.selectedSongs = songs.filter { newSelection.contains($0.id) }
            }
            .onChange(of: navigator.revealRequestID) { _, _ in
                revealRequestedTrack(proxy)
            }
            .onAppear {
                revealRequestedTrack(proxy)
            }
        }
    }

    private func revealRequestedTrack(_ proxy: ScrollViewProxy) {
        guard let target = navigator.revealSongID,
              songs.contains(where: { $0.id == target }) else { return }
        selection = [target]
        anchor = target
        withAnimation(.easeOut(duration: 0.25)) {
            proxy.scrollTo(target, anchor: .center)
        }
    }

    private func row(_ song: Song) -> some View {
        let selected = selection.contains(song.id)
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        return TrackRow(
            library: library,
            song: song,
            lead: layout == .album ? .number(song.track) : .cover,
            columns: layout == .table,
            showAlbum: layout == .cover,
            showArtist: layout != .album,
            selected: selected
        ) {
            library.play(song, in: songs)
        }
        .padding(.horizontal, 10)
        .background(selected ? palette.accent.opacity(scheme == .dark ? 0.26 : 0.2) : .clear, in: shape)
        .contentShape(shape)
        .padding(.horizontal, 12)
        .id(song.id)
        .onTapGesture(count: 2) { activate(song) }
        .onTapGesture { click(song) }
        .contextMenu {
            let chosen = selected ? songs.filter { selection.contains($0.id) } : [song]
            SongMenu(
                library: library,
                browser: browser,
                navigator: navigator,
                songs: chosen,
                onRemoveFromPlaylist: onRemoveFromPlaylist
            )
        }
        .onAppear { onAppearRow?(song) }
    }

    private var columnHeader: some View {
        HStack(spacing: 10) {
            Color.clear.frame(width: 36, height: 1)
            sortableHeader(title: "Título", field: .title, alignment: .leading)
                .frame(minWidth: 110, maxWidth: .infinity, alignment: .leading)
            if layout == .table {
                if library.isColumnVisible(.artist) {
                    sortableHeader(title: "Artista", field: .artist, alignment: .leading)
                        .frame(width: TrackRow.artistColumn, alignment: .leading)
                }
                if library.isColumnVisible(.album) {
                    sortableHeader(title: "Álbum", field: .album, alignment: .leading)
                        .frame(width: TrackRow.albumColumn, alignment: .leading)
                }
                if library.isColumnVisible(.year) {
                    sortableHeader(title: "Ano", field: .year, alignment: .trailing)
                        .frame(width: TrackRow.yearColumn, alignment: .trailing)
                }
                if library.isColumnVisible(.playCount) {
                    sortableHeader(title: "Plays", field: .playCount, alignment: .trailing)
                        .frame(width: TrackRow.playsColumn, alignment: .trailing)
                }
                if library.isColumnVisible(.added) {
                    sortableHeader(title: "Adição", field: .added, alignment: .trailing)
                        .frame(width: TrackRow.addedColumn, alignment: .trailing)
                }
                if library.showStarRatings || library.isColumnVisible(.rating) {
                    sortableHeader(title: "Avaliação", field: .rating, alignment: .center)
                        .frame(width: TrackRow.ratingColumn, alignment: .center)
                }
            } else if layout == .cover {
                sortableHeader(title: "Álbum", field: .album, alignment: .trailing)
                    .frame(maxWidth: 190, alignment: .trailing)
            }
            if layout != .table || library.isColumnVisible(.starred) {
                sortableHeartHeader
                    .frame(width: TrackRow.heartColumn, alignment: .center)
            }
            if layout != .table || library.isColumnVisible(.duration) {
                sortableHeader(title: "Duração", field: .duration, alignment: .trailing)
                    .frame(width: TrackRow.durationColumn, alignment: .trailing)
            }
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)
        .padding(.horizontal, 22)
        .frame(minWidth: 0, maxWidth: .infinity)
        .frame(height: 30)
        .background(palette.canvas)
        .overlay(alignment: .bottom) { Divider() }
        .contextMenu {
            if let sort {
                Menu("Ordenar por") {
                    Button("Ordem padrão") { sort.wrappedValue = .default }
                    Divider()
                    ForEach([SongSortField.title, .artist, .album, .starred, .duration, .year, .playCount, .added, .rating], id: \.self) { field in
                        Button(field.label) { sort.wrappedValue.select(field) }
                    }
                }
            }
            if layout == .table {
                Menu("Colunas visíveis") {
                    ForEach(TrackTableColumn.allCases) { col in
                        Button {
                            library.toggleColumn(col)
                        } label: {
                            if library.isColumnVisible(col) {
                                Label(col.label, systemImage: "checkmark")
                            } else {
                                Text(col.label)
                            }
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func sortableHeader(title: String, field: SongSortField, alignment: Alignment) -> some View {
        if let sort {
            let active = sort.wrappedValue.field == field
            let direction = sort.wrappedValue.direction
            Button {
                sort.wrappedValue.select(field)
            } label: {
                HStack(spacing: 4) {
                    if alignment == .trailing, active {
                        sortChevron(direction)
                    }
                    Text(title)
                        .foregroundStyle(active ? palette.accent : .secondary)
                        .lineLimit(1)
                    if alignment != .trailing, active {
                        sortChevron(direction)
                    }
                }
                .frame(maxWidth: .infinity, alignment: alignment)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Ordenar por \(title)")
            .accessibilityLabel("Ordenar por \(title)")
            .accessibilityValue(active ? (direction == .ascending ? "Ordem crescente" : "Ordem decrescente") : "Não ordenado")
            .accessibilityAddTraits(active ? .isSelected : [])
        } else {
            Text(title)
                .frame(maxWidth: .infinity, alignment: alignment)
                .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private var sortableHeartHeader: some View {
        if let sort {
            let active = sort.wrappedValue.field == .starred
            let direction = sort.wrappedValue.direction
            Button {
                sort.wrappedValue.select(.starred)
            } label: {
                HStack(spacing: 2) {
                    Image(systemName: active ? "heart.fill" : "heart")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(active ? palette.coral : .secondary)
                    if active {
                        sortChevron(direction)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .center)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Ordenar por curtidas")
            .accessibilityLabel("Ordenar por curtidas")
            .accessibilityValue(active ? (direction == .ascending ? "Ordem crescente" : "Ordem decrescente") : "Não ordenado")
            .accessibilityAddTraits(active ? .isSelected : [])
        } else {
            Image(systemName: "heart")
                .font(.system(size: 10))
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
    }

    private func sortChevron(_ direction: SortDirection) -> some View {
        Image(systemName: direction == .ascending ? "chevron.up" : "chevron.down")
            .font(.system(size: 9, weight: .bold))
            .foregroundStyle(palette.accent)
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
    init(
        library: LibraryStore,
        browser: LibraryBrowser? = nil,
        navigator: Navigator,
        songs: [Song],
        layout: Layout = .cover,
        sort: Binding<SongSort>? = nil,
        onAppearRow: ((Song) -> Void)? = nil,
        onRemoveFromPlaylist: (([Song]) -> Void)? = nil
    ) {
        self.init(
            library: library,
            browser: browser,
            navigator: navigator,
            songs: songs,
            layout: layout,
            sort: sort,
            onAppearRow: onAppearRow,
            onRemoveFromPlaylist: onRemoveFromPlaylist
        ) { EmptyView() }
    }
}
