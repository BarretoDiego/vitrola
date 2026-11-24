import SwiftUI

struct CatalogHeading<Controls: View>: View {
    let title: String
    let subtitle: String?
    @ViewBuilder let controls: Controls

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 32, weight: .bold)).tracking(-1.05)
                    .accessibilityAddTraits(.isHeader)
                if let subtitle {
                    Text(subtitle).font(.callout).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            controls
        }
    }
}

struct CatalogCover: View {
    let url: URL?
    let icon: String
    var initials: String? = nil
    var round = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        let shape = RoundedRectangle(cornerRadius: round ? 300 : 11)
        shape
            .fill(LinearGradient(colors: [palette.accentSoft, palette.glass], startPoint: .topLeading, endPoint: .bottomTrailing))
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                AsyncImage(url: url) { phase in
                    if let image = phase.image {
                        GeometryReader { area in
                            image.resizable().scaledToFill()
                                .frame(width: area.size.width, height: area.size.height)
                                .clipped()
                        }
                    } else if let initials {
                        Text(initials).font(.headline).foregroundStyle(palette.accent)
                    } else {
                        Image(systemName: icon).font(.title3).foregroundStyle(palette.accent)
                    }
                }
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(palette.border.opacity(0.65)).allowsHitTesting(false))
            .accessibilityHidden(true)
    }
}

struct CatalogPaging: View {
    let page: Int
    let totalPages: Int
    let status: String
    let move: (Int) -> Void

    var body: some View {
        if totalPages > 1 {
            HStack(spacing: 9) {
                Button("Anterior", systemImage: "chevron.left") { move(-1) }
                    .labelStyle(.iconOnly).disabled(page <= 1)
                Text(status).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    .accessibilityAddTraits(.updatesFrequently)
                Button("Próxima", systemImage: "chevron.right") { move(1) }
                    .labelStyle(.iconOnly).disabled(page >= totalPages)
            }
            .buttonStyle(CatalogActionStyle())
            .frame(maxWidth: .infinity, alignment: .center)
        }
    }
}

struct CatalogActionStyle: ButtonStyle {
    var prominent = false
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        let palette = DiscotecaPalette(scheme: scheme)
        configuration.label
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 10)
            .frame(minHeight: 25)
            .foregroundStyle(prominent ? palette.coralInk : palette.accent)
            .background(prominent ? palette.coral : palette.glass, in: Capsule())
            .overlay(Capsule().strokeBorder(palette.border).allowsHitTesting(false))
            .opacity(!enabled ? 0.42 : configuration.isPressed ? 0.7 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

func catalogCount(_ count: Int, _ singular: String, _ plural: String) -> String {
    "\(count.formatted(.number.locale(Locale(identifier: "pt_BR")))) \(count == 1 ? singular : plural)"
}
