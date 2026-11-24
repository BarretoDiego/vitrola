import DiscotecaCore
import SwiftUI

enum CatalogSection: String, CaseIterable {
    case tracks = "Músicas"
    case artists = "Artistas"
    case albums = "Álbuns"
    case discographies = "Discografias"

    var icon: String {
        switch self {
        case .tracks: "music.note.list"
        case .artists: "person.2"
        case .albums: "opticaldisc"
        case .discographies: "rectangle.stack"
        }
    }
}

struct CatalogLibrary: View {
    let library: LibraryStore
    let address: String?
    @Binding var search: String
    let refreshID: Int
    let configure: () -> Void
    let connectMusic: () -> Void
    @Binding var selectedLocalAlbum: Song?
    @Binding var section: CatalogSection
    @Environment(\.colorScheme) private var scheme
    @State private var localTracks = false
    @State private var selectedArtist: String?
    @State private var selectedAlbum: CatalogAlbum?
    @State private var entries: [CatalogRecord] = []
    @State private var loadedAddress: String?
    @State private var error: String?
    @State private var collection = ""
    @State private var genre = ""
    @State private var inclusion = Inclusion.all
    @State private var sort = RecordSort.curated
    @AppStorage("discoteca.catalog.artistGrid") private var artistGrid = false
    @AppStorage("discoteca.catalog.albumGrid") private var albumGrid = true

    @State private var retry = 0

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var client: CatalogClient? { address.flatMap { try? CatalogClient(address: $0) } }

    private enum RecordSort: String, CaseIterable {
        case curated = "Curadoria"
        case name = "Artista A–Z"
        case saved = "Salvos primeiro"
        case size = "Tamanho"
    }

    private enum Inclusion: String, CaseIterable {
        case all = "Todos"
        case selected = "Na lista"
        case suggested = "Sugestões"
    }

    private struct LoadKey: Equatable {
        let address: String?
        let refresh: Int
        let retry: Int
    }

    private struct Artist: Identifiable {
        let name: String
        let record: CatalogRecord
        let albums: [CatalogAlbum]
        var id: String { name.localizedLowercase }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            sectionPicker
            Divider().overlay(palette.border.opacity(0.4))
            selectedSection
        }
        .padding(.horizontal, 23)
        .padding(.bottom, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task(id: LoadKey(address: address, refresh: refreshID, retry: retry)) { await load() }
        .onChange(of: section) { _, next in
            if next != .tracks { selectedAlbum = nil; selectedLocalAlbum = nil }
        }
        .onChange(of: address) { _, _ in
            selectedAlbum = nil
            selectedArtist = nil
            collection = ""
            genre = ""
        }
    }

    @ViewBuilder private var selectedSection: some View {
        if section == .tracks && selectedAlbum == nil && (localTracks || selectedLocalAlbum != nil) {
            localLibrary
        } else if section == .tracks, let client = self.client {
            curatedLibrary(client)
        } else if let client = self.client {
            catalog(client)
        } else {
            unavailable
        }
    }

    private var localLibrary: some View {
        VStack(spacing: 10) {
            localHeader
            TrackLibrary(library: library, onlyDownloads: false, connect: connectMusic,
                         search: search, selectedAlbum: $selectedLocalAlbum, embedded: true)
        }
    }

    private func curatedLibrary(_ client: CatalogClient) -> some View {
        CuratedTracks(client: client, search: search, album: selectedAlbum, refreshID: refreshID,
                      showLocal: { localTracks = true }, clearAlbum: returnFromAlbum)
    }

    private var sectionPicker: some View {
        HStack(spacing: 6) {
            ForEach(CatalogSection.allCases, id: \.self) { choice in
                Button {
                    selectedAlbum = nil
                    selectedLocalAlbum = nil
                    selectedArtist = nil
                    section = choice
                } label: {
                    Label(choice.rawValue, systemImage: choice.icon)
                        .font(.callout.weight(section == choice ? .semibold : .medium))
                        .foregroundStyle(section == choice ? palette.accent : Color.secondary)
                        .padding(.horizontal, 13)
                        .padding(.vertical, 8)
                        .background(section == choice ? palette.accentSoft : Color.clear, in: Capsule())
                        .contentShape(Capsule())
                }
                .buttonStyle(DiscotecaPressStyle())
                .accessibilityAddTraits(section == choice ? .isSelected : [])
            }
            Spacer(minLength: 0)
            Button("Endereço da Discoteca", systemImage: "gearshape", action: configure)
                .labelStyle(.iconOnly).buttonStyle(.borderless)
                .help("Configurar o endereço da Discoteca")
        }
    }

