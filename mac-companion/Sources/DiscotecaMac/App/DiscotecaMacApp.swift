import AppKit
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let server = NavidromeHost()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        if let url = Bundle.main.url(forResource: "Discoteca", withExtension: "icns"),
           let image = NSImage(contentsOf: url) {
            NSApp.applicationIconImage = image
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationWillTerminate(_ notification: Notification) {
        server.stop()
    }
}

@main
struct DiscotecaMacApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var library = LibraryStore()
    @AppStorage("discoteca.appearance") private var appearance = DiscotecaAppearance.system

    var body: some Scene {
        Window("Discoteca", id: "library") {
            ContentView(library: library, server: delegate.server)
                .frame(minWidth: 760, minHeight: 500)
                .preferredColorScheme(appearance.colorScheme)
                .task { await library.restore() }
        }
        .defaultSize(width: 1120, height: 760)
        .windowStyle(.hiddenTitleBar)
        .commands {
            CommandMenu("Reprodução") {
                Button(library.isPlaying ? "Pausar" : "Reproduzir") { library.togglePlayback() }
                    .keyboardShortcut(.space, modifiers: [])
                    .disabled(library.current == nil)
                Button("Faixa anterior") { library.previous() }
                    .keyboardShortcut(.leftArrow, modifiers: [.command])
                    .disabled(!library.hasPrevious)
                Button("Próxima faixa") { library.next() }
                    .keyboardShortcut(.rightArrow, modifiers: [.command])
                    .disabled(!library.hasNext)
            }
        }
        Settings {
            AppearanceSettingsView()
                .preferredColorScheme(appearance.colorScheme)
        }
        .windowResizability(.contentSize)
    }
}
