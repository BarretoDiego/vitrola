import DiscotecaCore
import SwiftUI

/// Resultados da busca global (`search3`) agrupados em artistas, álbuns e faixas.
struct SearchView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let query: String

    @State private var results: SearchResults?
    @State private var failed = false

    var body: some View {
        Group {
            if let results {
                if results.isEmpty {
                    ContentUnavailableView.search(text: query)
                } else {
                    list(results)
                }
            } else if failed {
                LoadFailure { Task { await run() } }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: "\(query)/\(library.isOnline)") {
            do { try await Task.sleep(for: .milliseconds(280)) } catch { return }
            await run()
        }
        .discotecaScreen()
    }

    private func run() async {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty else { return }
        failed = false
        do { results = try await browser.search(term) }
        catch { if !(error is CancellationError) { failed = true } }
    }

    private func list(_ results: SearchResults) -> some View {
        TrackList(library: library, navigator: navigator, songs: results.songs, layout: .cover) {
            VStack(alignment: .leading, spacing: 22) {
                if !results.artists.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Artistas").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                        ScrollView(.horizontal) {
                            LazyHStack(alignment: .top, spacing: 18) {
                                ForEach(results.artists) { artist in
                                    VStack(spacing: 6) {
                                        ArtworkView(library: library, coverArt: artist.coverArt, pixels: 256, round: true, icon: "person.fill")
                                            .frame(width: 96, height: 96)
                                        Text(artist.name).font(.callout).lineLimit(1)
                                    }
                                    .frame(width: 112)
                                    .contentShape(Rectangle())
                                    .onTapGesture { navigator.open(.artist(artist)) }
                                    .accessibilityElement(children: .combine)
                                    .accessibilityAddTraits(.isButton)
                                    .accessibilityAction { navigator.open(.artist(artist)) }
                                }
                            }
                        }
                        .scrollIndicators(.never)
                    }
                }
                if !results.albums.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Álbuns").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                        ScrollView(.horizontal) {
                            LazyHStack(alignment: .top, spacing: 18) {
                                ForEach(results.albums) { album in
                                    AlbumCard(library: library, browser: browser, navigator: navigator, album: album)
                                        .frame(width: 148)
                                }
                            }
                        }
                        .scrollIndicators(.never)
                    }
                }
                if !results.songs.isEmpty {
                    Text("Faixas").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                }
            }
            .padding(.vertical, 16)
        }
    }
}
