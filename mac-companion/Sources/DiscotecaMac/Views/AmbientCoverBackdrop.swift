import AppKit
import SwiftUI

/// Fundo atmosférico dinâmico derivado das cores da capa:
/// - macOS 15+: `MeshGradient` 3×3 animado suavemente
/// - macOS 14: `Canvas` com gradientes radiais suaves
/// - Pausa automaticamente quando pausado, `ReduceMotion`, janela oculta ou app inativo.
struct AmbientCoverBackdrop: View {
    let palette: CoverPalette
    let isPlaying: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @State private var isAppActive = true
    @State private var isWindowVisible = true

    private var shouldAnimate: Bool {
        isPlaying
            && !reduceMotion
            && !reduceTransparency
            && isAppActive
            && isWindowVisible
            && !ProcessInfo.processInfo.isLowPowerModeEnabled
    }

    var body: some View {
        Group {
            if reduceTransparency {
                palette.base.color
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !shouldAnimate)) { context in
                    let phase = shouldAnimate ? context.date.timeIntervalSinceReferenceDate * 0.34 : 0.0
                    backdropContent(phase: phase)
                }
            }
        }
        .overlay(Color.black.opacity(0.24).allowsHitTesting(false))
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.65), value: palette)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            isAppActive = true
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didResignActiveNotification)) { _ in
            isAppActive = false
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didChangeOcclusionStateNotification)) { note in
            guard let window = note.object as? NSWindow else { return }
            isWindowVisible = window.occlusionState.contains(.visible)
        }
        .ignoresSafeArea()
    }

    @ViewBuilder
    private func backdropContent(phase: Double) -> some View {
        if #available(macOS 15, *) {
            MeshGradient(
                width: 3,
                height: 3,
                points: meshPoints(phase: phase),
                colors: palette.meshColors,
                smoothsColors: true
            )
        } else {
            Canvas { context, size in
                context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(palette.base.color))
                let blobs: [(CGPoint, Color, CGFloat)] = [
                    (
                        CGPoint(x: size.width * (0.28 + 0.08 * sin(phase)), y: size.height * (0.30 + 0.06 * cos(phase * 0.8))),
                        palette.primary.color.opacity(0.85),
                        max(size.width, size.height) * 0.65
                    ),
                    (
                        CGPoint(x: size.width * (0.76 + 0.07 * cos(phase * 0.9)), y: size.height * (0.28 + 0.08 * sin(phase * 0.7))),
                        palette.secondary.color.opacity(0.82),
                        max(size.width, size.height) * 0.58
                    ),
                    (
                        CGPoint(x: size.width * (0.55 + 0.09 * sin(phase * 0.6 + 1.4)), y: size.height * (0.78 + 0.06 * cos(phase * 0.75))),
                        palette.accent.color.opacity(0.28),
                        max(size.width, size.height) * 0.55
                    ),
                ]
                for (center, color, radius) in blobs {
                    let gradient = Gradient(colors: [color, color.opacity(0)])
                    context.fill(
                        Path(CGRect(origin: .zero, size: size)),
                        with: .radialGradient(gradient, center: center, startRadius: 0, endRadius: radius)
                    )
                }
            }
        }
    }

    private func meshPoints(phase: Double) -> [SIMD2<Float>] {
        let dx1 = Float(0.08 * sin(phase))
        let dy1 = Float(0.07 * cos(phase * 0.85))
        let dx2 = Float(0.07 * cos(phase * 0.7 + 1.1))
        let dy2 = Float(0.08 * sin(phase * 0.9 + 0.6))
        return [
            SIMD2(0.0, 0.0), SIMD2(0.5 + dx2 * 0.4, 0.0), SIMD2(1.0, 0.0),
            SIMD2(0.0, 0.5 + dy2 * 0.4), SIMD2(0.5 + dx1, 0.5 + dy1), SIMD2(1.0, 0.5 - dy2 * 0.4),
            SIMD2(0.0, 1.0), SIMD2(0.5 - dx2 * 0.4, 1.0), SIMD2(1.0, 1.0),
        ]
    }
}
