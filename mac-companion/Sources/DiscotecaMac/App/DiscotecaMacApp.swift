import AppKit
import DiscotecaCore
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
    @State private var library: LibraryStore
    @State private var browser: LibraryBrowser
    @State private var navigator = Navigator()
    @State private var settings = SettingsRouter()
    @AppStorage("discoteca.appearance") private var appearance = DiscotecaAppearance.system

    init() {
        let library = LibraryStore()
        _library = State(initialValue: library)
        _browser = State(initialValue: LibraryBrowser(library: library))
    }

    var body: some Scene {
        Window("Discoteca", id: "library") {
            ContentView(library: library, browser: browser, navigator: navigator, settings: settings)
                .frame(minWidth: 900, minHeight: 560)
                .preferredColorScheme(appearance.colorScheme)
                .task { await library.restore() }
        }
        .defaultSize(width: 1180, height: 780)
        .commands {
            CommandGroup(after: .textEditing) {
                Button("Buscar") { navigator.focusSearch = true }
                    .keyboardShortcut("f", modifiers: .command)
            }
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
            CommandMenu("Ir para") {
                ForEach(Array(destinations.enumerated()), id: \.offset) { index, item in
                    Button(item.title) { navigator.select(item.item) }
                        .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command)
                }
            }
        }
        Settings {
            SettingsView(library: library, server: delegate.server, router: settings)
                .preferredColorScheme(appearance.colorScheme)
        }
        .windowResizability(.contentSize)
    }

    private var destinations: [(title: String, item: SidebarItem)] {
        [("Ouvir agora", .listenNow), ("Artistas", .artists), ("Álbuns", .albums), ("Músicas", .songs),
         ("Playlists", .playlists), ("Podcasts", .podcasts), ("Downloads", .downloads)]
    }
}
