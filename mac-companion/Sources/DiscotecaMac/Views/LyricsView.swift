import DiscotecaCore
import SwiftUI

struct LyricsView: View {
    enum Style {
        case sidebar
        case fullScreen
    }

    let library: LibraryStore
    var style: Style = .sidebar
    let close: () -> Void

    @State private var following = true
    @State private var manualScroll = false
    @State private var resumeFollowTask: Task<Void, Never>?
    @State private var showTranslationPopover = false
    @State private var showShareCard = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme

    private var isFullScreen: Bool { style == .fullScreen }

    private var activeIndex: Int? {
        guard let lyrics = library.lyrics, lyrics.synced else { return nil }
        return lyrics.activeLineIndex(at: library.elapsed, offsetAdjustmentMs: library.lyricOffsetMs)
    }

    private var sourceLabel: String? {
        switch library.lyricsSource {
        case .embedded, .subsonic: "Biblioteca"
        case .lrclib: "LRCLIB"
        case .cache: "Cache"
        case nil: nil
        }
    }

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        VStack(alignment: .leading, spacing: isFullScreen ? 8 : 14) {
            header(palette: palette)

            if let error = library.translationError {
                HStack(spacing: 6) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.caption)
                    Text(error)
                        .font(.caption)
                        .lineLimit(2)
                    Spacer()
                    Button { library.clearLyricsTranslation() } label: {
                        Image(systemName: "xmark")
                            .font(.caption2)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(
                    isFullScreen ? Color.white.opacity(0.12) : palette.accentSoft,
                    in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                )
                .foregroundStyle(isFullScreen ? Color.white.opacity(0.9) : .primary)
                .padding(.horizontal, isFullScreen ? 12 : 14)
            }

            if let lyrics = library.lyrics {
                ScrollViewReader { proxy in
                    lyricsScroll(lyrics: lyrics, palette: palette, proxy: proxy)
                        .onChange(of: activeIndex, initial: true) { _, _ in scroll(proxy) }
                        .onChange(of: following) { _, isFollowing in
                            if isFollowing {
                                manualScroll = false
                                scroll(proxy)
                            }
                        }
                        .onChange(of: library.current?.id) { _, _ in
                            manualScroll = false
                            following = true
                        }
                }
            } else if library.lyricsLoading {
                VStack(spacing: 10) {
                    ProgressView()
                        .tint(isFullScreen ? .white : palette.accent)
                    Text("Buscando letra…")
                        .font(.callout)
                        .foregroundStyle(isFullScreen ? Color.white.opacity(0.75) : .secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                VStack(spacing: 12) {
                    ContentUnavailableView(
                        "Letra indisponível",
                        systemImage: "quote.bubble",
                        description: Text("Nenhuma letra foi encontrada na biblioteca nem no LRCLIB.")
                    )
                    .foregroundStyle(isFullScreen ? Color.white.opacity(0.88) : .primary)
                    Button {
                        library.reloadLyrics()
                    } label: {
                        Label("Tentar novamente", systemImage: "arrow.clockwise")
                    }
                    .buttonStyle(ActionPillStyle(prominent: false))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(isFullScreen ? Color.clear : palette.surface)
        .onDisappear { resumeFollowTask?.cancel() }
        .sheet(isPresented: $showShareCard) {
            if let song = library.current, let lyrics = library.lyrics {
                LyricShareCardSheet(
                    song: song,
                    artwork: library.artwork,
                    palette: library.coverPalette,
                    lines: lyrics.line.map(\.value),
                    translatedLines: library.translatedLyrics?.lines
                ) {
                    showShareCard = false
                }
            }
        }
    }

    @ViewBuilder
    private func header(palette: DiscotecaPalette) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                if !isFullScreen, let song = library.current {
                    ArtworkView(library: library, coverArt: song.coverArt, pixels: 128, corner: 6)
                        .frame(width: 40, height: 40)
                }
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text("Letra")
                            .font(.headline)
                            .foregroundStyle(isFullScreen ? Color.white : Color.primary)
                            .accessibilityAddTraits(.isHeader)
                        if let sourceLabel {
                            Text(sourceLabel)
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(
                                    isFullScreen ? Color.white.opacity(0.14) : palette.accentSoft,
                                    in: Capsule()
                                )
                                .foregroundStyle(isFullScreen ? Color.white.opacity(0.9) : palette.accent)
                        }
                        if let translated = library.translatedLyrics {
                            Text(TranslationLanguage.displayName(for: translated.targetLang))
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(
                                    isFullScreen ? library.coverPalette.accent.color.opacity(0.32) : palette.accentSoft,
                                    in: Capsule()
                                )
                                .foregroundStyle(isFullScreen ? Color.white : palette.accent)
                        }
                    }
                    if !isFullScreen, let song = library.current {
                        Text(song.title).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 4)

                // Botão Tradução linha-a-linha (A文)
                if library.lyrics != nil {
                    Button {
                        showTranslationPopover.toggle()
                    } label: {
                        if library.translationLoading {
                            ProgressView().controlSize(.mini)
                                .frame(width: 26, height: 26)
                        } else {
                            Image(systemName: "translate")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(
                                    library.translatedLyrics != nil
                                        ? (isFullScreen ? library.coverPalette.accent.color : palette.accent)
                                        : (isFullScreen ? Color.white.opacity(0.82) : .secondary)
                                )
                                .frame(width: 26, height: 26)
                                .background(
                                    library.translatedLyrics != nil
                                        ? (isFullScreen ? Color.white.opacity(0.14) : palette.accentSoft)
                                        : .clear,
                                    in: Circle()
                                )
                        }
                    }
                    .buttonStyle(.borderless)
                    .help("Traduzir letra linha a linha")
                    .popover(isPresented: $showTranslationPopover, arrowEdge: .bottom) {
                        translationPopover
                            .preferredColorScheme(isFullScreen ? .dark : nil)
                    }

                    // Botão Compartilhar Trecho (Share Card PNG)
                    Button {
                        showShareCard = true
                    } label: {
                        Image(systemName: "square.and.arrow.up")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(isFullScreen ? Color.white.opacity(0.82) : .secondary)
                            .frame(width: 26, height: 26)
                    }
                    .buttonStyle(.borderless)
                    .help("Compartilhar trecho como card PNG")
                }

                Button {
                    library.reloadLyrics()
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(isFullScreen ? Color.white.opacity(0.8) : .secondary)
                        .frame(width: 26, height: 26)
                }
                .buttonStyle(.borderless)
                .disabled(library.current == nil || library.lyricsLoading)
                .help("Recarregar letra")
                .accessibilityLabel("Recarregar letra")

                if !isFullScreen {
                    Button("Fechar letras", systemImage: "xmark", action: close)
                        .labelStyle(.iconOnly)
                        .buttonStyle(.borderless)
                        .foregroundStyle(.secondary)
                        .help("Fechar letras")
                }
            }

            if library.lyrics?.synced == true {
                HStack(spacing: 10) {
                    if manualScroll || !following {
                        Button {
                            manualScroll = false
                            following = true
                        } label: {
                            Label("Acompanhar", systemImage: "arrow.down.to.line.compact")
                                .font(.caption.weight(.semibold))
                        }
                        .buttonStyle(.plain)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(
                            isFullScreen ? Color.white.opacity(0.18) : palette.accentSoft,
                            in: Capsule()
                        )
                        .foregroundStyle(isFullScreen ? Color.white : palette.accent)
                    } else {
                        Toggle("Acompanhar", isOn: $following)
                            .toggleStyle(.switch)
                            .controlSize(.mini)
                            .foregroundStyle(isFullScreen ? Color.white.opacity(0.78) : .secondary)
                    }

                    Spacer(minLength: 4)

                    offsetControls(palette: palette)
                }
            }
        }
        .padding(.horizontal, isFullScreen ? 14 : 16)
        .padding(.vertical, isFullScreen ? 10 : 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isFullScreen ? Color.clear : palette.glass)
    }

