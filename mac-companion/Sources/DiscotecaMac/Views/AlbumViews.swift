import DiscotecaCore
import SwiftUI

/// Capa grande com botão de tocar ao passar o mouse; clicar abre a página do álbum.
struct AlbumCard: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let album: Album
    var showArtist = true

    @State private var hovered = false
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            ArtworkView(library: library, coverArt: album.coverArt, pixels: 400, corner: 10,
                        fallback: { await browser.fallbackCover(for: album) })
                .overlay(alignment: .bottomLeading) {
                    if hovered {
                        Button {
                            Task { await browser.play(album) }
                        } label: {
                            Image(systemName: "play.fill")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(.white)
                                .frame(width: 38, height: 38)
                                .background(LinearGradient(colors: palette.control, startPoint: .top, endPoint: .bottom), in: Circle())
                                .shadow(color: .black.opacity(0.35), radius: 6, y: 2)
                        }
                        .buttonStyle(.plain)
                        .padding(9)
                        .help("Tocar \(album.name)")
                        .accessibilityLabel("Tocar \(album.name)")
                        .transition(.opacity)
                    }
                }
            VStack(alignment: .leading, spacing: 1) {
                Text(album.name).font(.callout.weight(.medium)).lineLimit(1)
                Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { navigator.open(.album(album)) }
        .onHover { hovered = $0 }
        .task(id: hovered) {
            // Aquece o álbum só se o mouse ficar um instante, para clicar/tocar sem esperar a rede.
            guard hovered else { return }
            try? await Task.sleep(for: .milliseconds(220))
            if !Task.isCancelled { browser.prefetch(album) }
        }
        .animation(.easeOut(duration: 0.12), value: hovered)
        .contextMenu { AlbumMenu(library: library, browser: browser, navigator: navigator, album: album) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(album.name), \(subtitle)")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { navigator.open(.album(album)) }
    }

    private var subtitle: String {
        [showArtist ? album.artist : nil, album.year.map(String.init)].compactMap { $0 }.joined(separator: " · ")
    }
}

struct AlbumGrid: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let albums: [Album]
    var showArtist = true
    var reachedEnd: () -> Void = {}

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 158, maximum: 230), spacing: 20, alignment: .top)], spacing: 24) {
            ForEach(albums) { album in
                AlbumCard(library: library, browser: browser, navigator: navigator, album: album, showArtist: showArtist)
                    .onAppear { if album.id == albums.last?.id { reachedEnd() } }
            }
        }
        .padding(24)
    }
}

struct LoadFailure: View {
    let retry: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("Biblioteca indisponível", systemImage: "wifi.exclamationmark")
        } description: {
            Text("Confira a conexão com o servidor. As músicas baixadas continuam em Downloads.")
        } actions: {
            Button("Tentar novamente", action: retry).buttonStyle(.borderedProminent)
        }
    }
}

struct AlbumsView: View {
    let library: LibraryStore
    @Bindable var browser: LibraryBrowser
    let navigator: Navigator

    var body: some View {
        Group {
            if browser.albumsFailed && browser.albums.isEmpty {
                LoadFailure { Task { await browser.loadMoreAlbums() } }
            } else if browser.albums.isEmpty && (browser.albumsLoading || !browser.albumsDone) {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if browser.albums.isEmpty {
                ContentUnavailableView("Nenhum álbum", systemImage: "square.stack",
                                       description: Text("Os álbuns aparecem quando o Navidrome indexa a biblioteca."))
            } else {
                ScrollView {
                    AlbumGrid(library: library, browser: browser, navigator: navigator, albums: browser.albums) {
                        Task { await browser.loadMoreAlbums() }
                    }
                    if browser.albumsLoading { ProgressView().padding(.bottom, 24) }
                }
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.albumSort.rawValue)/\(browser.epoch)") {
            if browser.albums.isEmpty || browser.albumsStale { await browser.loadMoreAlbums() }
        }
        .discotecaScreen()
    }
}

struct AlbumPage: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let album: Album

    @State private var detail: AlbumDetail?
    @State private var failed = false
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        Group {
            if failed && detail == nil {
                LoadFailure { Task { await load() } }
            } else {
                // O cabeçalho aparece já, com os dados do cartão; as faixas entram quando chegam.
                TrackList(library: library, navigator: navigator, songs: detail?.songs ?? [], layout: .album) {
                    header(detail?.album ?? album, songs: detail?.songs ?? [], loading: detail == nil)
                }
            }
        }
        .task(id: album.id) { await load() }
        .discotecaScreen()
    }

    private func load() async {
        failed = false
        do { detail = try await browser.albumDetail(album.id) }
        catch { if !(error is CancellationError) { failed = true } }
    }

    private func header(_ info: Album, songs: [Song], loading: Bool) -> some View {
        let length = info.duration ?? songs.reduce(0) { $0 + ($1.duration ?? 0) }
        let count = songs.isEmpty ? info.songCount ?? 0 : songs.count
        let meta = [info.genre, info.year.map(String.init),
                    count > 0 ? "\(count) \(count == 1 ? "faixa" : "faixas")" : nil, formatTotalDuration(length)]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        return HStack(alignment: .bottom, spacing: 24) {
            ArtworkView(library: library, coverArt: info.coverArt ?? album.coverArt, pixels: 800, corner: 12)
                .frame(width: 220, height: 220)
                .shadow(color: .black.opacity(0.25), radius: 14, y: 6)
            VStack(alignment: .leading, spacing: 8) {
                Text(info.name).font(.system(size: 30, weight: .bold)).lineLimit(3)
                    .accessibilityAddTraits(.isHeader)
                if let artist = info.artist {
                    if let artistId = info.artistId {
                        Button(artist) { navigator.open(.artist(Artist(id: artistId, name: artist))) }
                            .buttonStyle(.plain).font(.title3.weight(.semibold)).foregroundStyle(palette.accent)
                    } else {
                        Text(artist).font(.title3.weight(.semibold)).foregroundStyle(palette.accent)
                    }
                }
                Text(meta).font(.callout).foregroundStyle(.secondary)
                HStack(spacing: 10) {
                    Button { library.play(songs) } label: { Label("Tocar", systemImage: "play.fill") }
                        .buttonStyle(ActionPillStyle())
                    Button { library.play(songs, shuffled: true) } label: { Label("Aleatório", systemImage: "shuffle") }
                        .buttonStyle(ActionPillStyle(prominent: false))
                    Menu {
                        AlbumMenu(library: library, browser: browser, navigator: navigator, album: info)
                    } label: { Image(systemName: "ellipsis") }
                        .menuStyle(.borderlessButton).menuIndicator(.hidden).frame(width: 30)
                        .accessibilityLabel("Mais ações")
                }
                .disabled(songs.isEmpty)
                .padding(.top, 6)
                if loading { ProgressView().controlSize(.small) }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 12)
    }
}
