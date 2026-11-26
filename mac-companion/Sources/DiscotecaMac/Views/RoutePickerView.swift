import AVKit
import SwiftUI

/// Seletor nativo de saída de áudio / AirPlay (`AVRoutePickerView`).
struct RoutePickerView: NSViewRepresentable {
    var activeTintColor: NSColor = .controlAccentColor
    var foregroundColor: NSColor = .secondaryLabelColor

    func makeNSView(context: Context) -> AVRoutePickerView {
        let picker = AVRoutePickerView()
        picker.isRoutePickerButtonBordered = false
        applyColors(to: picker)
        return picker
    }

    func updateNSView(_ nsView: AVRoutePickerView, context: Context) {
        applyColors(to: nsView)
    }

    private func applyColors(to picker: AVRoutePickerView) {
        picker.setRoutePickerButtonColor(foregroundColor, for: .normal)
        picker.setRoutePickerButtonColor(activeTintColor, for: .normalHighlighted)
        picker.setRoutePickerButtonColor(activeTintColor, for: .active)
        picker.setRoutePickerButtonColor(activeTintColor, for: .activeHighlighted)
    }
}
