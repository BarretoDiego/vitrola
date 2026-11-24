import SwiftUI

struct LyricsView: View {
    let library: LibraryStore
    let close: () -> Void
    @State private var following = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme

    private var active: Int? {
        guard let lyrics = library.lyrics, lyrics.synced else { return nil }
        let elapsed = library.elapsed * 1000
        return lyrics.line.indices.last { index in
            lyrics.line[index].start.map { $0 <= elapsed } ?? false
        }
    }

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    if let song = library.current {
                        ArtworkView(library: library, coverArt: song.coverArt, pixels: 128, corner: 6)
                            .frame(width: 40, height: 40)
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Letra").font(.headline).accessibilityAddTraits(.isHeader)
                        if let song = library.current {
                            Text(song.title).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                    Button("Fechar letras", systemImage: "xmark", action: close)
                        .labelStyle(.iconOnly).buttonStyle(.borderless)
                        .foregroundStyle(.secondary).help("Fechar letras")
                }
                if library.lyrics?.synced == true {
                    Toggle("Acompanhar reprodução", isOn: $following).toggleStyle(.switch).controlSize(.small)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.glass)

            if let lyrics = library.lyrics {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 10) {
                            ForEach(lyrics.line.indices, id: \.self) { index in
                                let selected = index == active
                                Text(lyrics.line[index].value)
                                    .font(.title3.weight(selected ? .semibold : .regular))
                                    .foregroundStyle(selected ? palette.accent : Color.primary)
                                    .padding(.vertical, 8)
                                    .padding(.horizontal, 10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(selected ? palette.accentSoft : .clear,
                                                in: RoundedRectangle(cornerRadius: 12))
                                    .accessibilityAddTraits(selected ? .isSelected : [])
                                    .id(index)
                            }
                        }
                        .padding([.bottom, .horizontal], 12)
                    }
                    .onChange(of: active, initial: true) { _, _ in scroll(proxy) }
                    .onChange(of: following) { _, _ in scroll(proxy) }
                }
            } else if library.lyricsLoading {
                ProgressView("Buscando letra…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ContentUnavailableView("Letra indisponível", systemImage: "quote.bubble",
                                       description: Text("As letras aparecem quando estão disponíveis na biblioteca."))
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(palette.surface)
    }

    private func scroll(_ proxy: ScrollViewProxy) {
        guard following, let active else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) { proxy.scrollTo(active, anchor: .center) }
    }
}
