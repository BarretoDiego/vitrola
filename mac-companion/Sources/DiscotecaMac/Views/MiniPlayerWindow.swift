import AppKit
import DiscotecaCore
import SwiftUI

/// MiniPlayer flutuante dedicado (`⌥⌘M`) com modo compacto/expandido e opção "Sempre no topo".
struct MiniPlayerWindow: View {
    @Bindable var library: LibraryStore
    let navigator: Navigator

    @AppStorage("discoteca.miniplayer.floating") private var alwaysOnTop = true
    @AppStorage("discoteca.miniplayer.expanded") private var expanded = false
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var seekable: Bool { library.duration > 0 && !library.isBuffering }

    var body: some View {
        VStack(spacing: 12) {
            if expanded {
                expandedArtwork
            }

            HStack(spacing: 10) {
                if !expanded {
                    miniArtwork
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(library.current?.title ?? "Sem reprodução")
                        .font(.callout.weight(.semibold))
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                if let song = library.current, !library.isPodcast, !library.isRadio {
                    FavoriteHeartButton(isStarred: library.isStarred(song), size: 14, hitSize: 26) {
                        library.toggleStar(song)
                    }
                    .disabled(!library.isOnline)
                }

                Button {
                    withAnimation(.easeInOut(duration: 0.2)) { expanded.toggle() }
                } label: {
                    Image(systemName: expanded ? "chevron.down.circle" : "chevron.up.circle")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help(expanded ? "Modo compacto" : "Expandir capa")

                Button {
                    alwaysOnTop.toggle()
                } label: {
                    Image(systemName: alwaysOnTop ? "pin.fill" : "pin")
                        .font(.system(size: 12))
                        .foregroundStyle(alwaysOnTop ? palette.accent : .secondary)
                }
                .buttonStyle(.plain)
                .help(alwaysOnTop ? "Desativar Sempre no topo" : "Manter sobre outras janelas")
            }

            // Barra de progresso fina
            if library.duration > 0 {
                Slider(
                    value: Binding(
                        get: { min(library.elapsed, max(1, library.duration)) },
                        set: { library.seek($0) }
                    ),
                    in: 0...max(1, library.duration)
                )
                .controlSize(.mini)
                .disabled(!seekable)
            }

            // Controles de transporte + volume compacto
            HStack(spacing: 12) {
                if !library.isPodcast && !library.isRadio {
                    Button { library.toggleShuffle() } label: {
                        Image(systemName: "shuffle")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(library.shuffle ? palette.accent : .secondary)
                    }
                    .buttonStyle(.plain)
                    .help("Aleatório (⌘S)")
                }

                Spacer(minLength: 0)

                Button { library.previous() } label: {
                    Image(systemName: library.isPodcast ? "gobackward.15" : "backward.end.fill")
                        .font(.system(size: 13, weight: .semibold))
                }
                .buttonStyle(.plain)
                .disabled(!library.hasPrevious)

                Button { library.togglePlayback() } label: {
                    Image(systemName: library.isPlaying ? "pause.fill" : "play.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 34, height: 34)
                        .background(
                            LinearGradient(colors: palette.control, startPoint: .top, endPoint: .bottom),
                            in: Circle()
                        )
                }
                .buttonStyle(DiscotecaPressStyle())
                .disabled(library.current == nil)

                Button { library.next(manual: true) } label: {
                    Image(systemName: library.isPodcast ? "goforward.15" : "forward.end.fill")
                        .font(.system(size: 13, weight: .semibold))
                }
                .buttonStyle(.plain)
                .disabled(!library.hasNext)

                Spacer(minLength: 0)

                if !library.isPodcast && !library.isRadio {
                    Button { library.cycleRepeatMode() } label: {
                        Image(systemName: library.repeatMode == .one ? "repeat.1" : "repeat")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(library.repeatMode != .off ? palette.accent : .secondary)
                    }
                    .buttonStyle(.plain)
                    .help("\(library.repeatMode.label) (⌘R)")
                }
            }
        }
        .padding(14)
        .frame(width: 336)
        .frame(height: expanded ? 390 : 126)
        .background(palette.surface.opacity(0.92))
        .background(FloatingWindowBridge(alwaysOnTop: alwaysOnTop))
        .tint(palette.accent)
    }

    private var subtitle: String {
        if let radio = library.activeRadio {
            return "Rádio ao vivo · \(radio.name)"
        }
        return library.current?.artist ?? "Escolha uma música"
    }

    private var miniArtwork: some View {
        Group {
            if let artwork = library.artwork {
                Image(nsImage: artwork).resizable().scaledToFill()
            } else {
                Image(systemName: "opticaldisc")
                    .foregroundStyle(palette.accent)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(palette.accentSoft)
            }
        }
        .frame(width: 44, height: 44)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private var expandedArtwork: some View {
        Group {
            if let artwork = library.artwork {
                Image(nsImage: artwork).resizable().scaledToFill()
            } else {
                ZStack {
                    LinearGradient(colors: palette.hero, startPoint: .topLeading, endPoint: .bottomTrailing)
                    Image(systemName: "opticaldisc")
                        .font(.system(size: 48))
                        .foregroundStyle(palette.accent)
                }
            }
        }
        .frame(width: 240, height: 240)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .shadow(color: .black.opacity(0.24), radius: 14, y: 6)
    }
}

private struct FloatingWindowBridge: NSViewRepresentable {
    let alwaysOnTop: Bool

    func makeNSView(context: Context) -> NSView { NSView() }

    func updateNSView(_ nsView: NSView, context: Context) {
        DispatchQueue.main.async {
            guard let window = nsView.window else { return }
            window.level = alwaysOnTop ? .floating : .normal
            window.collectionBehavior.insert(.canJoinAllSpaces)
        }
    }
}
