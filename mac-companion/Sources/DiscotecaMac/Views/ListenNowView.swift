import DiscotecaCore
import SwiftUI

struct ListenNowView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let connect: () -> Void

    @AppStorage("discoteca.scenery") private var scenery = Scenery.horizonte
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        Group {
            if library.connection == nil && library.isLoading {
                VStack(spacing: 8) {
                    ProgressView("Abrindo a biblioteca…")
                    Text("Se o macOS pedir acesso ao Keychain, escolha Always Allow.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if library.connection == nil {
                ContentUnavailableView {
                    Label("Conecte sua biblioteca", systemImage: "music.note.house")
                } description: {
                    Text("Pareie com o servidor da Discoteca para ouvir sua música neste Mac.")
                } actions: {
                    Button("Abrir Ajustes", action: connect).buttonStyle(.borderedProminent)
                }
            } else if browser.homeFailed {
                LoadFailure { Task { await browser.loadHome() } }
            } else if !browser.homeLoaded {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if shelves.allSatisfy({ $0.albums.isEmpty }) {
                ContentUnavailableView("Biblioteca vazia", systemImage: "music.note.list",
                                       description: Text("Os álbuns aparecem quando o Navidrome indexa suas músicas."))
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 30) {
                        banner
                        ForEach(shelves.filter { !$0.albums.isEmpty }) { shelf in
                            VStack(alignment: .leading, spacing: 12) {
                                Text(shelf.title).font(.title2.bold()).padding(.horizontal, 24)
                                    .accessibilityAddTraits(.isHeader)
                                ScrollView(.horizontal) {
                                    LazyHStack(alignment: .top, spacing: 18) {
                                        ForEach(shelf.albums) { album in
                                            AlbumCard(library: library, browser: browser, navigator: navigator, album: album)
                                                .frame(width: 176)
                                        }
                                    }
                                    .padding(.horizontal, 24)
                                    .padding(.bottom, 4)
                                }
                                .scrollIndicators(.never)
                            }
                        }
                    }
                    .padding(.bottom, 28)
                }
            }
        }
        .task(id: "\(library.connection?.identity ?? "")/\(library.isOnline)/\(browser.epoch)") {
            if library.connection != nil { await browser.loadHome() }
        }
        .discotecaScreen()
    }

    private struct Shelf: Identifiable {
        let title: String
        let albums: [Album]
        var id: String { title }
    }

    private var shelves: [Shelf] {
        [Shelf(title: "Tocados recentemente", albums: browser.recent),
         Shelf(title: "Adicionados recentemente", albums: browser.newest),
         Shelf(title: "Mais tocados", albums: browser.frequent),
         Shelf(title: "Para redescobrir", albums: browser.random)]
    }

    private var greeting: String {
        switch Calendar.current.component(.hour, from: .now) {
        case 5..<12: "Bom dia. O que vamos ouvir?"
        case 12..<18: "Boa tarde. O que vamos ouvir?"
        default: "Boa noite. O que vamos ouvir?"
        }
    }

    private var banner: some View {
        ZStack(alignment: .leading) {
            LinearGradient(colors: palette.hero, startPoint: .topLeading, endPoint: .bottomTrailing)
            SceneryBackdrop(scene: scenery)
            VStack(alignment: .leading, spacing: 4) {
                Text("Sua Discoteca").font(.system(size: 30, weight: .bold))
                Text(greeting).font(.callout).foregroundStyle(.secondary)
            }
            .padding(.leading, 22)
        }
        .frame(height: 112)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.border).allowsHitTesting(false))
        .padding(.horizontal, 24)
        .padding(.top, 16)
        .accessibilityHidden(true)
    }
}
