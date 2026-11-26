import AppKit
import SwiftUI

struct FavoriteHeartButton: View {
    let isStarred: Bool
    var size: CGFloat = 14
    var hitSize: CGFloat = 28
    var mutedColor: Color = .secondary
    let action: () -> Void

    @State private var burst = 0
    @State private var animatingBurst = false
    @State private var bounceScale: CGFloat = 1.0
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isEnabled) private var isEnabled

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    var body: some View {
        Button {
            let becomingStarred = !isStarred
            NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
            if becomingStarred && !reduceMotion {
                triggerBurst()
            }
            action()
        } label: {
            ZStack {
                if !reduceMotion && animatingBurst {
                    Circle()
                        .strokeBorder(palette.coral.opacity(0.65), lineWidth: 1.5)
                        .frame(width: size * 2.1, height: size * 2.1)
                        .scaleEffect(animatingBurst ? 1.15 : 0.35)
                        .opacity(animatingBurst ? 0 : 0.9)
                    ForEach(0..<6, id: \.self) { index in
                        let angle = Double(index) * (.pi / 3.0) - (.pi / 6.0)
                        Circle()
                            .fill(palette.coral)
                            .frame(width: 3.5, height: 3.5)
                            .offset(
                                x: animatingBurst ? CGFloat(cos(angle)) * (size * 1.35) : 0,
                                y: animatingBurst ? CGFloat(sin(angle)) * (size * 1.35) : 0
                            )
                            .opacity(animatingBurst ? 0 : 1)
                    }
                }
                Image(systemName: isStarred ? "heart.fill" : "heart")
                    .font(.system(size: size, weight: .semibold))
                    .foregroundStyle(isStarred ? palette.coral : mutedColor)
                    .scaleEffect(bounceScale)
            }
            .frame(width: hitSize, height: hitSize)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .opacity(isEnabled ? 1 : 0.35)
        .accessibilityLabel(isStarred ? "Remover curtida" : "Curtir")
        .accessibilityAddTraits(isStarred ? .isSelected : [])
        .help(isStarred ? "Remover curtida" : "Curtir")
    }

    private func triggerBurst() {
        burst += 1
        let token = burst
        animatingBurst = false
        withAnimation(.spring(response: 0.22, dampingFraction: 0.45)) {
            bounceScale = 1.28
        }
        withAnimation(.easeOut(duration: 0.42)) {
            animatingBurst = true
        }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(160))
            guard burst == token else { return }
            withAnimation(.spring(response: 0.25, dampingFraction: 0.65)) {
                bounceScale = 1.0
            }
            try? await Task.sleep(for: .milliseconds(320))
            guard burst == token else { return }
            animatingBurst = false
        }
    }
}
