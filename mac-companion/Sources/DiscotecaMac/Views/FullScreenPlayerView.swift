import AppKit
import DiscotecaCore
import SwiftUI

/// Tela cheia imersiva "Tocando agora" (`⇧⌘F` ou clique na capa) sobre `AmbientCoverBackdrop`.
/// Força `.environment(\.colorScheme, .dark)` para que Liquid Glass e controles fiquem translúcidos escuros
/// mesmo quando o macOS está em Light Mode, e trava toda a geometria dentro dos limites exatos da janela.
struct FullScreenPlayerView: View {
    enum RightTab: String, CaseIterable, Identifiable {
        case lyrics
        case queue
        case credits

        var id: Self { self }

        var title: String {
            switch self {
            case .lyrics: "Letra"
            case .queue: "Fila"
            case .credits: "Créditos"
            }
        }

        var icon: String {
            switch self {
            case .lyrics: "quote.bubble"
            case .queue: "list.bullet"
            case .credits: "info.circle"
            }
        }
    }

    @Bindable var library: LibraryStore
    let browser: LibraryBrowser
    let navigator: Navigator
    let coverNamespace: Namespace.ID
    let close: () -> Void

    @AppStorage("discoteca.vinylMode") private var vinylMode = false
    @AppStorage("discoteca.visualizer") private var visualizer = VisualizerStyle.aura
    @State private var selectedTab: RightTab? = .lyrics
    @State private var scrubbing = false
    @State private var stagedPosition = 0.0
    @State private var albumLabels: [String] = []
    @State private var showTimerPopover = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var seekable: Bool { library.duration > 0 && !library.isBuffering && !library.isRadio }

    var body: some View {
        GeometryReader { geo in
            let safeWidth = max(640, geo.size.width)
            let safeHeight = max(460, geo.size.height)
            let showSidePanel = selectedTab != nil && safeWidth >= 780
            let horizontalInset: CGFloat = 32
            let columnGap: CGFloat = showSidePanel ? 32 : 0
            let usableWidth = max(560, safeWidth - horizontalInset * 2 - columnGap)
            let sideWidth: CGFloat = showSidePanel ? min(480, max(300, usableWidth * 0.48)) : 0
            let stageWidth: CGFloat = showSidePanel ? max(300, usableWidth - sideWidth) : min(520, usableWidth)

            ZStack {
                AmbientCoverBackdrop(palette: library.coverPalette, isPlaying: library.isPlaying)

                VStack(spacing: 0) {
                    topBar
                        .padding(.horizontal, 24)
                        .padding(.top, 12)
                        .padding(.bottom, 10)
                        .frame(width: safeWidth)

                    HStack(alignment: .center, spacing: columnGap) {
                        stageColumn(
                            stageWidth: stageWidth,
                            availableHeight: max(360, safeHeight - 96),
                            compact: showSidePanel
                        )
                        .frame(width: stageWidth, height: max(360, safeHeight - 86))

                        if showSidePanel, let tab = selectedTab {
                            sidePanel(tab)
                                .frame(width: sideWidth, height: max(360, safeHeight - 86))
                                .transition(.opacity)
                        }
                    }
                    .padding(.horizontal, horizontalInset)
                    .padding(.bottom, 22)
                    .frame(width: safeWidth, height: max(380, safeHeight - 68))
                    .animation(reduceMotion ? nil : .spring(response: 0.34, dampingFraction: 0.85), value: selectedTab)
                }
                .frame(width: safeWidth, height: safeHeight)
            }
            .frame(width: safeWidth, height: safeHeight)
            .clipped()
        }
        .ignoresSafeArea()
        .environment(\.colorScheme, .dark)
        .tint(.white)
        .onExitCommand(perform: close)
        .onChange(of: library.current?.id, initial: true) { _, _ in
            scrubbing = false
            loadAlbumLabels()
        }
        .onChange(of: library.isPodcast) { _, isPodcast in
            if isPodcast && selectedTab == .lyrics { selectedTab = .credits }
        }
        .onChange(of: visualizer != .fixed && !reduceMotion, initial: true) { _, active in
            library.setReactiveWaveform(active)
        }
        .onDisappear { library.setReactiveWaveform(false) }
    }

