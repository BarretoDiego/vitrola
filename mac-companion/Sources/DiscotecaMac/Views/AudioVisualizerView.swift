import AppKit
import DiscotecaCore
import SwiftUI

enum VisualizerStyle: String, CaseIterable, Identifiable {
    case fixed
    case spectrum
    case aura

    var id: Self { self }

    var label: String {
        switch self {
        case .fixed: "Fixa"
        case .spectrum: "Espectro"
        case .aura: "Aura"
        }
    }
}

/// Halo luminoso atrás da capa que pulsa suavemente com a energia de graves (`bassEnergy`)
/// do `PlaybackSpectrum` real. Pausa automaticamente quando pausado, janela oculta ou `ReduceMotion`.
struct AudioAuraView: View {
    let palette: CoverPalette
    let isPlaying: Bool
    let enabled: Bool
    let spectrumSnapshot: () -> SpectrumSnapshot

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isAppActive = true
    @State private var isWindowVisible = true

    private var animates: Bool {
        enabled && isPlaying && !reduceMotion && isAppActive && isWindowVisible && !ProcessInfo.processInfo.isLowPowerModeEnabled
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !animates)) { _ in
            let snap = animates ? spectrumSnapshot() : .zero
            let bass = CGFloat(min(1, max(0, snap.bassEnergy)))
            let mid = CGFloat(min(1, max(0, snap.midEnergy)))
            let scale = 1.0 + bass * 0.24
            let opacity = enabled ? (0.34 + Double(bass) * 0.42) : 0.22

            ZStack {
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                palette.accent.color.opacity(opacity),
                                palette.primary.color.opacity(opacity * 0.65),
                                .clear,
                            ],
                            center: .center,
                            startRadius: 20,
                            endRadius: 220
                        )
                    )
                    .scaleEffect(scale)

                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                palette.secondary.color.opacity(0.24 + Double(mid) * 0.34),
                                .clear,
                            ],
                            center: .center,
                            startRadius: 10,
                            endRadius: 185
                        )
                    )
                    .scaleEffect(1.0 + mid * 0.16)
                    .offset(x: 24, y: -16)
            }
            .blur(radius: 36)
            .allowsHitTesting(false)
        }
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
    }
}

/// Visualizador espectral contínuo fluido (Canvas GPU) para tela cheia / modo Espectro.
struct FluidSpectrumView: View {
    let palette: CoverPalette
    let isPlaying: Bool
    let spectrumSnapshot: () -> SpectrumSnapshot

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isAppActive = true
    @State private var isWindowVisible = true

    private var animates: Bool {
        isPlaying && !reduceMotion && isAppActive && isWindowVisible && !ProcessInfo.processInfo.isLowPowerModeEnabled
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !animates)) { _ in
            let bands = animates ? spectrumSnapshot().bands : .zero
            Canvas { ctx, size in
                let count = bands.scalarCount
                guard count > 1, size.width > 4, size.height > 4 else { return }
                var peak: Float = 0
                for i in 0..<count { peak = max(peak, bands[i]) }
                guard peak > 0.015 else { return }

                let barSpacing = size.width / CGFloat(count)
                let barWidth = max(2, min(4.5, barSpacing * 0.56))
                var bars = Path()
                for i in 0..<count {
                    let level = CGFloat(min(1, max(0, bands[i])))
                    let eased = pow(level, 1.35)
                    let height = max(2, eased * (size.height - 2))
                    let x = (CGFloat(i) + 0.5) * barSpacing - barWidth / 2
                    let y = (size.height - height) / 2
                    bars.addRoundedRect(
                        in: CGRect(x: x, y: y, width: barWidth, height: height),
                        cornerSize: CGSize(width: barWidth / 2, height: barWidth / 2)
                    )
                }

                ctx.fill(
                    bars,
                    with: .linearGradient(
                        Gradient(colors: [
                            palette.accent.color.opacity(0.88),
                            palette.secondary.color.opacity(0.68),
                            palette.accent.color.opacity(0.82),
                        ]),
                        startPoint: .zero,
                        endPoint: CGPoint(x: size.width, y: 0)
                    )
                )
            }
        }
        .allowsHitTesting(false)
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
    }
}
