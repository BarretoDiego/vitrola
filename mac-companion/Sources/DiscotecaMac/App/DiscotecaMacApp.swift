import AppKit
import DiscotecaCore
import SwiftUI

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let server = NavidromeHost()
    var onWillTerminate: (@MainActor () -> Void)?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        if let url = Bundle.main.url(forResource: "Discoteca", withExtension: "icns"),
           let image = NSImage(contentsOf: url) {
            NSApp.applicationIconImage = image
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationWillTerminate(_ notification: Notification) {
        onWillTerminate?()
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
    @Environment(\.openWindow) private var openWindow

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
                .task {
                    delegate.onWillTerminate = { library.flushPersistenceSync() }
                    await library.restore()
                }
        }
        .defaultSize(width: 1180, height: 780)
        .commands {
            CommandGroup(after: .textEditing) {
                Button("Buscar") { navigator.focusSearch = true }
                    .keyboardShortcut("f", modifiers: .command)
                Button("Filtrar lista atual") { navigator.toggleQuickFilter() }
                    .keyboardShortcut("f", modifiers: [.command, .option])
                    .disabled(!navigator.supportsQuickFilter)
            }
            CommandMenu("Reprodução") {
                Button(library.isPlaying ? "Pausar" : "Reproduzir") { library.togglePlayback() }
                    .keyboardShortcut(.space, modifiers: [])
                    .disabled(library.current == nil)
                Button("Faixa anterior") { library.previous() }
                    .keyboardShortcut(.leftArrow, modifiers: [.command])
                    .disabled(!library.hasPrevious)
                Button("Próxima faixa") { library.next(manual: true) }
                    .keyboardShortcut(.rightArrow, modifiers: [.command])
                    .disabled(!library.hasNext)
                Divider()
                Button(library.shuffle ? "Desativar aleatório" : "Ativar aleatório") { library.toggleShuffle() }
                    .keyboardShortcut("s", modifiers: [.command])
                    .disabled(library.isPodcast)
                Button(library.repeatMode.label) { library.cycleRepeatMode() }
                    .keyboardShortcut("r", modifiers: [.command])
                    .disabled(library.isPodcast)
                Divider()
                Button("Aumentar volume") { library.adjustVolume(by: 0.05) }
                    .keyboardShortcut(.upArrow, modifiers: [.command])
                Button("Diminuir volume") { library.adjustVolume(by: -0.05) }
                    .keyboardShortcut(.downArrow, modifiers: [.command])
                Divider()
                Button(likeMenuTitle) { toggleLikeShortcut() }
                    .keyboardShortcut("l", modifiers: [.command, .shift])
                    .disabled(likeTargetSongs.isEmpty || !library.isOnline)
                Button("Mostrar faixa atual") {
                    if let song = library.current { navigator.revealCurrentTrack(song) }
                }
                .keyboardShortcut("l", modifiers: [.command])
                .disabled(library.current == nil || library.isPodcast)
                Button("Informações") { showInfoShortcut() }
                    .keyboardShortcut("i", modifiers: [.command])
                    .disabled(infoTargetSong == nil)
            }
            CommandMenu("Visualizar") {
                Button(navigator.isFullScreenPlayer ? "Sair de Tocando agora" : "Tocando agora (Tela cheia)") {
                    navigator.isFullScreenPlayer.toggle()
                }
                .keyboardShortcut("f", modifiers: [.command, .shift])
                .disabled(library.current == nil)
                Button("MiniPlayer") {
                    openWindow(id: "miniplayer")
                }
                .keyboardShortcut("m", modifiers: [.command, .option])
                Divider()
                Button(navigator.panel == .lyrics ? "Ocultar letras" : "Mostrar letras") {
                    navigator.panel = navigator.panel == .lyrics ? nil : .lyrics
                }
                .keyboardShortcut("l", modifiers: [.command, .option])
                .disabled(library.current == nil || library.isPodcast)
                Button(navigator.panel == .queue ? "Ocultar fila" : "Mostrar fila") {
                    navigator.panel = navigator.panel == .queue ? nil : .queue
                }
                .keyboardShortcut("u", modifiers: [.command, .option])
                Divider()
                Button("Atualizar biblioteca") { navigator.requestRefresh() }
                    .keyboardShortcut("r", modifiers: [.command, .shift])
                    .disabled(library.connection == nil || library.isLoading)
            }
            CommandMenu("Ir para") {
                ForEach(Array(destinations.enumerated()), id: \.offset) { index, item in
                    Button(item.title) { navigator.select(item.item) }
                        .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command)
                }
            }
        }
        Window("MiniPlayer", id: "miniplayer") {
            MiniPlayerWindow(library: library, navigator: navigator)
                .preferredColorScheme(appearance.colorScheme)
        }
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentSize)

        Settings {
            SettingsView(library: library, server: delegate.server, router: settings)
                .preferredColorScheme(appearance.colorScheme)
        }
        .windowResizability(.contentSize)
    }

    private var likeTargetSongs: [Song] {
        let selected = navigator.selectedSongs.filter { !$0.id.hasPrefix("podcast/") }
        if !selected.isEmpty { return selected }
        if let current = library.current, !library.isPodcast { return [current] }
        return []
    }

    private var likeMenuTitle: String {
        let targets = likeTargetSongs
        guard !targets.isEmpty else { return "Curtir" }
        let allStarred = targets.allSatisfy { library.isStarred($0) }
        if targets.count == 1 {
            return allStarred ? "Remover curtida" : "Curtir"
        }
        return allStarred ? "Remover curtida de \(targets.count) faixas" : "Curtir \(targets.count) faixas"
    }

    private func toggleLikeShortcut() {
        let targets = likeTargetSongs
        guard !targets.isEmpty else { return }
        let allStarred = targets.allSatisfy { library.isStarred($0) }
        library.setStarred(!allStarred, for: targets)
    }

    private var infoTargetSong: Song? {
        navigator.selectedSongs.first ?? library.current
    }

    private func showInfoShortcut() {
        guard let song = infoTargetSong else { return }
        navigator.info = .song(song)
    }

    private var destinations: [(title: String, item: SidebarItem)] {
        [("Ouvir agora", .listenNow), ("Artistas", .artists), ("Álbuns", .albums), ("Músicas", .songs),
         ("Playlists", .playlists), ("Podcasts", .podcasts), ("Downloads", .downloads)]
    }
}