    private var translationPopover: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Traduções", systemImage: "translate")
                    .font(.callout.weight(.semibold))
                Spacer()
                if library.translatedLyrics != nil {
                    Button("Desativar") {
                        library.clearLyricsTranslation()
                        showTranslationPopover = false
                    }
                    .buttonStyle(.plain)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                }
            }

            let embedded = Set(library.availableEmbeddedLyricLanguages.map(TranslationLanguage.normalizeCode))
            ForEach(TranslationLanguage.presets) { lang in
                let isCurrent = library.translatedLyrics.map { TranslationLanguage.normalizeCode($0.targetLang) == lang.code } ?? false
                Button {
                    library.translateCurrentLyrics(to: lang.code)
                    showTranslationPopover = false
                } label: {
                    HStack {
                        Text(lang.name)
                            .font(.callout)
                        Spacer()
                        if embedded.contains(lang.code) {
                            Text("Biblioteca")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        if isCurrent {
                            Image(systemName: "checkmark")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(.tint)
                        }
                    }
                    .padding(.vertical, 3)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }

            if library.ollamaEndpoint.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && embedded.isEmpty {
                Divider()
                Text("Dica: configure seu Ollama local em Ajustes › Reprodução para traduzir qualquer música sob demanda.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(14)
        .frame(width: 240)
        .foregroundStyle(.primary)
    }

    private func offsetControls(palette: DiscotecaPalette) -> some View {
        let seconds = Double(library.lyricOffsetMs) / 1000.0
        let formatted = library.lyricOffsetMs == 0 ? "0.0s" : String(format: "%+.1fs", seconds)
        let fg: Color = isFullScreen ? Color.white.opacity(0.84) : .secondary
        return HStack(spacing: 4) {
            Button { library.adjustLyricOffset(byMs: -500) } label: {
                Text("-0.5s")
                    .font(.caption2.monospacedDigit().weight(.semibold))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(isFullScreen ? Color.white.opacity(0.12) : palette.surface, in: Capsule())
            }
            .buttonStyle(.plain)
            .foregroundStyle(fg)
            .help("Atrasar letra em 0,5 segundo")

            Button { library.resetLyricOffset() } label: {
                Text(formatted)
                    .font(.caption2.monospacedDigit().weight(.medium))
                    .frame(minWidth: 34)
                    .foregroundStyle(library.lyricOffsetMs == 0 ? fg.opacity(0.72) : (isFullScreen ? Color.white : palette.accent))
            }
            .buttonStyle(.plain)
            .disabled(library.lyricOffsetMs == 0)
            .help("Ajuste fino de sincronia (clique para zerar)")

            Button { library.adjustLyricOffset(byMs: 500) } label: {
                Text("+0.5s")
                    .font(.caption2.monospacedDigit().weight(.semibold))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(isFullScreen ? Color.white.opacity(0.12) : palette.surface, in: Capsule())
            }
            .buttonStyle(.plain)
            .foregroundStyle(fg)
            .help("Adiantar letra em 0,5 segundo")
        }
    }

    @ViewBuilder
    private func lyricsScroll(lyrics: Lyrics, palette: DiscotecaPalette, proxy: ScrollViewProxy) -> some View {
        let baseScroll = ScrollView {
            LazyVStack(alignment: .leading, spacing: isFullScreen ? 18 : 10) {
                ForEach(lyrics.line.indices, id: \.self) { index in
                    lyricRow(lyrics: lyrics, index: index, palette: palette)
                        .id(index)
                }
            }
            .padding(.horizontal, isFullScreen ? 14 : 12)
            .padding(.vertical, isFullScreen ? 36 : 12)
        }
        .scrollIndicators(isFullScreen ? .hidden : .automatic)
        .simultaneousGesture(
            DragGesture(minimumDistance: 4).onChanged { _ in
                enterManualScroll()
            }
        )
        .mask {
            if isFullScreen {
                LinearGradient(
                    stops: [
                        .init(color: .clear, location: 0.0),
                        .init(color: .black, location: 0.08),
                        .init(color: .black, location: 0.90),
                        .init(color: .clear, location: 1.0),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
            } else {
                Rectangle()
            }
        }

        if #available(macOS 15, *) {
            baseScroll.onScrollPhaseChange { _, newPhase in
                if newPhase == .interacting || newPhase == .decelerating {
                    enterManualScroll()
                }
            }
        } else {
            baseScroll
        }
    }

    private func lyricRow(lyrics: Lyrics, index: Int, palette: DiscotecaPalette) -> some View {
        let selected = index == activeIndex
        let distance = activeIndex.map { abs(index - $0) } ?? 0
        let blurEnabled = lyrics.synced && !manualScroll && following && !reduceMotion && activeIndex != nil
        let blurRadius: CGFloat = blurEnabled && !selected
            ? min(isFullScreen ? 3.2 : 2.0, CGFloat(distance) * (isFullScreen ? 0.9 : 0.6))
            : 0
        let lineOpacity: Double = {
            guard lyrics.synced, activeIndex != nil else { return isFullScreen ? 0.88 : 0.92 }
            if selected { return 1.0 }
            if manualScroll || !following { return isFullScreen ? 0.78 : 0.85 }
            return max(0.28, 0.72 - Double(distance) * 0.11)
        }()
        let line = lyrics.line[index]
        let translatedLine: String? = {
            guard let translated = library.translatedLyrics,
                  translated.lines.indices.contains(index) else { return nil }
            let val = translated.lines[index].trimmingCharacters(in: .whitespacesAndNewlines)
            return val.isEmpty ? nil : val
        }()
        let canSeek = lyrics.synced && line.start != nil

        return Button {
            guard let startMs = line.start else { return }
            let effectiveSeconds = max(0, (startMs + Double(lyrics.offset ?? 0) - Double(library.lyricOffsetMs)) / 1000.0)
            manualScroll = false
            following = true
            library.seek(effectiveSeconds)
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(line.value)
                    .font(
                        isFullScreen
                            ? .system(size: selected ? 26 : 23, weight: selected ? .bold : .semibold)
                            : .title3.weight(selected ? .semibold : .regular)
                    )
                    .foregroundStyle(
                        isFullScreen
                            ? Color.white.opacity(lineOpacity)
                            : (selected ? palette.accent : Color.primary.opacity(lineOpacity))
                    )
                    .multilineTextAlignment(.leading)

                if let translatedLine {
                    Text(translatedLine)
                        .font(
                            isFullScreen
                                ? .system(size: selected ? 16 : 14, weight: .medium)
                                : .callout.weight(.medium)
                        )
                        .foregroundStyle(
                            isFullScreen
                                ? library.coverPalette.accent.color.opacity(selected ? 0.95 : max(0.35, lineOpacity * 0.85))
                                : palette.accent.opacity(selected ? 0.9 : 0.68)
                        )
                        .multilineTextAlignment(.leading)
                }
            }
            .padding(.vertical, isFullScreen ? 6 : 8)
            .padding(.horizontal, isFullScreen ? 6 : 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                (!isFullScreen && selected) ? palette.accentSoft : Color.clear,
                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
            )
            .blur(radius: blurRadius)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!canSeek)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.24), value: selected)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: blurRadius)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func enterManualScroll() {
        guard library.lyrics?.synced == true else { return }
        manualScroll = true
        following = false
        resumeFollowTask?.cancel()
        resumeFollowTask = Task {
            try? await Task.sleep(for: .seconds(6))
            guard !Task.isCancelled else { return }
            manualScroll = false
        }
    }

    private func scroll(_ proxy: ScrollViewProxy) {
        guard following, let activeIndex else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.28)) {
            proxy.scrollTo(activeIndex, anchor: .center)
        }
    }
}
