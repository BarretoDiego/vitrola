import AppKit
import DiscotecaCore
import SwiftUI

struct PlayerBar: View {
    @Bindable var library: LibraryStore
    let navigator: Navigator
    let coverNamespace: Namespace.ID

    @AppStorage("discoteca.waveform") private var waveformMode = WaveformMode.fixed
    @State private var scrubbing = false
    @State private var stagedPosition = 0.0
    @State private var coverHovered = false
    @State private var showTimerPopover = false
    @Environment(\.openWindow) private var openWindow
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var playingLabel: String { library.isPlaying ? "Pausar" : "Reproduzir" }
    private var seekable: Bool { library.duration > 0 && !library.isBuffering && !library.isRadio }
    private var showLyrics: Bool { navigator.panel == .lyrics }
    private var showQueue: Bool { navigator.panel == .queue }

    var body: some View {
        let barShape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        VStack(spacing: 6) {
            if let proposal = library.remoteSessionProposal {
                remoteResumeBanner(proposal)
            }

            VStack(spacing: 6) {
                if let message = library.playerMessage {
                    HStack(spacing: 8) {
                        if library.isReconnecting {
                            ProgressView().controlSize(.mini)
                        } else {
                            Image(systemName: "exclamationmark.circle.fill")
                                .font(.caption)
                                .foregroundStyle(.orange)
                        }
                        Text(message)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.tail)
                        Spacer(minLength: 8)
                        if library.connection != nil && !library.isOnline && !library.isReconnecting {
                            Button("Reconectar") {
                                Task { await library.reconnectIfNeeded(silent: false) }
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.mini)
                        }
                        Button {
                            library.dismissPlayerMessage()
                        } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(.secondary)
                                .frame(width: 18, height: 18)
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .help("Dispensar aviso")
                        .accessibilityLabel("Dispensar aviso")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }

                // Layout horizontal rígido e contido (sem ViewThatFits nem GlassEffectContainer envolvendo a barra)
                // para nunca causar overflow horizontal em nenhuma largura de janela.
                HStack(spacing: 12) {
                    nowPlaying
                        .frame(minWidth: 160, idealWidth: 215, maxWidth: 250, alignment: .leading)

                    controls
                        .fixedSize()

                    timeline
                        .frame(minWidth: 110, maxWidth: .infinity)
                        .layoutPriority(1)

                    rightUtilities
                        .fixedSize()
                }
                .frame(minWidth: 0, maxWidth: .infinity)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .frame(minWidth: 0, maxWidth: .infinity)
            .vitrolaGlass(in: barShape)
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 10)
        .padding(.top, 6)
        .frame(minWidth: 0, maxWidth: .infinity)
        .clipped()
        .background(palette.canvas)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(palette.border.opacity(0.45))
                .frame(height: 1)
        }
        .onChange(of: library.current?.id) { _, _ in scrubbing = false }
        .onChange(of: waveformMode == .animated && !reduceMotion, initial: true) { _, enabled in
            library.setReactiveWaveform(enabled)
        }
        .onDisappear { library.setReactiveWaveform(false) }
    }

    private func remoteResumeBanner(_ proposal: RemoteSessionProposal) -> some View {
        let songTitle = proposal.songTitle
        let device = proposal.deviceName.isEmpty ? "outro aparelho" : proposal.deviceName
        return HStack(spacing: 10) {
            Image(systemName: "arrow.triangle.2.circlepath.circle.fill")
                .foregroundStyle(palette.accent)
            Text("Continuar “\(songTitle)” (\(formatDuration(proposal.positionSeconds))) de \(device)?")
                .font(.caption.weight(.medium))
                .lineLimit(1)
            Spacer(minLength: 8)
            Button("Retomar") { library.acceptRemoteSessionProposal() }
                .buttonStyle(.borderedProminent)
                .controlSize(.mini)
            Button("Ignorar") { library.dismissRemoteSessionProposal() }
                .buttonStyle(.borderless)
                .controlSize(.mini)
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
        .frame(minWidth: 0, maxWidth: .infinity)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(palette.border))
    }

