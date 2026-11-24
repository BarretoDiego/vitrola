import SwiftUI

enum WaveformMode: String, CaseIterable {
    case fixed, animated

    var label: String { self == .fixed ? "Fixa" : "Animada" }
}

struct PlayerWaveform: View {
    let mode: WaveformMode
    let position: Double
    let duration: Double
    let playing: Bool
    let seekable: Bool
    let livePosition: () -> Double
    let audioSpectrum: () -> SIMD32<Float>
    let seek: (Double) -> Void

    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hover: CGFloat?
    @State private var scrub: CGFloat?

    private static let contour: [Double] = [
        0.24, 0.38, 0.55, 0.42, 0.70, 0.88, 0.60, 0.48, 0.82, 0.95, 0.68, 0.45,
        0.76, 0.92, 0.62, 0.40, 0.58, 0.85, 1.00, 0.72, 0.50, 0.64, 0.90, 0.78,
        0.52, 0.36, 0.66, 0.86, 0.94, 0.60, 0.44, 0.74, 0.88, 0.65, 0.48, 0.80,
        0.96, 0.70, 0.50, 0.62, 0.84, 0.72, 0.46, 0.58, 0.78, 0.64, 0.42, 0.30,
    ]

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        let showsMotion = mode == .animated && !reduceMotion
        let animates = playing && showsMotion && scrub == nil
        let target = seekable ? (scrub ?? hover) : nil
        GeometryReader { layout in
            TimelineView(.animation(minimumInterval: 1.0 / 60, paused: !animates)) { _ in
                let time = scrub.map { Double($0) * duration } ?? (animates ? livePosition() : position)
                let progress = duration > 0 ? CGFloat(min(1, max(0, time / duration))) : 0
                let spectrum = animates ? audioSpectrum() : .zero
                Canvas { context, size in
                    let step = mode == .fixed ? 4.0 : 6.0
                    let count = min(mode == .fixed ? 160 : 96, max(1, Int(size.width / step)))
                    let spacing = size.width / CGFloat(count)
                    let width = max(1, min(spacing * 0.63, mode == .fixed ? 2.5 : 5))
                    var bars = Path()
                    for index in 0..<count {
                        let fraction = (CGFloat(index) + 0.5) / CGFloat(count)
                        let distance = target.map { abs($0 - fraction) * size.width } ?? 48
                        let zoom = mode == .fixed && !reduceMotion ? 1 + 0.40 * max(0, 1 - distance / 48) : 1
                        let level = showsMotion ? spectralLevel(spectrum, fraction)
                            : Self.contour[index % Self.contour.count] * 0.65 * zoom
                        let height = max(2, min(size.height - 2, size.height * level))
                        let rect = CGRect(x: fraction * size.width - width / 2,
                                          y: (size.height - height) / 2, width: width, height: height)
                        bars.addRoundedRect(in: rect, cornerSize: CGSize(width: width / 2, height: width / 2))
                    }
                    context.fill(bars, with: .color(palette.accent.opacity(0.29)))
                    if progress > 0 {
                        var played = context
                        played.clip(to: Path(CGRect(x: 0, y: 0, width: size.width * progress, height: size.height)))
                        played.fill(bars, with: .linearGradient(
                            Gradient(stops: [.init(color: palette.accent, location: 0.24), .init(color: palette.coral, location: 0.70)]),
                            startPoint: .zero, endPoint: CGPoint(x: size.width, y: 0)
                        ))
                    }
                    if let target {
                        let x = target * size.width
                        context.fill(Path(CGRect(x: x - 0.5, y: 1, width: 1, height: size.height - 2)),
                                     with: .color(palette.accent.opacity(0.72)))
                    }
                }
            }
            .overlay(alignment: .topLeading) {
                if let target {
                    Text(formatDuration(Double(target) * duration))
                        .font(.caption2.monospacedDigit().weight(.semibold))
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 6).padding(.vertical, 3)
                        .background(palette.surface, in: Capsule())
                        .frame(width: 48)
                        .offset(x: max(0, min(layout.size.width - 48, target * layout.size.width - 24)), y: -15)
                        .allowsHitTesting(false)
                }
            }
            .contentShape(Rectangle())
            .onContinuousHover { phase in
                if case let .active(point) = phase, seekable { hover = fraction(point.x, width: layout.size.width) }
                else { hover = nil }
            }
            .gesture(DragGesture(minimumDistance: 0)
                .onChanged { if seekable { scrub = fraction($0.location.x, width: layout.size.width) } }
                .onEnded {
                    if seekable { seek(Double(fraction($0.location.x, width: layout.size.width)) * duration) }
                    scrub = nil
                })
            .onChange(of: seekable) { _, enabled in
                if !enabled { scrub = nil; hover = nil }
            }
        }
        .accessibilityHidden(true)
    }

    private func fraction(_ x: CGFloat, width: CGFloat) -> CGFloat {
        width > 0 ? min(1, max(0, x / width)) : 0
    }

    private func spectralLevel(_ spectrum: SIMD32<Float>, _ fraction: CGFloat) -> CGFloat {
        let position = fraction * CGFloat(spectrum.scalarCount - 1)
        let lower = Int(position)
        let upper = min(spectrum.scalarCount - 1, lower + 1)
        let blend = Float(position) - Float(lower)
        let level = spectrum[lower] + (spectrum[upper] - spectrum[lower]) * blend
        return CGFloat(level * level)
    }
}
