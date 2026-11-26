import DiscotecaCore
import SwiftUI

struct SignalPathBadgeButton: View {
    let signalPath: SignalPath
    var lightForeground = false

    @State private var showingPopover = false
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        Button {
            showingPopover.toggle()
        } label: {
            HStack(spacing: 5) {
                Circle()
                    .fill(tierColor(signalPath.tier))
                    .frame(width: 6, height: 6)
                    .shadow(color: tierColor(signalPath.tier).opacity(0.6), radius: 3)
                Text(signalPath.badgeLabel)
                    .font(.system(size: 10.5, weight: .semibold, design: .rounded))
                    .lineLimit(1)
                if signalPath.isOffline {
                    Image(systemName: "arrow.down.circle.fill")
                        .font(.system(size: 9.5))
                        .foregroundStyle(lightForeground ? Color.white.opacity(0.75) : .secondary)
                }
            }
            .foregroundStyle(lightForeground ? Color.white.opacity(0.92) : Color.primary.opacity(0.86))
            .padding(.horizontal, 8)
            .padding(.vertical, 3.5)
            .background(
                Capsule().fill(
                    lightForeground
                        ? Color.white.opacity(0.14)
                        : palette.accentSoft.opacity(scheme == .dark ? 0.85 : 0.72)
                )
            )
            .overlay(
                Capsule().strokeBorder(
                    lightForeground ? Color.white.opacity(0.18) : palette.border.opacity(0.55),
                    lineWidth: 0.75
                )
            )
            .contentShape(Capsule())
        }
        .buttonStyle(DiscotecaPressStyle())
        .help("Caminho do sinal — \(signalPath.summary)")
        .accessibilityLabel("Qualidade do áudio: \(signalPath.badgeLabel), \(signalPath.summary)")
        .popover(isPresented: $showingPopover, arrowEdge: .top) {
            SignalPathPopover(signalPath: signalPath)
        }
    }

    private func tierColor(_ tier: SignalQualityTier) -> Color {
        switch tier {
        case .bitPerfect: palette.online
        case .enhanced: palette.accent
        case .adaptive: .orange
        }
    }
}

struct SignalPathPopover: View {
    let signalPath: SignalPath

    @Environment(\.colorScheme) private var scheme
    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 9) {
                Circle()
                    .fill(tierColor(signalPath.tier))
                    .frame(width: 10, height: 10)
                    .shadow(color: tierColor(signalPath.tier).opacity(0.65), radius: 4)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Caminho do Sinal")
                        .font(.headline)
                    Text(signalPath.summary)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 8)
                Text(signalPath.badgeLabel)
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(palette.accentSoft, in: Capsule())
                    .foregroundStyle(palette.accent)
            }

            Divider()

            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(signalPath.nodes.enumerated()), id: \.element.id) { index, node in
                    HStack(alignment: .top, spacing: 12) {
                        VStack(spacing: 0) {
                            Circle()
                                .fill(tierColor(node.tier))
                                .frame(width: 9, height: 9)
                                .padding(.top, 4)
                            if index < signalPath.nodes.count - 1 {
                                Rectangle()
                                    .fill(palette.border.opacity(0.65))
                                    .frame(width: 1.5, height: 28)
                                    .padding(.vertical, 2)
                            }
                        }
                        .frame(width: 12)

                        VStack(alignment: .leading, spacing: 2) {
                            Text(node.stage.label.uppercased())
                                .font(.system(size: 9.5, weight: .bold))
                                .foregroundStyle(.secondary)
                            Text(node.title)
                                .font(.callout.weight(.semibold))
                                .lineLimit(2)
                            Text(node.detail)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                        }
                        .padding(.bottom, index < signalPath.nodes.count - 1 ? 10 : 0)
                    }
                }
            }
        }
        .padding(16)
        .frame(width: 310)
    }

    private func tierColor(_ tier: SignalQualityTier) -> Color {
        switch tier {
        case .bitPerfect: palette.online
        case .enhanced: palette.accent
        case .adaptive: .orange
        }
    }
}
