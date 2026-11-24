import SwiftUI

struct PlayerBar: View {
    @Bindable var library: LibraryStore
    let navigator: Navigator
    @AppStorage("discoteca.waveform") private var waveformMode = WaveformMode.fixed
    @State private var scrubbing = false
    @State private var stagedPosition = 0.0
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private var playingLabel: String { library.isPlaying ? "Pausar" : "Reproduzir" }
    private var seekable: Bool { library.duration > 0 && !library.isBuffering }
    private var showLyrics: Bool { navigator.panel == .lyrics }
    private var showQueue: Bool { navigator.panel == .queue }

    var body: some View {
        VStack(spacing: 8) {
            if let message = library.playerMessage {
                Label(message, systemImage: "exclamationmark.circle.fill")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 15) {
                    nowPlaying.frame(minWidth: 170, idealWidth: 210, maxWidth: 230, alignment: .leading)
                    controls
                    timeline.layoutPriority(1)
                    lyricsButton
                    queueButton
                    volume
                }
                VStack(spacing: 8) {
                    HStack(spacing: 12) {
                        nowPlaying.frame(maxWidth: .infinity, alignment: .leading)
                        controls
                        lyricsButton
                        queueButton
                    }
                    HStack(spacing: 12) {
                        timeline
                        volume
                    }
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 10)
        .background(.bar)
        .onChange(of: library.current?.id) { _, _ in scrubbing = false }
        .onChange(of: waveformMode == .animated && !reduceMotion, initial: true) { _, enabled in
            library.setReactiveWaveform(enabled)
        }
        .onDisappear { library.setReactiveWaveform(false) }
        .overlay(alignment: .top) { Divider() }
    }

    private var lyricsButton: some View {
        panelButton(showLyrics ? "Ocultar letras" : "Mostrar letras", icon: showLyrics ? "quote.bubble.fill" : "quote.bubble",
                    active: showLyrics, enabled: library.current != nil && !library.isPodcast) {
            navigator.panel = showLyrics ? nil : .lyrics
        }
    }

    private var queueButton: some View {
        panelButton(showQueue ? "Ocultar fila" : "Mostrar fila", icon: "list.bullet", active: showQueue, enabled: true) {
            navigator.panel = showQueue ? nil : .queue
        }
        .keyboardShortcut("u", modifiers: [.command, .option])
    }

    private func panelButton(_ label: String, icon: String, active: Bool, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .foregroundStyle(enabled ? palette.accent : .secondary)
                .frame(width: 29, height: 29)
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
        HStack(spacing: 5) {
            Image(systemName: "speaker.wave.1").accessibilityHidden(true)
            Slider(value: $library.volume, in: 0...1) { Text("Volume") }
                .labelsHidden().frame(width: 65)
        }
        .foregroundStyle(.secondary)
        .help("Volume")
    }

    private var nowPlaying: some View {
        HStack(spacing: 10) {
            Group {
                if let artwork = library.artwork {
                    Image(nsImage: artwork).resizable().scaledToFill()
                } else {
                    Image(systemName: library.isPodcast ? "mic.fill" : "opticaldisc")
                        .font(.title3)
                        .foregroundStyle(palette.accent)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(palette.accentSoft)
                }
            }
            .frame(width: 43, height: 43)
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                let song = library.current
                Button { if let song { navigator.show(album: song) } } label: {
                    Text(song?.title ?? "Sem reprodução").font(.callout.weight(.semibold)).lineLimit(1)
                }
                .buttonStyle(.plain)
                .disabled(song?.albumId == nil)
                .help(song?.album.map { "Ir para o álbum “\($0)”" } ?? (song?.title ?? "Sem reprodução"))
                if library.isBuffering || library.isPreparing {
                    Text("Carregando áudio…").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                } else if let song {
                    HStack(spacing: 0) {
                        Button { navigator.show(artist: song) } label: {
                            Text(song.artist ?? "").lineLimit(1)
                        }
                        .buttonStyle(.plain)
                        .disabled(song.artistId == nil)
                        .help(song.artist.map { "Ir para o artista “\($0)”" } ?? "")
                        if let album = song.album, !album.isEmpty, !library.isPodcast {
                            Text(" · \(album)").lineLimit(1)
                        }
                    }
                    .font(.caption).foregroundStyle(.secondary)
                } else {
                    Text("Escolha uma música ou episódio").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
        }
    }

    private var controls: some View {
        HStack(spacing: 11) {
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
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(canPlay ? Color.white : Color.secondary)
                .frame(width: 41, height: 41)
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
                transport("Próxima faixa", icon: "forward.end.fill", enabled: library.hasNext) { library.next() }
            }
        }
    }

    private func transport(_ title: String, icon: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(enabled ? palette.accent : .secondary)
                .frame(width: 32, height: 32)
                .background(palette.accentSoft.opacity(enabled ? 1 : 0.38), in: Circle())
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel(title)
        .help(title)
        .disabled(!enabled)
    }

    private var timeline: some View {
        HStack(spacing: 5) {
            Text(formatDuration(scrubbing ? stagedPosition : library.elapsed)).frame(minWidth: 30)
            VStack(spacing: 0) {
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
                .frame(height: 26)
                Slider(
                    value: Binding(
                        get: { scrubbing ? stagedPosition : min(library.elapsed, max(1, library.duration)) },
                        set: {
                            if scrubbing { stagedPosition = $0 } else { library.seek($0) }
                        }
                    ),
                    in: 0...max(1, library.duration),
                    onEditingChanged: {
                        if $0 { stagedPosition = library.elapsed } else { library.seek(stagedPosition) }
                        scrubbing = $0
                    }
                )
                .controlSize(.mini)
                .disabled(!seekable)
                .accessibilityLabel("Posição da reprodução")
            }
            .frame(minWidth: 100)
            Text(formatDuration(library.duration)).frame(minWidth: 30)
        }
        .font(.caption2.monospacedDigit())
        .foregroundStyle(.secondary)
    }
}
