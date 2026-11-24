import AppKit
import SwiftUI

enum Scenery: String, CaseIterable, Identifiable {
    case horizonte, aurora, atlantico, metropole, jardim, cobre, sintonia, orbita
    var id: Self { self }

    var title: String {
        switch self {
        case .horizonte: "Horizonte Rosa"
        case .aurora: "Aurora Polar"
        case .atlantico: "Atlântico"
        case .metropole: "Metrópole"
        case .jardim: "Jardim Lunar"
        case .cobre: "Deserto de Cobre"
        case .sintonia: "Sintonia FM"
        case .orbita: "Órbita"
        }
    }
}

struct SceneryArt: View {
    let scene: Scenery
    let fill: Bool

    private static let images: [Scenery: NSImage] = Dictionary(uniqueKeysWithValues: Scenery.allCases.compactMap { scene in
        guard let url = Bundle.main.url(forResource: scene.rawValue, withExtension: "png", subdirectory: "scenery"),
              let image = NSImage(contentsOf: url) else { return nil }
        return (scene, image)
    })

    var body: some View {
        GeometryReader { proxy in
            if let image = Self.images[scene] {
                Image(nsImage: image)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: fill ? .fill : .fit)
                    .frame(width: proxy.size.width, height: proxy.size.height, alignment: .bottomTrailing)
            }
        }
        .clipped()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

struct SceneryBackdrop: View {
    let scene: Scenery

    var body: some View {
        GeometryReader { layout in
            let width = min(layout.size.width, min(1120, layout.size.height * 5.1))
            SceneryArt(scene: scene, fill: false)
                .frame(width: width, height: width / 4)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
                .mask {
                    LinearGradient(stops: [
                        .init(color: .clear, location: 0.10),
                        .init(color: .black.opacity(0.28), location: 0.30),
                        .init(color: .black, location: 0.65),
                    ], startPoint: .leading, endPoint: .trailing)
                }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
