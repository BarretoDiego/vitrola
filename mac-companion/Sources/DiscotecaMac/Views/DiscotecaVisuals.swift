import AppKit
import DiscotecaCore
import SwiftUI

struct DiscotecaPalette {
    let scheme: ColorScheme

    private var isDark: Bool { scheme == .dark }
    var canvas: Color { color(0x151627, 0xecebf6) }
    var surface: Color { color(0x252641, 0xf8f7fd) }
    var border: Color { color(0x484965, 0xd8d5e8) }
    var glass: Color { color(0x333452, 0xf3f0fc) }
    var ambient: Color { color(0x26355d, 0xdde5fc) }
    var accent: Color { color(0xc3abff, 0x6447a7) }
    var accentInk: Color { Color(rgb: 0xffffff) }
    var online: Color { color(0x78e6b0, 0x247951) }
    var accentSoft: Color { color(0x393456, 0xece3fb) }
    var coral: Color { color(0xff9d93, 0xff9188) }
    var coralInk: Color { Color(rgb: 0x361923) }
    var control: [Color] { [color(0x9889dd, 0x836bc7), color(0x5a489d, 0x54408d)] }
    var hero: [Color] { [color(0x272a4e, 0xe4dff7), color(0x342941, 0xf6e4ef), canvas] }

    private func color(_ dark: UInt32, _ light: UInt32) -> Color { Color(rgb: isDark ? dark : light) }
}

struct DiscotecaPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Feedback(configuration: configuration)
    }

    private struct Feedback: View {
        let configuration: Configuration
        @State private var hovered = false
        @Environment(\.isEnabled) private var enabled
        @Environment(\.accessibilityReduceMotion) private var reduceMotion

        var body: some View {
            configuration.label
                .brightness(hovered && enabled ? 0.045 : 0)
                .opacity(configuration.isPressed ? 0.82 : 1)
                .scaleEffect(configuration.isPressed && !reduceMotion ? 0.978 : 1)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: configuration.isPressed)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: hovered)
                .onHover { hovered = $0 }
        }
    }
}

private extension Color {
    init(rgb: UInt32) {
        self.init(red: Double((rgb >> 16) & 255) / 255, green: Double((rgb >> 8) & 255) / 255,
                  blue: Double(rgb & 255) / 255)
    }
}

/// Botões de ação das páginas (Tocar / Aleatório): pílula roxa ou suave, sempre com contraste legível.
struct ActionPillStyle: ButtonStyle {
    var prominent = true
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let palette = DiscotecaPalette(scheme: scheme)
        configuration.label
            .font(.callout.weight(.semibold))
            .padding(.horizontal, 18)
            .frame(height: 34)
            .foregroundStyle(prominent ? Color.white : palette.accent)
            .background {
                if prominent {
                    Capsule().fill(LinearGradient(colors: palette.control, startPoint: .top, endPoint: .bottom))
                } else {
                    Capsule().fill(palette.accentSoft)
                }
            }
            .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.8 : 1)
            .contentShape(Capsule())
    }
}

struct DiscotecaMark: View {
    let color: Color

    var body: some View {
        HStack(spacing: 3.5) {
            ForEach(Array([9.0, 17.0, 26.0, 17.0, 9.0].enumerated()), id: \.offset) { index, height in
                Capsule().fill(color.opacity(index == 2 ? 1 : 0.72)).frame(width: 3.5, height: height)
            }
        }
        .accessibilityHidden(true)
    }
}

/// Capa carregada sob demanda (memória, disco, servidor). Ocupa a largura disponível em formato quadrado.
struct ArtworkView: View {
    let library: LibraryStore
    let coverArt: String?
    var pixels = 400
    var corner: CGFloat = 8
    var round = false
    var icon = "opticaldisc"
    /// Outra capa a tentar quando a principal não existe (ex.: a da primeira faixa do álbum).
    var fallback: (() async -> String?)? = nil
    @Environment(\.colorScheme) private var scheme
    @State private var artwork: NSImage?
    @State private var displayedKey: String?

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        let key = "\(library.connection?.identity ?? "")/\(coverArt ?? "")@\(pixels)"
        let shape = RoundedRectangle(cornerRadius: round ? 1000 : corner, style: .continuous)
        let shown = coverArt.flatMap { library.cachedImage($0, pixels: pixels) } ?? (displayedKey == key ? artwork : nil)
        Color.clear
            .aspectRatio(1, contentMode: .fit)
            .background {
                LinearGradient(colors: [palette.accentSoft, palette.surface], startPoint: .topLeading, endPoint: .bottomTrailing)
            }
            .overlay {
                if let shown {
                    Image(nsImage: shown).resizable().scaledToFill()
                } else {
                    Image(systemName: icon).font(.title2).foregroundStyle(palette.accent.opacity(0.8))
                }
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(.primary.opacity(0.1)).allowsHitTesting(false))
            .accessibilityHidden(true)
            .task(id: "\(key)/\(library.isOnline)") {
                var image: NSImage?
                if let coverArt { image = await library.image(coverArt, pixels: pixels) }
                if image == nil, let fallback, let other = await fallback(), other != coverArt {
                    image = await library.image(other, pixels: pixels)
                }
                guard !Task.isCancelled else { return }
                if image != nil || displayedKey != key {
                    artwork = image
                    displayedKey = key
                }
            }
    }
}

/// Fundo padrão das telas de conteúdo (identidade escura/roxa, também no modo claro).
private struct ScreenBackground: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.background(DiscotecaPalette(scheme: scheme).canvas)
    }
}

extension View {
    func discotecaScreen() -> some View { modifier(ScreenBackground()) }

    func discotecaPanel(_ palette: DiscotecaPalette) -> some View {
        self
            .background {
                RoundedRectangle(cornerRadius: 17)
                    .fill(LinearGradient(colors: [palette.glass, palette.surface], startPoint: .topLeading, endPoint: .bottomTrailing))
            }
            .overlay(RoundedRectangle(cornerRadius: 17).strokeBorder(palette.border).allowsHitTesting(false))
    }
}