    private var rightUtilities: some View {
        HStack(spacing: 6) {
            if let signalPath = library.currentSignalPath {
                SignalPathBadgeButton(signalPath: signalPath)
            }
            timerAndSpeedButton
            RoutePickerView(
                activeTintColor: NSColor(palette.accent),
                foregroundColor: NSColor.secondaryLabelColor
            )
            .frame(width: 24, height: 24)
            .help("AirPlay e saída de áudio")
            lyricsButton
            queueButton
            panelButton("Abrir MiniPlayer (⌥⌘M)", icon: "pip.enter", active: false, enabled: true) {
                openWindow(id: "miniplayer")
            }
            volume
        }
    }

    private var timerAndSpeedButton: some View {
        let active = library.sleepTimer.isActive || abs(library.playbackRate - 1.0) > 0.01
        return Button {
            showTimerPopover.toggle()
        } label: {
            HStack(spacing: 3) {
                Image(systemName: library.sleepTimer.isActive ? "moon.zzz.fill" : "gauge.with.needle")
                    .font(.system(size: 12, weight: .semibold))
                if let remaining = library.sleepTimer.formattedRemaining {
                    Text(remaining).font(.caption2.monospacedDigit().weight(.semibold))
                } else if abs(library.playbackRate - 1.0) > 0.01 {
                    Text(String(format: "%.2gx", library.playbackRate)).font(.caption2.monospacedDigit().weight(.semibold))
                }
            }
            .foregroundStyle(active ? palette.accent : .secondary)
            .padding(.horizontal, active ? 7 : 0)
            .frame(minWidth: 28, minHeight: 28, maxHeight: 28)
            .background(active ? palette.accentSoft : .clear, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(DiscotecaPressStyle())
        .help("Timer de sono e velocidade")
        .popover(isPresented: $showTimerPopover, arrowEdge: .top) {
            TimerAndSpeedPopover(library: library)
        }
    }

    private var lyricsButton: some View {
        panelButton(
            showLyrics ? "Ocultar letras (⌥⌘L)" : "Mostrar letras (⌥⌘L)",
            icon: showLyrics ? "quote.bubble.fill" : "quote.bubble",
            active: showLyrics,
            enabled: library.current != nil && !library.isPodcast && !library.isRadio
        ) {
            navigator.panel = showLyrics ? nil : .lyrics
        }
    }

    private var queueButton: some View {
        panelButton(showQueue ? "Ocultar fila (⌥⌘U)" : "Mostrar fila (⌥⌘U)", icon: "list.bullet", active: showQueue, enabled: true) {
            navigator.panel = showQueue ? nil : .queue
        }
    }

    private func panelButton(_ label: String, icon: String, active: Bool, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 13))
                .foregroundStyle(enabled ? (active ? palette.accent : Color.secondary) : Color.secondary.opacity(0.45))
                .frame(width: 28, height: 28)
                .background(active ? palette.accentSoft : .clear, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel(label)
        .accessibilityAddTraits(active ? .isSelected : [])
        .help(label)
        .disabled(!enabled)
    }

    private var volume: some View {
        HStack(spacing: 4) {
            Image(systemName: library.volume == 0 ? "speaker.slash" : "speaker.wave.1")
                .font(.caption)
                .accessibilityHidden(true)
            Slider(value: $library.volume, in: 0...1) { Text("Volume") }
                .labelsHidden()
                .controlSize(.small)
                .frame(width: 58)
        }
        .foregroundStyle(.secondary)
        .help("Volume (⌘↑ / ⌘↓)")
    }

    private var nowPlaying: some View {
        HStack(spacing: 9) {
            Button {
                guard library.current != nil else { return }
                withAnimation(reduceMotion ? nil : .spring(response: 0.34, dampingFraction: 0.86)) {
                    navigator.isFullScreenPlayer = true
                }
            } label: {
                ZStack {
                    if let artwork = library.artwork {
                        Image(nsImage: artwork).resizable().scaledToFill()
                    } else {
                        Image(systemName: library.isRadio ? "dot.radiowaves.left.and.right" : (library.isPodcast ? "mic.fill" : "opticaldisc"))
                            .font(.title3)
                            .foregroundStyle(palette.accent)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(palette.accentSoft)
                    }
                    if coverHovered && library.current != nil {
                        Color.black.opacity(0.42)
                        Image(systemName: "arrow.up.left.and.arrow.down.right")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(.white)
                    }
                }
                .frame(width: 42, height: 42)
                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                .matchedGeometryEffect(id: "vitrola.activeCover", in: coverNamespace, isSource: !navigator.isFullScreenPlayer)
            }
            .buttonStyle(.plain)
            .disabled(library.current == nil)
            .onHover { coverHovered = $0 }
            .help("Abrir Tocando agora em tela cheia (⇧⌘F)")
            .accessibilityLabel("Expandir player em tela cheia")

            VStack(alignment: .leading, spacing: 2) {
                let song = library.current
                Button { if let song { navigator.show(album: song) } } label: {
                    Text(song?.title ?? "Sem reprodução")
                        .font(.callout.weight(.semibold))
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                .buttonStyle(.plain)
                .disabled(song?.albumId == nil)
                .help(song?.album.map { "Ir para o álbum “\($0)”" } ?? (song?.title ?? "Sem reprodução"))

                if library.isBuffering || library.isPreparing {
                    Text("Carregando áudio…").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                } else if let radio = library.activeRadio {
                    Text("Ao vivo · \(radio.name)").font(.caption).foregroundStyle(palette.accent).lineLimit(1)
                } else if let song {
                    Button { navigator.show(artist: song) } label: {
                        Text(subtitleText(for: song))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.tail)
                    }
                    .buttonStyle(.plain)
                    .disabled(song.artistId == nil)
                } else {
                    Text("Escolha uma música").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)

            if let song = library.current, !library.isPodcast, !library.isRadio {
                FavoriteHeartButton(isStarred: library.isStarred(song), size: 14, hitSize: 26) {
                    library.toggleStar(song)
                }
                .disabled(!library.isOnline)
            }
        }
    }

    private func subtitleText(for song: Song) -> String {
        let parts = [song.artist, library.isPodcast ? nil : song.album]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
        return parts.joined(separator: " · ")
    }

    private var controls: some View {
        HStack(spacing: 6) {
            if !library.isPodcast && !library.isRadio {
                modeToggle(
                    title: library.shuffle ? "Desativar aleatório (⌘S)" : "Ativar aleatório (⌘S)",
                    icon: "shuffle",
                    active: library.shuffle
                ) { library.toggleShuffle() }
            }

            if library.isPodcast {
                transport("Retroceder 15 segundos", icon: "gobackward.15", enabled: seekable) { library.seekRelative(-15) }
            } else {
                transport("Faixa anterior", icon: "backward.end.fill", enabled: library.hasPrevious) { library.previous() }
            }

            let canPlay = library.current != nil
            Button {
                library.togglePlayback()
            } label: {
                Group {
                    if library.isBuffering || library.isPreparing { ProgressView().controlSize(.small).tint(.white) }
                    else { Image(systemName: library.isPlaying ? "pause.fill" : "play.fill") }
                }
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(canPlay ? Color.white : Color.secondary)
                .frame(width: 36, height: 36)
                .background {
                    if canPlay {
                        Circle().fill(LinearGradient(colors: palette.control, startPoint: .top, endPoint: .bottom))
                    } else {
                        Circle().fill(.quaternary)
                    }
                }
            }
            .accessibilityLabel(playingLabel)
            .buttonStyle(DiscotecaPressStyle())
            .help(playingLabel)
            .disabled(!canPlay)

            if library.isPodcast {
                transport("Avançar 15 segundos", icon: "goforward.15", enabled: seekable) { library.seekRelative(15) }
            } else {
                transport("Próxima faixa", icon: "forward.end.fill", enabled: library.hasNext) { library.next(manual: true) }
            }

            if !library.isPodcast && !library.isRadio {
                modeToggle(
                    title: "\(library.repeatMode.label) (⌘R)",
                    icon: library.repeatMode == .one ? "repeat.1" : "repeat",
                    active: library.repeatMode != .off
                ) { library.cycleRepeatMode() }
            }
        }
    }

    private func modeToggle(title: String, icon: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(active ? palette.accent : .secondary)
                .frame(width: 26, height: 26)
                .background(active ? palette.accentSoft : .clear, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel(title)
        .accessibilityAddTraits(active ? .isSelected : [])
        .help(title)
    }

    private func transport(_ title: String, icon: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(enabled ? palette.accent : .secondary)
                .frame(width: 28, height: 28)
                .background(palette.accentSoft.opacity(enabled ? 1 : 0.35), in: Circle())
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel(title)
        .help(title)
        .disabled(!enabled)
    }

    private var timeline: some View {
        HStack(spacing: 6) {
            Text(library.isRadio ? "AO VIVO" : formatDuration(scrubbing ? stagedPosition : library.elapsed))
                .frame(minWidth: 32, alignment: .trailing)
            PlayerWaveform(
                mode: waveformMode,
                position: scrubbing ? stagedPosition : library.elapsed,
                duration: library.duration,
                playing: library.isPlaying && !library.isBuffering && !scrubbing,
                seekable: seekable,
                livePosition: library.livePlaybackPosition,
                audioSpectrum: library.liveAudioSpectrum,
                seek: library.seek
            )
            .id(library.current?.id)
            .frame(minWidth: 60, maxWidth: .infinity)
            .frame(height: 28)
            Text(library.isRadio ? "" : formatDuration(library.duration))
                .frame(minWidth: library.isRadio ? 0 : 32, alignment: .leading)
        }
        .font(.caption2.monospacedDigit())
        .foregroundStyle(.secondary)
    }
}

/// Popover compartilhado de Timer de Sono & Velocidade de Reprodução.
struct TimerAndSpeedPopover: View {
    @Bindable var library: LibraryStore
    private let speeds: [Float] = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Label("Timer de sono", systemImage: "moon.zzz")
                        .font(.callout.weight(.semibold))
                    Spacer()
                    if let remaining = library.sleepTimer.formattedRemaining {
                        Text(remaining)
                            .font(.caption.monospacedDigit().weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                }
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
                    ForEach(SleepTimerOption.presets, id: \.self) { option in
                        let selected = library.sleepTimer.option == option
                        Button {
                            library.setSleepTimer(option)
                        } label: {
                            Text(option.label)
                                .font(.caption.weight(selected ? .semibold : .regular))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 5)
                        }
                        .buttonStyle(.bordered)
                        .tint(selected ? .accentColor : .secondary)
                    }
                }
            }

            Divider()

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Label("Velocidade", systemImage: "gauge.with.needle")
                        .font(.callout.weight(.semibold))
                    Spacer()
                    Text(String(format: "%.2gx", library.playbackRate))
                        .font(.caption.monospacedDigit().weight(.semibold))
                        .foregroundStyle(.secondary)
                }
                HStack(spacing: 4) {
                    ForEach(speeds, id: \.self) { rate in
                        let selected = abs(library.playbackRate - rate) < 0.01
                        Button {
                            library.playbackRate = rate
                        } label: {
                            Text(rate == 1.0 ? "1×" : String(format: "%.2g×", rate))
                                .font(.caption2.monospacedDigit().weight(selected ? .bold : .regular))
                                .padding(.horizontal, 6)
                                .padding(.vertical, 4)
                        }
                        .buttonStyle(.bordered)
                        .tint(selected ? .accentColor : .secondary)
                    }
                }
            }
        }
        .padding(14)
        .frame(width: 280)
        .foregroundStyle(.primary)
    }
}
