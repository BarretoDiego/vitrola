import DiscotecaCore
import SwiftUI

/// Painel "A seguir": faixa atual, fila editável, toggle Autoplay (`∞`) e seção expansível de Histórico.
struct QueueView: View {
    let library: LibraryStore
    var embedded = false

    @State private var selection = Set<UUID>()
    @State private var showHistory = false
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var primaryInk: Color { embedded ? .white : .primary }
    private var secondaryInk: Color { embedded ? .white.opacity(0.68) : .secondary }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !embedded {
                HStack(spacing: 8) {
                    Text("A seguir").font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    autoplayToggle
                    if !library.upNext.isEmpty {
                        Text("\(library.upNext.count)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }

            if library.current == nil && library.queueHistory.isEmpty {
                ContentUnavailableView(
                    "Fila vazia",
                    systemImage: "list.bullet",
                    description: Text("Toque algo ou use “Tocar a seguir” ou “Tocar por último”.")
                )
                .foregroundStyle(embedded ? Color.white.opacity(0.85) : Color.primary)
                .frame(maxHeight: .infinity)
            } else {
                List(selection: $selection) {
                    if !library.queueHistory.isEmpty {
                        Section {
                            if showHistory {
                                ForEach(library.queueHistory.reversed()) { entry in
                                    Button {
                                        library.replayFromHistory(entry)
                                    } label: {
                                        row(entry.song, leading: "clock.arrow.circlepath", highlight: false)
                                    }
                                    .buttonStyle(.plain)
                                    .listRowBackground(Color.clear)
                                }
                            }
                        } header: {
                            HStack(spacing: 6) {
                                Button {
                                    withAnimation(.easeInOut(duration: 0.2)) { showHistory.toggle() }
                                } label: {
                                    HStack(spacing: 4) {
                                        Image(systemName: showHistory ? "chevron.down" : "chevron.right")
                                            .font(.caption2.weight(.bold))
                                        Text("Histórico (\(library.queueHistory.count))")
                                    }
                                    .foregroundStyle(secondaryInk)
                                }
                                .buttonStyle(.plain)
                                Spacer(minLength: 4)
                                if showHistory {
                                    Button("Limpar") { library.clearHistory() }
                                        .buttonStyle(.plain)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(embedded ? Color.white.opacity(0.84) : palette.accent)
                                }
                            }
                        }
                    }

                    if let current = library.current {
                        Section {
                            row(current, leading: library.isPlaying ? "waveform" : "speaker.fill", highlight: true)
                                .listRowBackground(Color.clear)
                        } header: {
                            Text("Tocando agora")
                                .foregroundStyle(secondaryInk)
                        }
                    }

                    Section {
                        if library.upNext.isEmpty {
                            Text(library.autoplayEnabled ? "Autoplay (∞) buscará faixas similares automaticamente." : "Nada na fila depois desta faixa.")
                                .font(.callout)
                                .foregroundStyle(secondaryInk)
                                .listRowBackground(Color.clear)
                        } else {
                            ForEach(library.upNext) { item in
                                row(item.song, leading: nil, highlight: false)
                                    .tag(item.id)
                                    .listRowBackground(Color.clear)
                            }
                            .onMove { source, destination in
                                library.moveUpcoming(fromOffsets: source, toOffset: destination)
                            }
                        }
                    } header: {
                        HStack(spacing: 8) {
                            Text(upcomingHeader)
                                .foregroundStyle(secondaryInk)
                            Spacer(minLength: 4)
                            if embedded {
                                autoplayToggle
                            }
                            if !library.upNext.isEmpty {
                                Button("Limpar") {
                                    library.clearUpcoming()
                                    selection.removeAll()
                                }
                                .buttonStyle(.plain)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(embedded ? Color.white.opacity(0.88) : palette.accent)
                                .help("Limpar faixas futuras da fila")
                            }
                        }
                    }
                }
                .listStyle(.sidebar)
                .scrollContentBackground(.hidden)
                .contextMenu(forSelectionType: UUID.self) { ids in
                    let chosen = library.upNext.filter { ids.contains($0.id) }
                    if !chosen.isEmpty {
                        Button("Remover da fila", systemImage: "minus.circle") {
                            library.removeFromQueue(chosen)
                        }
                    }
                } primaryAction: { ids in
                    if let item = library.upNext.first(where: { ids.contains($0.id) }) {
                        library.jump(to: item)
                    }
                }
                .onDeleteCommand {
                    library.removeFromQueue(library.upNext.filter { selection.contains($0.id) })
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(embedded ? Color.clear : palette.surface.opacity(0.4))
    }

    private var autoplayToggle: some View {
        Button {
            library.toggleAutoplay()
        } label: {
            Image(systemName: "infinity")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(
                    library.autoplayEnabled
                        ? (embedded ? library.coverPalette.accent.color : palette.accent)
                        : secondaryInk
                )
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(
                    library.autoplayEnabled
                        ? (embedded ? Color.white.opacity(0.18) : palette.accentSoft)
                        : .clear,
                    in: Capsule()
                )
        }
        .buttonStyle(.plain)
        .help(library.autoplayEnabled ? "Desativar Autoplay de similares (∞)" : "Ativar Autoplay de similares (∞)")
        .accessibilityLabel("Autoplay de similares")
        .accessibilityAddTraits(library.autoplayEnabled ? .isSelected : [])
    }

    private var upcomingHeader: String {
        let count = library.upNext.count
        return count > 0 ? "A seguir (\(count))" : "A seguir"
    }

    private func row(_ song: Song, leading: String?, highlight: Bool) -> some View {
        HStack(spacing: 10) {
            ArtworkView(library: library, coverArt: song.coverArt, pixels: 128, corner: 5)
                .frame(width: 36, height: 36)
            VStack(alignment: .leading, spacing: 1) {
                Text(song.title)
                    .lineLimit(1)
                    .foregroundStyle(highlight ? (embedded ? Color.white : palette.accent) : primaryInk)
                    .fontWeight(highlight ? .semibold : .regular)
                if let artist = song.artist {
                    Text(artist)
                        .font(.caption)
                        .foregroundStyle(secondaryInk)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            if let leading {
                Image(systemName: leading)
                    .font(.caption)
                    .foregroundStyle(highlight ? (embedded ? Color.white : palette.accent) : secondaryInk)
            } else if let duration = song.duration {
                Text(formatDuration(duration))
                    .font(.caption.monospacedDigit())
                    .foregroundStyle(secondaryInk)
            }
        }
    }
}
