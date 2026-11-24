import SwiftUI

enum DiscotecaAppearance: String, CaseIterable {
    case system, light, dark

    var label: String {
        switch self {
        case .system: "Sistema"
        case .light: "Claro"
        case .dark: "Escuro"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

struct AppearanceSettingsView: View {
    @AppStorage("discoteca.appearance") private var appearance = DiscotecaAppearance.system
    @AppStorage("discoteca.scenery") private var scenery = Scenery.horizonte
    @AppStorage("discoteca.waveform") private var waveformMode = WaveformMode.fixed
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 10), count: 4)

    var body: some View {
        VStack(alignment: .leading, spacing: 17) {
            HStack(alignment: .center, spacing: 16) {
                Label("Aparência", systemImage: "paintpalette")
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                Picker("Modo de aparência", selection: $appearance) {
                    ForEach(DiscotecaAppearance.allCases, id: \.self) { mode in
                        Text(mode.label).tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .fixedSize()
            }

            preview

            HStack {
                Label("Forma de onda", systemImage: "waveform")
                    .font(.headline)
                    .accessibilityHidden(true)
                Spacer()
                Picker("Forma de onda", selection: $waveformMode) {
                    ForEach(WaveformMode.allCases, id: \.self) { mode in
                        Text(mode.label).tag(mode)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .fixedSize()
            }

            VStack(alignment: .leading, spacing: 9) {
                Text("Arte decorativa").font(.headline).accessibilityAddTraits(.isHeader)
                LazyVGrid(columns: columns, spacing: 10) {
                    ForEach(Scenery.allCases) { scene in
                        sceneryOption(scene)
                    }
                }
            }
        }
        .padding(22)
        .frame(width: 600)
        .background {
            LinearGradient(colors: [palette.canvas, palette.surface], startPoint: .topLeading, endPoint: .bottomTrailing)
                .ignoresSafeArea()
        }
        .tint(palette.accent)
    }

    private var preview: some View {
        ZStack(alignment: .leading) {
            LinearGradient(colors: palette.hero, startPoint: .topLeading, endPoint: .bottomTrailing)
            SceneryBackdrop(scene: scenery)
            VStack(alignment: .leading, spacing: 6) {
                Text("Sua Discoteca").font(.system(size: 28, weight: .bold)).tracking(-0.9)
                Text(scenery.title).font(.callout).foregroundStyle(.secondary)
            }
            .padding(.leading, 17)
        }
        .frame(height: 115)
        .clipShape(RoundedRectangle(cornerRadius: 17))
        .overlay(RoundedRectangle(cornerRadius: 17).strokeBorder(palette.border).allowsHitTesting(false))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Prévia de \(scenery.title)")
    }

    private func sceneryOption(_ scene: Scenery) -> some View {
        let selected = scenery == scene
        let shape = RoundedRectangle(cornerRadius: 12)
        return Button {
            scenery = scene
        } label: {
            VStack(alignment: .leading, spacing: 7) {
                SceneryArt(scene: scene, fill: false)
                    .frame(height: 32)
                    .frame(maxWidth: .infinity)
                    .background(palette.canvas, in: RoundedRectangle(cornerRadius: 7))
                HStack(spacing: 5) {
                    Text(scene.title).font(.caption.weight(selected ? .bold : .medium)).lineLimit(1)
                    Spacer(minLength: 0)
                    if selected {
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(palette.accent)
                            .accessibilityHidden(true)
                    }
                }
                .font(.caption2)
                .frame(minHeight: 15)
            }
            .padding(8)
            .background(selected ? palette.accentSoft : palette.surface, in: shape)
            .overlay(shape.strokeBorder(selected ? palette.accent : palette.border).allowsHitTesting(false))
            .contentShape(shape)
        }
        .buttonStyle(DiscotecaPressStyle())
        .accessibilityLabel(scene.title)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
