import DiscotecaCore
import SwiftUI

/// Painel "A seguir": faixa atual e o que vem depois dela na fila.
struct QueueView: View {
    let library: LibraryStore

    @State private var selection = Set<UUID>()
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("A seguir").font(.headline).padding(.horizontal, 16).padding(.vertical, 12)
                .accessibilityAddTraits(.isHeader)
            if library.current == nil {
                ContentUnavailableView("Fila vazia", systemImage: "list.bullet",
                                       description: Text("Toque algo ou use “Adicionar à fila”."))
                    .frame(maxHeight: .infinity)
            } else {
                List(selection: $selection) {
                    if let current = library.current {
                        Section("Tocando agora") {
                            row(current, leading: library.isPlaying ? "waveform" : "speaker.fill", highlight: true)
                        }
                    }
                    Section("A seguir") {
                        if library.upNext.isEmpty {
                            Text("Nada na fila depois desta faixa.").font(.callout).foregroundStyle(.secondary)
                        }
                        ForEach(library.upNext) { item in
                            row(item.song, leading: nil, highlight: false).tag(item.id)
                        }
                    }
                }
                .listStyle(.sidebar)
                .scrollContentBackground(.hidden)
                .contextMenu(forSelectionType: UUID.self) { ids in
                    let chosen = library.upNext.filter { ids.contains($0.id) }
                    if !chosen.isEmpty {
                        Button("Remover da fila", systemImage: "minus.circle") { library.removeFromQueue(chosen) }
                    }
                } primaryAction: { ids in
                    if let item = library.upNext.first(where: { ids.contains($0.id) }) { library.jump(to: item) }
                }
                .onDeleteCommand {
                    library.removeFromQueue(library.upNext.filter { selection.contains($0.id) })
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(palette.surface.opacity(0.4))
    }

    private func row(_ song: Song, leading: String?, highlight: Bool) -> some View {
        HStack(spacing: 10) {
            ArtworkView(library: library, coverArt: song.coverArt, pixels: 128, corner: 5)
                .frame(width: 36, height: 36)
            VStack(alignment: .leading, spacing: 1) {
                Text(song.title).lineLimit(1).foregroundStyle(highlight ? palette.accent : .primary)
                if let artist = song.artist { Text(artist).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            }
            Spacer(minLength: 4)
            if let leading { Image(systemName: leading).foregroundStyle(palette.accent) }
            else if let duration = song.duration {
                Text(formatDuration(duration)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
    }
}