    private var localHeader: some View {
        HStack {
            Spacer()
            Button("Catálogo", systemImage: "list.bullet.rectangle") {
                localTracks = false
                selectedLocalAlbum = nil
            }
            .buttonStyle(.bordered)
            Text("No Homelab").font(.callout.weight(.semibold)).foregroundStyle(palette.accent)
                .padding(.horizontal, 11).padding(.vertical, 5)
                .background(palette.accentSoft, in: Capsule())
        }
    }

    private var unavailable: some View {
        ContentUnavailableView {
            Label("Conectar à Discoteca", systemImage: "antenna.radiowaves.left.and.right")
        } description: {
            Text("Informe o endereço da Discoteca no seu Homelab para carregar a curadoria.")
        } actions: {
            Button("Configurar endereço", action: configure).buttonStyle(.borderedProminent)
            if section == .tracks { Button("No Homelab") { localTracks = true }.buttonStyle(.bordered) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func load() async {
        if loadedAddress != address {
            entries = []
            loadedAddress = nil
        }
        error = nil
        guard let client else { return }
        do {
            let records = try await client.records()
            try Task.checkCancellation()
            entries = records
            loadedAddress = address
        } catch {
            if !Task.isCancelled { self.error = CatalogError.unavailable.localizedDescription }
        }
    }

    private var filtered: [CatalogRecord] {
        let terms = search.split(whereSeparator: \.isWhitespace)
        let matches = entries.filter { record in
            (section != .discographies || record.isDiscography)
                && (collection.isEmpty || collection == record.collection)
                && (genre.isEmpty || genre == record.axis)
                && (inclusion == .all || record.selected == (inclusion == .selected))
                && terms.allSatisfy { term in
                    [record.artist, record.title, record.axis ?? "", record.collection ?? ""]
                        .joined(separator: " ").localizedStandardContains(term)
                    || (record.highlights ?? []).contains { $0.localizedStandardContains(term) }
                }
        }
        switch sort {
        case .curated: return matches
        case .name: return matches.sorted { $0.artist.localizedStandardCompare($1.artist) == .orderedAscending }
        case .saved: return matches.filter { CatalogAlbum.savedStatuses.contains($0.status) }
                         + matches.filter { !CatalogAlbum.savedStatuses.contains($0.status) }
        case .size: return matches.sorted { ($0.estGb ?? 0) > ($1.estGb ?? 0) }
        }
    }

    private func artists(from entries: [CatalogRecord]) -> [Artist] {
        var groups: [String: Artist] = [:]
        for record in entries {
            for (credit, albums) in Dictionary(grouping: record.albums, by: \.artist) {
                let key = credit.localizedLowercase
                let previous = groups[key]
                groups[key] = Artist(name: previous?.name ?? credit, record: previous?.record ?? record,
                                     albums: (previous?.albums ?? []) + albums)
            }
        }
        return groups.values.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    @ViewBuilder private func catalog(_ client: CatalogClient) -> some View {
        let records = filtered
        let albums = section == .albums ? records.flatMap(\.albums) : []
        let artists = section == .artists ? artists(from: records) : []
        let artist = artists.first { $0.id == selectedArtist }
        let summary = switch section {
        case .artists: artist.map { catalogCount($0.albums.count, "álbum", "álbuns") } ?? catalogCount(artists.count, "artista", "artistas")
        case .albums: catalogCount(albums.count, "álbum", "álbuns")
        default: catalogCount(records.count, "discografia", "discografias")
        }
        CatalogHeading(title: artist?.name ?? section.rawValue, subtitle: loadedAddress == nil ? nil : summary) {
            if artist != nil {
                Button("Todos os artistas", systemImage: "chevron.left") { selectedArtist = nil }
                    .buttonStyle(.bordered)
            } else {
                displayControls
            }
        }
        if loadedAddress != nil {
            filters
            if let error { Label(error, systemImage: "exclamationmark.circle").font(.caption).foregroundStyle(.secondary) }
        }
        if loadedAddress == nil {
            if let error {
                ContentUnavailableView {
                    Label("Curadoria indisponível", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(error)
                } actions: {
                    Button("Tentar de novo") { retry += 1 }.buttonStyle(.borderedProminent)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView("Carregando curadoria…").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        } else if records.isEmpty {
            ContentUnavailableView("Nenhum resultado", systemImage: "magnifyingglass",
                                   description: Text("Tente outra busca ou combinação de filtros."))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                if let artist {
                    albumGallery(artist.albums, client: client, grid: true)
                } else if section == .albums {
                    albumGallery(albums, client: client, grid: albumGrid)
                } else if section == .artists {
                    artistGallery(artists, client: client)
                } else {
                    LazyVStack(spacing: 14) {
                        ForEach(records) { record in shelf(record, client: client) }
                    }
                }
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }

    private var displayControls: some View {
        HStack(spacing: 10) {
            if section != .artists {
                Picker("Ordenar", selection: $sort) {
                    ForEach(RecordSort.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .labelsHidden().fixedSize().accessibilityLabel("Ordenar")
            }
            if section == .artists || section == .albums {
                Picker("Visualização", selection: section == .artists ? $artistGrid : $albumGrid) {
                    Text("Grade").tag(true)
                    Text("Lista").tag(false)
                }
                .labelsHidden().pickerStyle(.segmented).fixedSize().accessibilityLabel("Visualização")
            }
        }
    }

    private var filters: some View {
        HStack(spacing: 10) {
            filter("Estilos", all: "Todos os estilos", options: entries.compactMap(\.axis), selection: $genre)
            filter("Coleções", all: "Todas as coleções", options: entries.compactMap(\.collection), selection: $collection)
            Picker("Minha lista", selection: $inclusion) {
                ForEach(Inclusion.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .labelsHidden().pickerStyle(.segmented).fixedSize().accessibilityLabel("Minha lista")
            Spacer(minLength: 0)
        }
    }

    private func filter(_ label: String, all: String, options: [String], selection: Binding<String>) -> some View {
        Picker(label, selection: selection) {
            Text(all).tag("")
            ForEach(Array(Set(options)).sorted { $0.localizedStandardCompare($1) == .orderedAscending }, id: \.self) {
                Text($0).tag($0)
            }
        }
        .labelsHidden().frame(maxWidth: 182).accessibilityLabel(label)
    }

    private func shelf(_ record: CatalogRecord, client: CatalogClient) -> some View {
        let albums = record.albums
        let saved = albums.filter { CatalogAlbum.savedStatuses.contains($0.status) }.count
        return VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                CatalogCover(url: client.mediaURL(record.coverUrl), icon: "person.crop.circle",
                             initials: String(record.artist.prefix(2)).uppercased(), round: true).frame(width: 38)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text(record.artist).font(.headline).accessibilityAddTraits(.isHeader)
                        if record.tier == "Pilar" {
                            Text("Discografia pilar").font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.accent)
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background(palette.accentSoft, in: Capsule())
                        }
                    }
                    Text([record.year, record.axis].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 5)
                VStack(alignment: .trailing, spacing: 3) {
                    Text("\(saved)/\(albums.count) salvos")
                    if let size = record.estGb, size > 0 {
                        Text("≈ " + size.formatted(.number.locale(Locale(identifier: "pt_BR"))) + " GB")
                    }
                }
                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 12) {
                    ForEach(albums) { album in
                        albumTile(album, client: client).frame(width: 119)
                    }
                }
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .padding(15)
        .discotecaPanel(palette)
    }

    @ViewBuilder private func albumGallery(_ albums: [CatalogAlbum], client: CatalogClient, grid: Bool) -> some View {
        if grid {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 130, maximum: 190), spacing: 14)], alignment: .leading, spacing: 15) {
                ForEach(albums) { albumTile($0, client: client) }
            }
        } else {
            LazyVStack(spacing: 6) {
                ForEach(albums) { album in
                    Button { open(album) } label: {
                        HStack(spacing: 11) {
                            CatalogCover(url: client.cover(for: album), icon: "opticaldisc").frame(width: 40)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(album.title).font(.callout.weight(.semibold)).lineLimit(1)
                                Text(album.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                            Spacer(minLength: 8)
                            albumMetadata(album, inline: true)
                            Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.secondary)
                        }
                        .padding(8).discotecaPanel(palette)
                    }
                    .buttonStyle(DiscotecaPressStyle())
                    .accessibilityLabel("Faixas de \(album.title), \(album.artist)")
                }
            }
        }
    }

    private func albumTile(_ album: CatalogAlbum, client: CatalogClient) -> some View {
        Button { open(album) } label: {
            VStack(alignment: .leading, spacing: 5) {
                CatalogCover(url: client.cover(for: album), icon: "opticaldisc")
                Text(album.title).font(.callout.weight(.semibold)).lineLimit(1)
                Text(album.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                albumMetadata(album)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(8)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.border).allowsHitTesting(false))
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel("Faixas de \(album.title), \(album.artist)")
        .help("\(album.title) · \(album.artist)")
    }

    private func albumMetadata(_ album: CatalogAlbum, inline: Bool = false) -> some View {
        let available = CatalogAlbum.savedStatuses.contains(album.status)
        let size = downloadSizeText(album.size?.sizeBytes, estimated: album.size?.sizeEstimated == true)
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 4) {
                Circle().fill(available ? palette.online : album.selected ? palette.accent : Color.secondary.opacity(0.6))
                    .frame(width: 5, height: 5).accessibilityHidden(true)
                Text(available ? "Salvo" : album.selected ? "Na lista" : "Sugestão").fixedSize()
                if let year = album.year, !year.isEmpty { Text("· " + year) }
                if inline, let size { Text("· " + size) }
            }
            if !inline && section == .albums {
                Text(size ?? " ").accessibilityHidden(size == nil)
            }
        }
        .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
    }

    @ViewBuilder private func artistGallery(_ artists: [Artist], client: CatalogClient) -> some View {
        if artistGrid {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 136, maximum: 185), spacing: 13)], alignment: .leading, spacing: 13) {
                ForEach(artists) { artist in
                    Button { selectedArtist = artist.id } label: {
                        VStack(spacing: 7) {
                            artistCover(artist, client: client).frame(width: 76)
                            Text(artist.name).font(.callout.weight(.semibold)).lineLimit(1)
                            Text(artistSummary(artist)).font(.caption).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity).padding(11).discotecaPanel(palette)
                    }
                    .buttonStyle(DiscotecaPressStyle())
                    .accessibilityLabel(artist.name + ", " + artistSummary(artist))
                }
            }
        } else {
            LazyVStack(spacing: 6) {
                ForEach(artists) { artist in
                    Button { selectedArtist = artist.id } label: {
                        HStack(spacing: 11) {
                            artistCover(artist, client: client).frame(width: 41)
                            Text(artist.name).font(.callout.weight(.semibold)).lineLimit(1)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Text(artist.record.axis ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            Text(artistSummary(artist)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                                .frame(width: 85, alignment: .trailing)
                            Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.secondary)
                        }
                        .padding(9).discotecaPanel(palette)
                    }
                    .buttonStyle(DiscotecaPressStyle())
                    .accessibilityLabel(artist.name + ", " + artistSummary(artist))
                }
            }
        }
    }

    private func artistSummary(_ artist: Artist) -> String {
        catalogCount(Set(artist.albums.map(\.title)).count, "álbum", "álbuns")
    }

    private func artistCover(_ artist: Artist, client: CatalogClient) -> some View {
        let url = artist.name == artist.record.artist ? client.mediaURL(artist.record.coverUrl)
            : artist.albums.first.flatMap { client.cover(for: $0) }
        return CatalogCover(url: url, icon: "person.crop.circle", initials: String(artist.name.prefix(2)).uppercased(), round: true)
    }

    @State private var sourceSection: CatalogSection = .albums

    private func open(_ album: CatalogAlbum) {
        sourceSection = section
        selectedLocalAlbum = nil
        selectedAlbum = album
        search = ""
        section = .tracks
    }

    private func returnFromAlbum() {
        selectedAlbum = nil
        section = sourceSection
    }
}
