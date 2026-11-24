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

struct LibraryCover: View {
    let library: LibraryStore
    let song: Song
    let size: CGFloat
    @Environment(\.colorScheme) private var scheme
    @State private var artwork: NSImage?
    @State private var displayedKey: String?

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        let key = library.connection?.identity.appending("/\(song.coverArt ?? "")")
        ZStack {
            LinearGradient(colors: [palette.accentSoft, palette.surface], startPoint: .topLeading, endPoint: .bottomTrailing)
            if let artwork, displayedKey == key {
                Image(nsImage: artwork).resizable().scaledToFill()
            } else {
                Image(systemName: "opticaldisc").font(.system(size: size * 0.39, weight: .medium))
                    .foregroundStyle(palette.accent)
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.15))
        .overlay(RoundedRectangle(cornerRadius: size * 0.15).strokeBorder(palette.border.opacity(0.75)))
        .accessibilityHidden(true)
        .task(id: "\(key ?? "")/\(library.isOnline)") {
            let image = await library.cover(for: song)
            guard !Task.isCancelled else { return }
            artwork = image
            displayedKey = key
        }
    }
}

extension View {
    func discotecaPanel(_ palette: DiscotecaPalette) -> some View {
        self
            .background {
                RoundedRectangle(cornerRadius: 17)
                    .fill(LinearGradient(colors: [palette.glass, palette.surface], startPoint: .topLeading, endPoint: .bottomTrailing))
            }
            .overlay(RoundedRectangle(cornerRadius: 17).strokeBorder(palette.border).allowsHitTesting(false))
    }
}
