import AppKit
import DiscotecaCore
import SwiftUI
import UniformTypeIdentifiers

/// Sheet estilo Spotify/Deezer para escolher de 1 a 5 versos da letra e exportar um Share Card PNG.
struct LyricShareCardSheet: View {
    enum CardTheme: String, CaseIterable, Identifiable {
        case atmospheric = "Atmosférico"
        case dark = "Noturno"
        case vibrant = "Destaque"
        var id: Self { self }
    }

    let song: Song
    let artwork: NSImage?
    let palette: CoverPalette
    let lines: [String]
    let translatedLines: [String]?
    let dismiss: () -> Void

    @State private var selectedIndices: [Int] = []
    @State private var theme: CardTheme = .atmospheric
    @State private var includeTranslation = false
    @State private var statusMessage: String?

    private var chosenLines: [(String, String?)] {
        selectedIndices.sorted().compactMap { idx in
            guard lines.indices.contains(idx) else { return nil }
            let translated = (includeTranslation && translatedLines?.indices.contains(idx) == true)
                ? translatedLines?[idx]
                : nil
            return (lines[idx], translated)
        }
    }

    var body: some View {
        HStack(spacing: 20) {
            // Coluna esquerda: seleção de versos (até 5)
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Compartilhar trecho")
                            .font(.title3.bold())
                        Text("Selecione de 1 a 5 linhas (\(selectedIndices.count)/5)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if !selectedIndices.isEmpty {
                        Button("Limpar") { selectedIndices.removeAll() }
                            .buttonStyle(.plain)
                            .font(.caption.weight(.semibold))
                    }
                }

                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                            let isSelected = selectedIndices.contains(index)
                            Button {
                                toggleSelection(index)
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                                        .foregroundStyle(isSelected ? palette.accent.color : .secondary)
                                    Text(line)
                                        .font(.callout)
                                        .foregroundStyle(isSelected ? .primary : .secondary)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(
                                    isSelected ? palette.accent.color.opacity(0.16) : Color.primary.opacity(0.04),
                                    in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                if translatedLines != nil {
                    Toggle("Incluir tradução no card", isOn: $includeTranslation)
                        .font(.callout)
                }
            }
            .frame(width: 310)

            // Coluna direita: prévia do card + exportação PNG
            VStack(spacing: 14) {
                Picker("Tema do card", selection: $theme) {
                    ForEach(CardTheme.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()

                cardView(scale: 1.0)
                    .frame(width: 300, height: 375)
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .shadow(color: .black.opacity(0.28), radius: 18, y: 8)

                if let statusMessage {
                    Text(statusMessage)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                HStack(spacing: 10) {
                    Button("Fechar", action: dismiss)
                        .keyboardShortcut(.cancelAction)
                    Spacer()
                    Button {
                        copyPNG()
                    } label: {
                        Label("Copiar", systemImage: "doc.on.doc")
                    }
                    .disabled(chosenLines.isEmpty)

                    Button {
                        savePNG()
                    } label: {
                        Label("Salvar PNG", systemImage: "square.and.arrow.down")
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(chosenLines.isEmpty)
                }
            }
            .frame(width: 320)
        }
        .padding(22)
        .frame(width: 690, height: 520)
        .foregroundStyle(.primary)
        .preferredColorScheme(.dark)
        .onAppear {
            if selectedIndices.isEmpty {
                selectedIndices = Array(lines.indices.prefix(min(3, lines.count)))
            }
        }
    }

    private func toggleSelection(_ index: Int) {
        if let existing = selectedIndices.firstIndex(of: index) {
            selectedIndices.remove(at: existing)
        } else if selectedIndices.count < 5 {
            selectedIndices.append(index)
        }
    }

    private func cardView(scale: CGFloat) -> some View {
        let colors: [Color] = switch theme {
        case .atmospheric: [palette.primary.color, palette.base.color]
        case .dark: [Color(red: 0.08, green: 0.09, blue: 0.14), Color(red: 0.04, green: 0.05, blue: 0.08)]
        case .vibrant: [palette.accent.color, palette.secondary.color]
        }

        return ZStack {
            LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing)

            VStack(alignment: .leading, spacing: 18 * scale) {
                HStack(spacing: 12 * scale) {
                    Group {
                        if let artwork {
                            Image(nsImage: artwork).resizable().scaledToFill()
                        } else {
                            RoundedRectangle(cornerRadius: 8 * scale).fill(.white.opacity(0.18))
                        }
                    }
                    .frame(width: 48 * scale, height: 48 * scale)
                    .clipShape(RoundedRectangle(cornerRadius: 9 * scale, style: .continuous))

                    VStack(alignment: .leading, spacing: 2 * scale) {
                        Text(song.title)
                            .font(.system(size: 14 * scale, weight: .bold))
                            .foregroundStyle(.white)
                            .lineLimit(2)
                        Text(song.displayArtist ?? song.artist ?? "")
                            .font(.system(size: 12 * scale, weight: .medium))
                            .foregroundStyle(.white.opacity(0.78))
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }

                Spacer(minLength: 4 * scale)

                VStack(alignment: .leading, spacing: 10 * scale) {
                    if chosenLines.isEmpty {
                        Text("Selecione ao menos um verso à esquerda.")
                            .font(.system(size: 16 * scale, weight: .semibold))
                            .foregroundStyle(.white.opacity(0.65))
                    } else {
                        ForEach(Array(chosenLines.enumerated()), id: \.offset) { _, pair in
                            VStack(alignment: .leading, spacing: 3 * scale) {
                                Text(pair.0)
                                    .font(.system(size: 18 * scale, weight: .bold))
                                    .foregroundStyle(.white)
                                    .fixedSize(horizontal: false, vertical: true)
                                if let translation = pair.1, !translation.isEmpty {
                                    Text(translation)
                                        .font(.system(size: 13 * scale, weight: .medium))
                                        .foregroundStyle(.white.opacity(0.78))
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        }
                    }
                }

                Spacer(minLength: 4 * scale)

                HStack(spacing: 6 * scale) {
                    Image(systemName: "opticaldisc.fill")
                        .font(.system(size: 11 * scale))
                    Text("Vitrola")
                        .font(.system(size: 11 * scale, weight: .semibold))
                    Spacer()
                }
                .foregroundStyle(.white.opacity(0.72))
            }
            .padding(24 * scale)
        }
    }

    @MainActor
    private func renderPNGData() -> Data? {
        let renderer = ImageRenderer(
            content: cardView(scale: 3.6)
                .frame(width: 1080, height: 1350)
        )
        renderer.scale = 1.0
        guard let nsImage = renderer.nsImage,
              let tiff = nsImage.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff) else {
            return nil
        }
        return bitmap.representation(using: .png, properties: [:])
    }

    @MainActor
    private func copyPNG() {
        guard let data = renderPNGData(), let image = NSImage(data: data) else {
            statusMessage = "Não foi possível renderizar o card."
            return
        }
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.writeObjects([image])
        statusMessage = "Card copiado para a área de transferência."
    }

    @MainActor
    private func savePNG() {
        guard let data = renderPNGData() else {
            statusMessage = "Não foi possível renderizar o card."
            return
        }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.png]
        let safeTitle = song.title.replacingOccurrences(of: "/", with: "-")
        panel.nameFieldStringValue = "\(safeTitle) - Vitrola.png"
        if panel.runModal() == .OK, let url = panel.url {
            do {
                try data.write(to: url, options: .atomic)
                statusMessage = "Salvo em \(url.lastPathComponent)."
            } catch {
                statusMessage = "Erro ao salvar: \(error.localizedDescription)"
            }
        }
    }
}
