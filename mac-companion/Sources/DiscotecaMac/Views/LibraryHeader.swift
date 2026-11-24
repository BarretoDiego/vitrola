import DiscotecaCore
import SwiftUI

struct LibraryHeader: View {
    let library: LibraryStore
    let scenery: Scenery
    let connect: () -> Void
    let browse: () -> Void
    let downloads: () -> Void
    let podcasts: () -> Void
    let openAlbum: (Song) -> Void
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    private var albums: [Song] {
        var seen = Set<String>()
        var result: [Song] = []
        for song in library.tracks {
            guard let album = song.album, !album.isEmpty else { continue }
            let key = song.albumId ?? "\(song.artist ?? "")/\(album)"
            if seen.insert(key).inserted { result.append(song) }
            if result.count == 6 { break }
        }
        return result
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    hero
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 12) { shortcuts }
                        VStack(spacing: 9) { shortcuts }
                    }
                    .padding(.horizontal, 14)
                    .padding(.bottom, 14)
                }
                .background {
                    ZStack {
                        LinearGradient(colors: palette.hero, startPoint: .topLeading, endPoint: .bottomTrailing)
                        SceneryBackdrop(scene: scenery)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 25))
                .overlay(RoundedRectangle(cornerRadius: 25).strokeBorder(palette.border).allowsHitTesting(false))
                let highlights = albums
                if let featured = highlights.first(where: { $0.coverArt != nil }) ?? highlights.first {
                    if highlights.count == 1 {
                        feature(featured)
                    } else {
                        albumSection(featured: featured, others: highlights.filter { $0.id != featured.id })
                    }
                }
            }
            .padding(.horizontal, 23)
            .padding(.top, 2)
            .padding(.bottom, 12)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private var shortcuts: some View {
        Group {
                    shortcut(
                        "Músicas", subtitle: library.connection == nil ? "Explore sua biblioteca" : count(library.tracks.count),
                        icon: "music.note.list", action: browse
                    )
                    shortcut(
                        "Downloads", subtitle: library.connection == nil ? "Sua música offline" : count(library.localFiles.count),
                        icon: "arrow.down.to.line", action: downloads
                    )
                    shortcut("Podcasts", subtitle: "Episódios do homelab", icon: "mic", action: podcasts)
        }
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Sua Discoteca")
                .font(.system(size: 41, weight: .bold))
                .tracking(-1.8)
                .accessibilityAddTraits(.isHeader)
            Text(library.connection == nil ? "Ouça sua música do homelab ou do servidor neste Mac." : "Músicas e podcasts da sua biblioteca.")
                .font(.callout).foregroundStyle(.secondary)
                .lineLimit(2)
            if library.isLoading {
                ProgressView("Atualizando biblioteca…").controlSize(.small).padding(.top, 5)
            } else {
                Button(action: library.connection == nil ? connect : browse) {
                    Label(library.connection == nil ? "Conectar biblioteca" : "Explorar músicas",
                          systemImage: library.connection == nil ? "network" : "music.note")
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(palette.accentInk)
                        .padding(.horizontal, 13).frame(height: 34)
                        .background(Capsule().fill(LinearGradient(colors: palette.control, startPoint: .top, endPoint: .bottom)))
                        .overlay(Capsule().strokeBorder(.white.opacity(0.24)))
                }
                .buttonStyle(DiscotecaPressStyle())
                .padding(.top, 4)
            }
            if let message = library.statusMessage {
                Label(message, systemImage: "info.circle").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(23)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func shortcut(_ title: String, subtitle: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(palette.accent)
                    .frame(width: 43, height: 43)
                    .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.headline)
                    Text(subtitle).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            }
            .padding(12)
            .discotecaPanel(palette)
        }
        .buttonStyle(DiscotecaPressStyle())
        .frame(minWidth: 175)
        .accessibilityElement(children: .combine)
    }

    private func albumSection(featured: Song, others: [Song]) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: 12) {
                feature(featured).frame(minWidth: 235, maxWidth: 320)
                shelf(tracks: others).frame(minWidth: 330)
            }
            VStack(alignment: .leading, spacing: 12) {
                feature(featured)
                shelf(tracks: others)
            }
        }
    }

    private func feature(_ song: Song) -> some View {
        HStack(spacing: 13) {
            LibraryCover(library: library, song: song, size: 88)
            VStack(alignment: .leading, spacing: 5) {
                Text("Álbum em destaque").font(.caption.weight(.bold)).foregroundStyle(palette.accent)
                Text(song.album ?? song.title).font(.title3.weight(.bold)).lineLimit(2)
                if let artist = song.artist { Text(artist).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                Button("Ver álbum", systemImage: "chevron.right") { openAlbum(song) }
                    .labelStyle(.titleAndIcon).buttonStyle(.borderless).foregroundStyle(palette.accent)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(13)
        .frame(maxWidth: .infinity, minHeight: 141)
        .discotecaPanel(palette)
    }

    private func shelf(tracks: [Song]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Álbuns da biblioteca").font(.callout.weight(.semibold)).accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal) {
                HStack(spacing: 13) {
                    ForEach(tracks) { song in
                        Button { openAlbum(song) } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                LibraryCover(library: library, song: song, size: 66)
                                Text(song.album ?? song.title).font(.caption2.weight(.semibold)).lineLimit(1)
                            }
                            .frame(width: 73, alignment: .leading)
                        }
                        .buttonStyle(DiscotecaPressStyle())
                        .help(song.album ?? song.title)
                    }
                }
            }
            .scrollIndicators(.never)
        }
        .padding(13)
        .frame(maxWidth: .infinity, minHeight: 141, alignment: .leading)
        .discotecaPanel(palette)
    }

    private func count(_ value: Int) -> String {
        value.formatted() + (value == 1 ? " faixa" : " faixas")
    }
}
