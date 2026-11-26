import DiscotecaCore
import SwiftUI

struct ArtistsView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator

    var body: some View {
        Group {
            if browser.artistsFailed && browser.artists.isEmpty {
                LoadFailure { Task { await browser.loadArtists() } }
            } else if !browser.artistsLoaded {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if browser.artists.isEmpty {
                ContentUnavailableView("Nenhum artista", systemImage: "music.mic")
            } else {
                List(browser.artists) { artist in
                    Button { navigator.open(.artist(artist)) } label: {
                        HStack(spacing: 12) {
                            ArtworkView(library: library, coverArt: artist.coverArt, pixels: 128, round: true, icon: "person.fill")
                                .frame(width: 44, height: 44)
                            Text(artist.name).font(.body.weight(.medium)).lineLimit(1)
                            Spacer()
                            if let count = artist.albumCount {
                                Text("\(count) \(count == 1 ? "álbum" : "álbuns")").font(.callout).foregroundStyle(.secondary)
                            }
                            Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                        }
                        .padding(.vertical, 3)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        ArtistMenu(browser: browser, artist: artist)
                    }
                }
                .listStyle(.inset)
                .scrollContentBackground(.hidden)
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") { await browser.loadArtists() }
        .discotecaScreen()
    }
}

struct ArtistPage: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let artist: Artist

    @State private var detail: ArtistDetail?
    @State private var failed = false

    var body: some View {
        Group {
            if failed && detail == nil {
                LoadFailure { Task { await load() } }
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        header(detail)
                        if let detail {
                            Text("Álbuns").font(.title2.bold()).padding(.horizontal, 24).padding(.top, 8)
                            AlbumGrid(library: library, browser: browser, navigator: navigator,
                                      albums: detail.albums, showArtist: false)
                        } else {
                            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                        }
                    }
                }
            }
        }
        .task(id: artist.id) { await load() }
        .discotecaScreen()
    }

    private func load() async {
        failed = false
        do { detail = try await browser.artistDetail(artist.id) }
        catch { if !(error is CancellationError) { failed = true } }
    }

    private func header(_ detail: ArtistDetail?) -> some View {
        let info = detail?.artist ?? artist
        let albums = detail?.albums ?? []
        let cover = info.coverArt ?? albums.first(where: { $0.coverArt != nil })?.coverArt
        let count = albums.count
        return HStack(spacing: 24) {
            ArtworkView(library: library, coverArt: cover, pixels: 600, round: true, icon: "person.fill")
                .frame(width: 168, height: 168)
                .shadow(color: .black.opacity(0.25), radius: 12, y: 5)
            VStack(alignment: .leading, spacing: 8) {
                Text(info.name).font(.system(size: 34, weight: .bold)).lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Text(detail == nil ? " " : "\(count) \(count == 1 ? "álbum" : "álbuns")").foregroundStyle(.secondary)
                HStack(spacing: 10) {
                    Button { Task { await browser.play(info) } } label: { Label("Tocar", systemImage: "play.fill") }
                        .buttonStyle(ActionPillStyle())
                    Button { Task { await browser.play(info, shuffled: true) } } label: {
                        Label("Aleatório", systemImage: "shuffle")
                    }
                    .buttonStyle(ActionPillStyle(prominent: false))
                    Menu {
                        ArtistMenu(browser: browser, artist: info)
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .menuStyle(.borderlessButton)
                    .menuIndicator(.hidden)
                    .frame(width: 30)
                    .accessibilityLabel("Mais ações do artista")
                }
                .disabled(albums.isEmpty)
                .padding(.top, 6)
            }
            Spacer(minLength: 0)
        }
        .padding(24)
    }
}