    // MARK: Barra Superior (totalmente contida dentro da janela)

    private var topBar: some View {
        HStack(spacing: 10) {
            // Espaço reservado à esquerda para os traffic lights no topo da janela macOS
            Spacer().frame(width: 72)

            Button(action: close) {
                Image(systemName: "chevron.down")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 32, height: 32)
                    .background(Color.white.opacity(0.14), in: Circle())
                    .overlay(Circle().strokeBorder(.white.opacity(0.18), lineWidth: 0.75))
            }
            .buttonStyle(DiscotecaPressStyle())
            .help("Fechar Tocando agora (Esc)")
            .accessibilityLabel("Fechar Tocando agora")

            // Toggles discretos: Vinil 33⅓ RPM + Visualizador Aura/Espectro
            Button {
                withAnimation(reduceMotion ? nil : .spring(response: 0.36, dampingFraction: 0.8)) {
                    vinylMode.toggle()
                }
            } label: {
                Label("Vinil", systemImage: "opticaldisc")
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .foregroundStyle(vinylMode ? Color.white : Color.white.opacity(0.75))
                    .background(vinylMode ? Color.white.opacity(0.24) : Color.white.opacity(0.10), in: Capsule())
            }
            .buttonStyle(.plain)
            .help("Alternar Modo Vinil 33⅓ RPM")

            Menu {
                ForEach(VisualizerStyle.allCases) { style in
                    Button {
                        visualizer = style
                    } label: {
                        if visualizer == style {
                            Label(style.label, systemImage: "checkmark")
                        } else {
                            Text(style.label)
                        }
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "sparkles")
                    Text(visualizer.label)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 9, weight: .bold))
                        .opacity(0.75)
                }
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .foregroundStyle(.white.opacity(0.92))
                .background(Color.white.opacity(0.12), in: Capsule())
                .overlay(Capsule().strokeBorder(.white.opacity(0.16), lineWidth: 0.75))
            }
            .buttonStyle(.plain)
            .menuIndicator(.hidden)
            .fixedSize()
            .help("Modo do visualizador")

            Spacer(minLength: 12)

            // Pílula de abas direita (Letra / Fila / Créditos)
            HStack(spacing: 3) {
                ForEach(RightTab.allCases) { tab in
                    if !((library.isPodcast || library.isRadio) && tab == .lyrics) {
                        let active = selectedTab == tab
                        Button {
                            withAnimation(reduceMotion ? nil : .spring(response: 0.32, dampingFraction: 0.86)) {
                                selectedTab = active ? nil : tab
                            }
                        } label: {
                            Label(tab.title, systemImage: tab.icon)
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 11)
                                .padding(.vertical, 6)
                                .foregroundStyle(active ? Color.white : Color.white.opacity(0.76))
                                .background(active ? Color.white.opacity(0.22) : Color.clear, in: Capsule())
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(active ? .isSelected : [])
                    }
                }
            }
            .padding(4)
            .background(Color.black.opacity(0.28), in: Capsule())
            .overlay(Capsule().strokeBorder(.white.opacity(0.16), lineWidth: 0.75))
            .fixedSize()
        }
    }

    // MARK: Coluna Principal (Capa 3D / Vinil + Metadados + Scrubber único + Controles)

    private func stageColumn(stageWidth: CGFloat, availableHeight: CGFloat, compact: Bool) -> some View {
        let maxCoverByHeight = max(210, min(330, availableHeight - 280))
        let maxCoverByWidth = vinylMode ? max(200, (stageWidth - 24) / 1.38) : max(210, stageWidth - 36)
        let coverSize = min(compact ? 300 : 340, min(maxCoverByHeight, maxCoverByWidth))
        let controlsWidth = min(stageWidth - 16, max(coverSize, 320))

        return VStack(spacing: 16) {
            Spacer(minLength: 0)

            ZStack {
                if visualizer == .aura {
                    AudioAuraView(
                        palette: library.coverPalette,
                        isPlaying: library.isPlaying,
                        enabled: true,
                        spectrumSnapshot: library.liveAudioSpectrumSnapshot
                    )
                    .frame(width: coverSize * 1.45, height: coverSize * 1.45)
                }

                Cover3DView(
                    artwork: library.artwork,
                    palette: library.coverPalette,
                    isPlaying: library.isPlaying,
                    isPodcast: library.isPodcast,
                    size: coverSize,
                    vinylMode: vinylMode,
                    coverNamespace: coverNamespace,
                    isMatchedSource: navigator.isFullScreenPlayer
                )
            }
            .frame(height: coverSize + 12)

            // Título, Artista, Coração e Signal Path perfeitamente alinhados
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .center, spacing: 10) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(library.current?.title ?? "Sem reprodução")
                            .font(.title3.bold())
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        if let song = library.current {
                            let subtitle = [song.displayArtist ?? song.artist, song.album]
                                .compactMap { $0 }
                                .filter { !$0.isEmpty }
                                .joined(separator: " · ")
                            Text(subtitle)
                                .font(.callout)
                                .foregroundStyle(.white.opacity(0.72))
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 8)
                    if let song = library.current, !library.isPodcast, !library.isRadio {
                        FavoriteHeartButton(
                            isStarred: library.isStarred(song),
                            size: 18,
                            hitSize: 34,
                            mutedColor: .white.opacity(0.78)
                        ) {
                            library.toggleStar(song)
                        }
                    }
                }

                if let signalPath = library.currentSignalPath {
                    SignalPathBadgeButton(signalPath: signalPath, lightForeground: true)
                }
            }
            .frame(width: controlsWidth, alignment: .leading)

            // Scrubber único elegante (sem duplicar waveform + slider grosso)
            VStack(spacing: 6) {
                if visualizer == .spectrum && library.isPlaying && !reduceMotion {
                    FluidSpectrumView(
                        palette: library.coverPalette,
                        isPlaying: library.isPlaying,
                        spectrumSnapshot: library.liveAudioSpectrumSnapshot
                    )
                    .frame(height: 22)
                }

                Slider(
                    value: Binding(
                        get: { scrubbing ? stagedPosition : min(library.elapsed, max(1, library.duration)) },
                        set: { if scrubbing { stagedPosition = $0 } else { library.seek($0) } }
                    ),
                    in: 0...max(1, library.duration),
                    onEditingChanged: {
                        if $0 { stagedPosition = library.elapsed } else { library.seek(stagedPosition) }
                        scrubbing = $0
                    }
                )
                .controlSize(.small)
                .tint(.white)
                .disabled(!seekable)

                HStack {
                    Text(library.isRadio ? "AO VIVO" : formatDuration(scrubbing ? stagedPosition : library.elapsed))
                    Spacer()
                    Text(library.isRadio ? "" : "-\(formatDuration(max(0, library.duration - (scrubbing ? stagedPosition : library.elapsed))))")
                }
                .font(.caption2.monospacedDigit())
                .foregroundStyle(.white.opacity(0.68))
            }
            .frame(width: controlsWidth)

            // Controles de transporte em cápsula escura translúcida
            transportBar
                .frame(width: controlsWidth)

            // Volume + AirPlay + Timer/Velocidade
            HStack(spacing: 12) {
                Image(systemName: "speaker.fill")
                    .font(.caption2)
                    .foregroundStyle(.white.opacity(0.62))
                Slider(value: $library.volume, in: 0...1) { Text("Volume") }
                    .labelsHidden()
                    .controlSize(.small)
                    .tint(.white)
                Image(systemName: "speaker.wave.3.fill")
                    .font(.caption2)
                    .foregroundStyle(.white.opacity(0.62))

                RoutePickerView(activeTintColor: .white, foregroundColor: NSColor.white.withAlphaComponent(0.75))
                    .frame(width: 22, height: 22)
                    .help("AirPlay e saída de áudio")

                Button {
                    showTimerPopover.toggle()
                } label: {
                    Image(systemName: library.sleepTimer.isActive ? "moon.zzz.fill" : "gauge.with.needle")
                        .font(.system(size: 13))
                        .foregroundStyle(library.sleepTimer.isActive ? library.coverPalette.accent.color : .white.opacity(0.78))
                }
                .buttonStyle(.plain)
                .help("Timer de sono e velocidade")
                .popover(isPresented: $showTimerPopover, arrowEdge: .top) {
                    TimerAndSpeedPopover(library: library)
                        .preferredColorScheme(.dark)
                }
            }
            .frame(width: controlsWidth)

            Spacer(minLength: 0)
        }
    }

    private var transportBar: some View {
        HStack(spacing: 18) {
            if !library.isPodcast && !library.isRadio {
                modeButton(
                    title: library.shuffle ? "Desativar aleatório" : "Ativar aleatório",
                    icon: "shuffle",
                    active: library.shuffle
                ) { library.toggleShuffle() }
            }

            if library.isPodcast {
                transportCircle("Retroceder 15s", icon: "gobackward.15", enabled: seekable) { library.seekRelative(-15) }
            } else {
                transportCircle("Faixa anterior", icon: "backward.end.fill", enabled: library.hasPrevious) { library.previous() }
            }

            Button {
                library.togglePlayback()
            } label: {
                Group {
                    if library.isBuffering || library.isPreparing {
                        ProgressView().controlSize(.small).tint(.black)
                    } else {
                        Image(systemName: library.isPlaying ? "pause.fill" : "play.fill")
                            .font(.system(size: 20, weight: .bold))
                    }
                }
                .foregroundStyle(Color.black.opacity(0.88))
                .frame(width: 52, height: 52)
                .background(Color.white, in: Circle())
                .shadow(color: .black.opacity(0.32), radius: 12, y: 5)
            }
            .buttonStyle(DiscotecaPressStyle())
            .disabled(library.current == nil)
            .accessibilityLabel(library.isPlaying ? "Pausar" : "Reproduzir")

            if library.isPodcast {
                transportCircle("Avançar 15s", icon: "goforward.15", enabled: seekable) { library.seekRelative(15) }
            } else {
                transportCircle("Próxima faixa", icon: "forward.end.fill", enabled: library.hasNext) { library.next(manual: true) }
            }

            if !library.isPodcast && !library.isRadio {
                modeButton(
                    title: library.repeatMode.label,
                    icon: library.repeatMode == .one ? "repeat.1" : "repeat",
                    active: library.repeatMode != .off
                ) { library.cycleRepeatMode() }
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 9)
        .background(Color.black.opacity(0.28), in: Capsule())
        .overlay(Capsule().strokeBorder(.white.opacity(0.16), lineWidth: 0.75))
    }

    private func transportCircle(_ title: String, icon: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(enabled ? Color.white : Color.white.opacity(0.35))
                .frame(width: 36, height: 36)
                .contentShape(Circle())
        }
        .buttonStyle(DiscotecaPressStyle())
        .disabled(!enabled)
        .accessibilityLabel(title)
        .help(title)
    }

    private func modeButton(title: String, icon: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(active ? library.coverPalette.accent.color : Color.white.opacity(0.72))
                .frame(width: 32, height: 32)
                .background(active ? Color.white.opacity(0.18) : .clear, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel(title)
        .accessibilityAddTraits(active ? .isSelected : [])
        .help(title)
    }

    // MARK: Painel Direito (Letras flutuando direto sobre o fundo mesh, sem caixa cinza opaca!)

    @ViewBuilder
    private func sidePanel(_ tab: RightTab) -> some View {
        let shape = RoundedRectangle(cornerRadius: 20, style: .continuous)
        switch tab {
        case .lyrics:
            // Estilo Apple Music: letras direto sobre o fundo mesh colorido, sem caixa cinza pesada!
            LyricsView(library: library, style: .fullScreen) { selectedTab = nil }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .queue:
            QueueView(library: library, embedded: true)
                .padding(.vertical, 6)
                .background(Color.black.opacity(0.26), in: shape)
                .overlay(shape.strokeBorder(.white.opacity(0.12), lineWidth: 0.75))
                .clipShape(shape)
        case .credits:
            creditsPanel
                .background(Color.black.opacity(0.26), in: shape)
                .overlay(shape.strokeBorder(.white.opacity(0.12), lineWidth: 0.75))
                .clipShape(shape)
        }
    }

    private var creditsPanel: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("Ficha Técnica & Qualidade")
                    .font(.headline)
                    .foregroundStyle(.white)

                if let signalPath = library.currentSignalPath {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("CAMINHO DO SINAL")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.white.opacity(0.6))
                        ForEach(signalPath.nodes) { node in
                            HStack(alignment: .top, spacing: 10) {
                                Circle()
                                    .fill(nodeColor(node.tier))
                                    .frame(width: 8, height: 8)
                                    .padding(.top, 5)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(node.stage.label)
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(.white.opacity(0.6))
                                    Text(node.title)
                                        .font(.callout.weight(.semibold))
                                        .foregroundStyle(.white)
                                    Text(node.detail)
                                        .font(.caption)
                                        .foregroundStyle(.white.opacity(0.72))
                                }
                            }
                        }
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }

                if let song = library.current {
                    let items = creditRows(for: song)
                    VStack(alignment: .leading, spacing: 10) {
                        Text("METADADOS")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.white.opacity(0.6))
                        ForEach(items, id: \.0) { label, value in
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Text(label)
                                    .font(.caption)
                                    .foregroundStyle(.white.opacity(0.62))
                                    .frame(width: 96, alignment: .trailing)
                                Text(value)
                                    .font(.callout)
                                    .foregroundStyle(.white)
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                    .padding(14)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))

                    if let contributors = song.contributors, !contributors.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("CRÉDITOS")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(.white.opacity(0.6))
                            ForEach(Array(contributors.enumerated()), id: \.offset) { _, contributor in
                                HStack(alignment: .firstTextBaseline, spacing: 12) {
                                    Text((contributor.subRole ?? contributor.role).capitalized)
                                        .font(.caption)
                                        .foregroundStyle(.white.opacity(0.62))
                                        .frame(width: 96, alignment: .trailing)
                                    Text(contributor.artist.name)
                                        .font(.callout)
                                        .foregroundStyle(.white)
                                }
                            }
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                }
            }
            .padding(20)
        }
    }

    private func nodeColor(_ tier: SignalQualityTier) -> Color {
        switch tier {
        case .bitPerfect: Color(red: 0.30, green: 0.85, blue: 0.56)
        case .enhanced: library.coverPalette.accent.color
        case .adaptive: .orange
        }
    }

    private func creditRows(for song: Song) -> [(String, String)] {
        let genreText: String? = {
            if let tags = song.genres, !tags.isEmpty {
                return tags.map(\.name).joined(separator: ", ")
            }
            return song.genre
        }()
        let resolution: String? = switch (song.bitDepth, song.samplingRate) {
        case let (depth?, rate?) where depth > 0 && rate > 0:
            "\(depth) bits · \((Double(rate) / 1000).formatted()) kHz"
        case let (_, rate?) where rate > 0:
            "\((Double(rate) / 1000).formatted()) kHz"
        default: nil
        }
        let values: [(String, String?)] = [
            ("Artista", song.displayArtist ?? song.artist),
            ("Compositor", song.displayComposer),
            ("Álbum", song.album),
            ("Ano", song.year.map(String.init)),
            ("Gênero", genreText),
            ("Humor", song.moods?.isEmpty == false ? song.moods?.joined(separator: ", ") : nil),
            ("BPM", song.bpm.flatMap { $0 > 0 ? "\($0) BPM" : nil }),
            ("Formato", song.suffix?.uppercased()),
            ("Resolução", resolution),
            ("Taxa de bits", song.bitRate.map { "\($0) kbps" }),
            ("Gravadora", albumLabels.isEmpty ? nil : albumLabels.joined(separator: ", ")),
            ("ISRC", song.isrc?.joined(separator: ", ")),
            ("Reproduções", song.playCount.map(String.init)),
        ]
        return values.compactMap { label, value in
            guard let value, !value.isEmpty else { return nil }
            return (label, value)
        }
    }

    private func loadAlbumLabels() {
        albumLabels = []
        guard let albumId = library.current?.albumId else { return }
        Task {
            let labels = (try? await browser.albumDetail(albumId))?.album.recordLabels ?? []
            guard library.current?.albumId == albumId else { return }
            albumLabels = labels
        }
    }
}
