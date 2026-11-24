import DiscotecaCore
import SwiftUI

struct CuratedTracks: View {
    let client: CatalogClient
    let search: String
    let album: CatalogAlbum?
    let refreshID: Int
    let showLocal: () -> Void
    let clearAlbum: () -> Void
    @Environment(\.colorScheme) private var scheme
    @State private var sort = Sort.artist
    @State private var requestedPage = 1
    @State private var result: CatalogPage?
    @State private var error: String?
    @State private var loading = true
    @State private var retry = 0
    @State private var selected: CatalogTrack?

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    private enum Sort: String, CaseIterable {
        case artist, title, album, year
        var label: String {
            switch self {
            case .artist: "Artista"
            case .title: "Faixa"
            case .album: "Álbum"
            case .year: "Ano"
            }
        }
    }

    private struct Query: Equatable {
        let address: URL
        let search: String
        let album: String?
        let sort: Sort
        let page: Int
        let refresh: Int
        let retry: Int
    }

    var body: some View {
        let query = Query(address: client.webURL(), search: search, album: album?.id, sort: sort,
                          page: requestedPage, refresh: refreshID, retry: retry)
        VStack(alignment: .leading, spacing: 13) {
            if let album {
                albumHeader(album)
            } else {
                CatalogHeading(title: "Músicas", subtitle: summary) {
                    HStack(spacing: 6) {
                        Text("Catálogo").font(.callout.weight(.semibold)).foregroundStyle(palette.accent)
                            .padding(.horizontal, 11).padding(.vertical, 5)
                            .background(palette.accentSoft, in: Capsule())
                        Button("No Homelab", action: showLocal).buttonStyle(.bordered)
                    }
                }
            }
            if album == nil {
                HStack {
                    Picker("Ordenar faixas", selection: $sort) {
                        ForEach(Sort.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .fixedSize()
                    Spacer()
                    if loading && result != nil { ProgressView().controlSize(.small) }
                }
            }
            content
        }
        .sheet(item: $selected) { song in detail(song) }
        .onChange(of: search) { _, _ in requestedPage = 1 }
        .onChange(of: sort) { _, _ in requestedPage = 1 }
        .onChange(of: album?.id) { _, _ in requestedPage = 1; result = nil }
        .onChange(of: client.webURL()) { _, _ in requestedPage = 1; result = nil }
        .task(id: query) { await load(query) }
    }

    private var summary: String? {
        guard let result else { return nil }
        let count = catalogCount(result.total, "faixa", "faixas")
        guard album == nil, let coverage = result.coverage else { return count }
        return "\(count) · \(coverage.resolved) de \(coverage.total) lançamentos com faixas confirmadas"
    }

    private func load(_ query: Query) async {
        loading = true
        error = nil
        do {
            if !query.search.isEmpty { try await Task.sleep(for: .milliseconds(200)) }
            let page = try await client.tracks(search: query.search, sort: query.sort.rawValue, page: query.page, album: album)
            try Task.checkCancellation()
            result = page
            loading = false
        } catch {
            if !Task.isCancelled {
                result = nil
                self.error = CatalogError.unavailable.localizedDescription
                loading = false
            }
        }
    }

    @ViewBuilder private var content: some View {
        if let error {
            ContentUnavailableView {
                Label("Faixas indisponíveis", systemImage: "wifi.exclamationmark")
            } description: {
                Text(error)
            } actions: {
                Button("Tentar novamente") { retry += 1 }.buttonStyle(.borderedProminent)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let result, !result.tracks.isEmpty {
            trackTable(result)
            CatalogPaging(page: result.page, totalPages: result.pageCount,
                          status: "Página \(result.page) de \(result.pageCount)") { change in
                requestedPage = result.page + change
            }
            .disabled(loading)
        } else if loading {
            ProgressView("Carregando músicas…").frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ContentUnavailableView(
                "Nenhuma faixa encontrada", systemImage: "music.note.list",
                description: Text(album == nil ? "Tente outra busca." : "A lista de faixas desse álbum ainda aguarda confirmação.")
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func albumHeader(_ album: CatalogAlbum) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Button("Voltar", systemImage: "chevron.left", action: clearAlbum).buttonStyle(.borderless)
            HStack(spacing: 13) {
                CatalogCover(url: client.cover(for: album), icon: "opticaldisc").frame(width: 68)
                CatalogHeading(title: album.title,
                               subtitle: [album.artist, album.year, summary].compactMap { $0 }.joined(separator: " · ")) {
                    EmptyView()
                }
            }
        }
    }

    private func trackTable(_ page: CatalogPage) -> some View {
        GeometryReader { area in
            let wide = area.size.width >= 640
            let column = min(152, area.size.width * 0.18)
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    Text("Faixa").frame(maxWidth: .infinity, alignment: .leading)
                    if wide {
                        Text("Artista").frame(width: column, alignment: .leading)
                        Text("Álbum").frame(width: column, alignment: .leading)
                    }
                    Text("Ano").frame(width: 38, alignment: .trailing)
                    Text("Duração").frame(width: 49, alignment: .trailing)
                    Text("Tamanho").frame(width: 73, alignment: .trailing)
                    Color.clear.frame(width: 14, height: 1)
                }
                .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                .padding(.horizontal, 14).padding(.vertical, 9)
                .accessibilityHidden(true)
                Divider()
                ScrollView {
                    LazyVStack(spacing: 5) {
                        ForEach(page.tracks) { track in
                            trackRow(track, wide: wide, column: column)
                        }
                    }
                    .padding(8)
                }
                .scrollBounceBehavior(.basedOnSize)
                .id(page.page)
            }
        }
        .discotecaPanel(palette)
    }

    private func trackRow(_ track: CatalogTrack, wide: Bool, column: CGFloat) -> some View {
        Button { selected = track } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(track.title).font(.callout.weight(.semibold)).lineLimit(1)
                    if !wide {
                        Text([track.artist, track.album].compactMap { $0 }.joined(separator: " · "))
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if wide {
                    cell(track.artist, width: column, trailing: false)
                    cell(track.album, width: column, trailing: false)
                }
                cell(track.year, width: 38)
                cell(track.duration.map(formatDuration), width: 49)
                cell(downloadSizeText(track.sizeBytes, estimated: track.sizeEstimated == true), width: 73)
                Image(systemName: "chevron.right").font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary).frame(width: 14)
            }
            .padding(.horizontal, 6).padding(.vertical, 9)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel("Detalhes de \(track.title)")
        .accessibilityValue([track.artist, track.album, track.duration.map(formatDuration)].compactMap { $0 }.joined(separator: ", "))
    }

    private func cell(_ text: String?, width: CGFloat, trailing: Bool = true) -> some View {
        Text(text ?? "—").font(.caption.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
            .frame(width: width, alignment: trailing ? .trailing : .leading)
    }

    private func detail(_ track: CatalogTrack) -> some View {
        TrackDetail(track: track, artwork: client.mediaURL(track.coverUrl))
    }
}

private struct TrackDetail: View {
    let track: CatalogTrack
    let artwork: URL?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        VStack(alignment: .leading, spacing: 15) {
            HStack(spacing: 14) {
                CatalogCover(url: artwork, icon: "music.note").frame(width: 72)
                VStack(alignment: .leading, spacing: 4) {
                    Text(track.title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                    Text([track.artist, track.album].compactMap { $0 }.joined(separator: " · "))
                        .font(.callout).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
            Divider()
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 9) {
                field("Artista do álbum", track.albumArtist)
                field("Ano", track.year)
                field("Gênero", track.genre)
                field("Gravadora", track.label)
                field("Data da edição", track.editionDate)
                field("Duração", track.duration.map(formatDuration))
                field("Disco", track.disc.map(String.init))
                field("Faixa", track.number.map(String.init))
                field("Composição", track.composer)
                field("ISRC", track.isrc?.value)
                field("Explícita", track.explicit.map { $0 ? "Sim" : "Não" })
                field("Tamanho", downloadSizeText(track.sizeBytes, estimated: track.sizeEstimated == true))
            }
            HStack {
                if let url = track.url, url.scheme == "https" {
                    Link("Abrir em \(track.source ?? "Fonte")", destination: url).buttonStyle(.link)
                }
                Spacer()
                Button("Fechar") { dismiss() }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(22).frame(width: 470).background(palette.surface)
    }

    @ViewBuilder private func field(_ label: String, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            GridRow {
                Text(label).foregroundStyle(.secondary)
                Text(value).textSelection(.enabled)
            }
            .font(.callout)
        }
    }
}
