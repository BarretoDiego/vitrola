import AppKit
import SwiftUI

/// Capa interativa em 3D com parallax ao mover o mouse, brilho especular dinâmico,
/// sombra responsiva e Modo Vinil 33⅓ RPM opcional.
struct Cover3DView: View {
    let artwork: NSImage?
    let palette: CoverPalette
    let isPlaying: Bool
    let isPodcast: Bool
    let size: CGFloat
    let vinylMode: Bool
    var cornerRadius: CGFloat = 22
    var coverNamespace: Namespace.ID? = nil
    var isMatchedSource: Bool = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hoverPoint: CGPoint?
    @State private var isAppActive = true
    @State private var isWindowVisible = true

    private var tiltX: Double {
        guard !reduceMotion, let point = hoverPoint else { return 0 }
        return Double((0.5 - point.y) * 14.0)
    }

    private var tiltY: Double {
        guard !reduceMotion, let point = hoverPoint else { return 0 }
        return Double((point.x - 0.5) * 14.0)
    }

    private var canSpinVinyl: Bool {
        vinylMode && isPlaying && !reduceMotion && isAppActive && isWindowVisible && !ProcessInfo.processInfo.isLowPowerModeEnabled
    }

    var body: some View {
        let restingScale: CGFloat = (isPlaying || reduceMotion) ? 1.0 : 0.93
        let vinylExtension: CGFloat = vinylMode ? (isPlaying ? size * 0.34 : size * 0.14) : 0
        let totalWidth = size + (vinylMode ? size * 0.36 : 0)

        ZStack(alignment: .leading) {
            if vinylMode {
                vinylDisc
                    .frame(width: size * 0.92, height: size * 0.92)
                    .offset(x: size * 0.04 + vinylExtension)
                    .animation(reduceMotion ? nil : .spring(response: 0.55, dampingFraction: 0.78), value: isPlaying)
            }

            coverSleeve
                .frame(width: size, height: size)
        }
        .frame(width: totalWidth, height: size, alignment: .leading)
        .scaleEffect(restingScale)
        .rotation3DEffect(.degrees(tiltX), axis: (x: 1, y: 0, z: 0), perspective: 0.65)
        .rotation3DEffect(.degrees(tiltY), axis: (x: 0, y: 1, z: 0), perspective: 0.65)
        .animation(reduceMotion ? nil : .spring(response: 0.34, dampingFraction: 0.76), value: hoverPoint)
        .animation(reduceMotion ? nil : .spring(response: 0.42, dampingFraction: 0.78), value: isPlaying)
        .contentShape(Rectangle())
        .onContinuousHover { phase in
            guard !reduceMotion else { hoverPoint = nil; return }
            switch phase {
            case let .active(location):
                let nx = max(0, min(1, location.x / max(1, totalWidth)))
                let ny = max(0, min(1, location.y / max(1, size)))
                hoverPoint = CGPoint(x: nx, y: ny)
            case .ended:
                hoverPoint = nil
            }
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

    @ViewBuilder
    private var coverSleeve: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        let base = ZStack {
            if let artwork {
                Image(nsImage: artwork)
                    .resizable()
                    .scaledToFill()
            } else {
                ZStack {
                    LinearGradient(
                        colors: [palette.primary.color, palette.secondary.color],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    Image(systemName: isPodcast ? "mic.fill" : "opticaldisc")
                        .font(.system(size: size * 0.22))
                        .foregroundStyle(.white.opacity(0.76))
                }
            }

            // Brilho especular que acompanha a inclinação do mouse
            if !reduceMotion {
                let gx = hoverPoint?.x ?? 0.25
                let gy = hoverPoint?.y ?? 0.2
                RadialGradient(
                    colors: [.white.opacity(hoverPoint == nil ? 0.08 : 0.24), .clear],
                    center: UnitPoint(x: gx, y: gy),
                    startRadius: 8,
                    endRadius: size * 0.85
                )
                .blendMode(.screen)
                .allowsHitTesting(false)
            }
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .overlay(
            shape.strokeBorder(
                LinearGradient(
                    colors: [.white.opacity(0.36), .white.opacity(0.06)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                ),
                lineWidth: 1
            )
            .allowsHitTesting(false)
        )
        .shadow(
            color: .black.opacity(isPlaying ? 0.5 : 0.3),
            radius: isPlaying ? 28 : 16,
            x: CGFloat(-tiltY * 1.1),
            y: 14 + CGFloat(tiltX * 0.8)
        )

        if let coverNamespace {
            base.matchedGeometryEffect(id: "vitrola.activeCover", in: coverNamespace, isSource: isMatchedSource)
        } else {
            base
        }
    }

    private var vinylDisc: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: !canSpinVinyl)) { context in
            // 33⅓ RPM = 200 graus por segundo
            let angle = canSpinVinyl
                ? (context.date.timeIntervalSinceReferenceDate * 200.0).truncatingRemainder(dividingBy: 360.0)
                : 0.0
            ZStack {
                // Corpo do vinil + micro-ranhuras concêntricas
                Canvas { ctx, canvasSize in
                    let rect = CGRect(origin: .zero, size: canvasSize)
                    let center = CGPoint(x: rect.midX, y: rect.midY)
                    let radius = min(rect.width, rect.height) / 2

                    ctx.fill(Path(ellipseIn: rect), with: .color(Color(red: 0.07, green: 0.07, blue: 0.08)))

                    // Brilho cônico sutil de luz nas ranhuras
                    ctx.fill(
                        Path(ellipseIn: rect),
                        with: .conicGradient(
                            Gradient(colors: [
                                .white.opacity(0.02),
                                .white.opacity(0.14),
                                .white.opacity(0.02),
                                .white.opacity(0.11),
                                .white.opacity(0.02),
                            ]),
                            center: center
                        )
                    )

                    let innerLabelRadius = radius * 0.36
                    let grooveCount = 16
                    for idx in 1...grooveCount {
                        let t = CGFloat(idx) / CGFloat(grooveCount + 1)
                        let r = innerLabelRadius + (radius - innerLabelRadius - 4) * t
                        let grooveRect = CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)
                        ctx.stroke(
                            Path(ellipseIn: grooveRect),
                            with: .color(.white.opacity(idx.isMultiple(of: 3) ? 0.08 : 0.035)),
                            lineWidth: 0.7
                        )
                    }
                }
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(.white.opacity(0.15), lineWidth: 1))
                .shadow(color: .black.opacity(0.45), radius: 18, x: 6, y: 10)

                // Rótulo central com a capa do álbum
                Group {
                    if let artwork {
                        Image(nsImage: artwork).resizable().scaledToFill()
                    } else {
                        Circle().fill(palette.accent.color)
                    }
                }
                .frame(width: size * 0.31, height: size * 0.31)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(.black.opacity(0.55), lineWidth: 2))

                // Pino central
                Circle()
                    .fill(Color(red: 0.12, green: 0.12, blue: 0.14))
                    .frame(width: size * 0.055, height: size * 0.055)
                    .overlay(Circle().strokeBorder(.white.opacity(0.28), lineWidth: 1))
            }
            .rotationEffect(.degrees(angle))
        }
    }
}
