import SwiftUI

/// Modificador único de superfície "Vidro Acústico":
/// - macOS 26+ (Swift 6.2+): Liquid Glass nativo (`.glassEffect`)
/// - macOS 14–15: `.ultraThinMaterial` + borda especular sutil
/// - `accessibilityReduceTransparency == true`: superfície sólida de alto contraste
struct VitrolaGlassModifier<S: InsettableShape>: ViewModifier {
    let shape: S
    let tint: Color?
    let interactive: Bool

    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let palette = DiscotecaPalette(scheme: scheme)
        if reduceTransparency {
            content
                .background(palette.surface, in: shape)
                .overlay(shape.strokeBorder(palette.border, lineWidth: 1).allowsHitTesting(false))
        } else {
            #if compiler(>=6.2)
            if #available(macOS 26, *) {
                let base: Glass = interactive ? .regular.interactive() : .regular
                let glassStyle: Glass = tint.map { base.tint($0) } ?? base
                content.glassEffect(glassStyle, in: shape)
            } else {
                fallbackGlass(content, palette: palette)
            }
            #else
            fallbackGlass(content, palette: palette)
            #endif
        }
    }

    @ViewBuilder
    private func fallbackGlass(_ content: Content, palette: DiscotecaPalette) -> some View {
        content
            .background {
                ZStack {
                    shape.fill(.ultraThinMaterial)
                    if let tint {
                        shape.fill(tint)
                    } else {
                        shape.fill(palette.glass.opacity(scheme == .dark ? 0.22 : 0.16))
                    }
                }
            }
            .overlay {
                shape.strokeBorder(
                    LinearGradient(
                        colors: [.white.opacity(scheme == .dark ? 0.26 : 0.45), .white.opacity(0.05)],
                        startPoint: .top,
                        endPoint: .bottom
                    ),
                    lineWidth: 0.75
                )
                .allowsHitTesting(false)
            }
            .shadow(color: .black.opacity(scheme == .dark ? 0.26 : 0.1), radius: 14, y: 6)
    }
}

struct VitrolaGlassGroup<Content: View>: View {
    let spacing: CGFloat
    @ViewBuilder let content: () -> Content

    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    init(spacing: CGFloat = 12, @ViewBuilder content: @escaping () -> Content) {
        self.spacing = spacing
        self.content = content
    }

    var body: some View {
        if reduceTransparency {
            content()
        } else {
            #if compiler(>=6.2)
            if #available(macOS 26, *) {
                GlassEffectContainer(spacing: spacing) {
                    content()
                }
            } else {
                content()
            }
            #else
            content()
            #endif
        }
    }
}

extension View {
    func vitrolaGlass<S: InsettableShape>(
        in shape: S,
        tint: Color? = nil,
        interactive: Bool = false
    ) -> some View {
        modifier(VitrolaGlassModifier(shape: shape, tint: tint, interactive: interactive))
    }

    @ViewBuilder
    func vitrolaGlassID<ID: Hashable & Sendable>(_ id: ID, in namespace: Namespace.ID) -> some View {
        #if compiler(>=6.2)
        if #available(macOS 26, *) {
            self.glassEffectID(id, in: namespace)
        } else {
            self
        }
        #else
        self
        #endif
    }
}
