import DiscotecaCore
import SwiftUI

/// Medidas da barra lateral num único lugar: busca, itens, seleção e cabeçalhos usam as mesmas.
enum SidebarMetrics {
    /// Altura de uma linha (busca e itens).
    static let rowHeight: CGFloat = 32
    /// Raio de canto da busca, da pílula de seleção e do cartão.
    static let corner: CGFloat = 8
    /// Recuo horizontal da coluna; busca, itens e rodapé alinham nele.
    static let inset: CGFloat = 12
    /// Recuo interno de ícone/texto dentro de uma linha.
    static let rowPadding: CGFloat = 10
    static let iconWidth: CGFloat = 22
    static let iconSpacing: CGFloat = 9
    static let rowGap: CGFloat = 2
    /// Respiro abaixo dos botões de janela e entre a busca e o primeiro item.
    static let topInset: CGFloat = 14
    static let searchGap: CGFloat = 12
    static let sectionGap: CGFloat = 16
    static let headerHeight: CGFloat = 22
}

/// Barra lateral no estilo Apple Music: material translúcido tingido pela paleta, pílula roxa na seleção,
/// ícones com largura fixa e as playlists do servidor (sem as de podcast).
struct SidebarView: View {
    let library: LibraryStore
    let browser: LibraryBrowser
    @Bindable var navigator: Navigator
    let openConnection: () -> Void

    @FocusState private var searchFocused: Bool
    @Environment(\.colorScheme) private var scheme

    private var palette: DiscotecaPalette { DiscotecaPalette(scheme: scheme) }

    private var openedPlaylist: Playlist? {
        guard navigator.displayed == .playlists, case let .playlist(playlist)? = navigator.path(for: .playlists).last else { return nil }
        return playlist
    }

    var body: some View {
        VStack(spacing: 0) {
            searchField
                .padding(.horizontal, SidebarMetrics.inset)
                .padding(.top, SidebarMetrics.topInset)
                .padding(.bottom, SidebarMetrics.searchGap)
            ScrollView {
                VStack(alignment: .leading, spacing: SidebarMetrics.rowGap) {
                    if !library.pins.isEmpty {
                        section("Fixados")
                        ForEach(library.pins) { pin in
                            SidebarRow(
                                title: pin.title,
                                icon: pinIcon(pin.kind),
                                selected: false
                            ) {
                                navigator.openPin(pin)
                            }
                            .contextMenu {
                                Button("Desafixar", systemImage: "pin.slash") {
                                    library.removePin(pin)
                                }
                            }
                        }
                    }
                    row("Ouvir agora", icon: "play.circle", item: .listenNow)
                    row("Rádios", icon: "dot.radiowaves.left.and.right", item: .radios)
                    section("Biblioteca")
                    row("Favoritas", icon: "heart", item: .favorites)
                    row("Artistas", icon: "music.mic", item: .artists)
                    row("Álbuns", icon: "square.stack", item: .albums)
                    row("Músicas", icon: "music.note", item: .songs)
                    HStack {
                        section("Playlists")
                        Spacer(minLength: 0)
                        Button {
                            navigator.playlistSheet = .create(initialSongs: [])
                        } label: {
                            Image(systemName: "plus")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(.secondary)
                                .padding(.top, SidebarMetrics.sectionGap)
                                .padding(.trailing, 4)
                        }
                        .buttonStyle(.plain)
                        .disabled(!library.isOnline)
                        .help("Nova playlist")
                    }
                    if !browser.playlists.isEmpty {
                        ForEach(browser.playlists) { playlist in
                            SidebarRow(title: playlist.name, icon: "music.note.list",
                                       selected: openedPlaylist?.id == playlist.id) {
                                navigator.openPlaylist(playlist)
                            }
                            .contextMenu {
                                PlaylistMenu(library: library, browser: browser, navigator: navigator, playlist: playlist)
                            }
                        }
                    } else {
                        row("Todas as playlists", icon: "music.note.list", item: .playlists)
                    }
                    section("Podcasts e downloads")
                    row("Podcasts", icon: "mic", item: .podcasts)
                    row("Downloads", icon: "arrow.down.circle", item: .downloads)
                }
                .padding(.horizontal, SidebarMetrics.inset)
                .padding(.bottom, 8)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background {
            // O material do sistema continua por baixo; a paleta entra como tinta por cima.
            LinearGradient(colors: [palette.canvas.opacity(scheme == .dark ? 0.62 : 0.5),
                                    palette.surface.opacity(scheme == .dark ? 0.5 : 0.35)],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { connectionCard }
        .onChange(of: navigator.searchText) { _, _ in navigator.searchTouched = true }
        .onChange(of: navigator.focusSearch) { _, wanted in
            if wanted { navigator.searchTouched = true; searchFocused = true; navigator.focusSearch = false }
        }
    }

    /// Campo de busca com as mesmas medidas dos itens (altura, raio, recuo do ícone e do texto).
    private var searchField: some View {
        let shape = RoundedRectangle(cornerRadius: SidebarMetrics.corner, style: .continuous)
        return HStack(spacing: SidebarMetrics.iconSpacing) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(searchFocused ? palette.accent : .secondary)
                .frame(width: SidebarMetrics.iconWidth)
            TextField("Buscar", text: $navigator.searchText)
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .focused($searchFocused)
                .onExitCommand {
                    navigator.searchText = ""
                    searchFocused = false
                }
                .accessibilityLabel("Buscar na biblioteca")
            if !navigator.searchText.isEmpty {
                Button { navigator.searchText = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Limpar busca")
            }
        }
        .padding(.horizontal, SidebarMetrics.rowPadding)
        .frame(height: SidebarMetrics.rowHeight)
        .background(Color.primary.opacity(scheme == .dark ? 0.09 : 0.06), in: shape)
        .overlay(shape.strokeBorder(searchFocused ? palette.accent : Color.primary.opacity(0.08), lineWidth: searchFocused ? 1.5 : 1))
        .contentShape(shape)
        .onTapGesture { navigator.searchTouched = true; searchFocused = true }
        // O AppKit entrega o foco inicial ao primeiro campo de texto da janela; com a busca
        // focada, a barra de espaço digitava em vez de tocar/pausar. Só foca quando pedido.
        .task {
            try? await Task.sleep(for: .milliseconds(80))
            if !navigator.searchTouched { searchFocused = false }
        }
    }

    private func pinIcon(_ kind: PinnedItem.Kind) -> String {
        switch kind {
        case .album: "square.stack"
        case .artist: "music.mic"
        case .playlist: "music.note.list"
        }
    }

    private func row(_ title: String, icon: String, item: SidebarItem) -> some View {
        SidebarRow(title: title, icon: icon, selected: navigator.selection == item && openedPlaylist == nil) {
            navigator.select(item)
        }
    }

    private func section(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(.secondary)
            .padding(.leading, SidebarMetrics.rowPadding)
            .frame(height: SidebarMetrics.headerHeight, alignment: .bottomLeading)
            .padding(.top, SidebarMetrics.sectionGap)
            .accessibilityAddTraits(.isHeader)
    }

    /// Cartão de conexão: abre os Ajustes na aba Conexão e oferece reconexão em 1 clique quando offline.
    private var connectionCard: some View {
        let fullHost = library.connection?.server.host()
        let host = fullHost?.split(separator: ".").first.map(String.init)
        let opening = library.connection == nil && library.isLoading
        let reconnecting = library.connection != nil && !library.isOnline && (library.isReconnecting || library.isLoading)
        let state = opening ? "Abrindo…" : library.connection == nil ? "Sem conexão" : library.isOnline ? "Conectada" : (reconnecting ? "Reconectando…" : "Offline")
        let dot: Color = library.connection == nil ? .secondary : library.isOnline ? palette.online : .orange
        let cardShape = RoundedRectangle(cornerRadius: SidebarMetrics.corner + 2, style: .continuous)
        return HStack(spacing: 6) {
            Button(action: openConnection) {
                HStack(spacing: 9) {
                    Image(systemName: library.connection == nil ? "externaldrive.badge.plus" : "externaldrive.fill")
                        .font(.system(size: 14))
                        .foregroundStyle(palette.accent)
                        .frame(width: 28, height: 28)
                        .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(library.connection == nil ? "Biblioteca" : (host ?? "Homelab"))
                            .font(.system(size: 12, weight: .semibold))
                            .lineLimit(1)
                            .truncationMode(.middle)
                        HStack(spacing: 5) {
                            Circle().fill(dot).frame(width: 6, height: 6).accessibilityHidden(true)
                            Text(state).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(fullHost.map { "Abrir ajustes de conexão (\($0))" } ?? "Abrir os ajustes de conexão")
            .accessibilityLabel(library.connection == nil ? "Conectar biblioteca" : "Biblioteca \(host ?? "")")
            .accessibilityValue(state)

            if library.connection != nil && !library.isOnline {
                Button {
                    Task { await library.reconnectIfNeeded(silent: false) }
                } label: {
                    Group {
                        if reconnecting {
                            ProgressView().controlSize(.mini)
                        } else {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(palette.accent)
                        }
                    }
                    .frame(width: 24, height: 24)
                    .background(palette.accentSoft, in: Circle())
                }
                .buttonStyle(.plain)
                .disabled(reconnecting)
                .help("Reconectar à biblioteca agora")
                .accessibilityLabel("Reconectar à biblioteca")
            } else {
                Button(action: openConnection) {
                    Image(systemName: "gearshape")
                        .font(.system(size: 11))
                        .foregroundStyle(.tertiary)
                        .frame(width: 20, height: 20)
                }
                .buttonStyle(.plain)
                .help("Abrir os ajustes de conexão")
                .accessibilityHidden(true)
            }
        }
        .padding(9)
        .background(.quaternary.opacity(0.5), in: cardShape)
        .padding(.horizontal, SidebarMetrics.inset).padding(.bottom, 12).padding(.top, 8)
    }
}

private struct SidebarRow: View {
    let title: String
    let icon: String
    let selected: Bool
    let action: () -> Void

    @State private var hovered = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let palette = DiscotecaPalette(scheme: scheme)
        let shape = RoundedRectangle(cornerRadius: SidebarMetrics.corner, style: .continuous)
        Button(action: action) {
            HStack(spacing: SidebarMetrics.iconSpacing) {
                Image(systemName: icon)
                    .symbolVariant(selected ? .fill : .none)
                    .font(.system(size: 14, weight: .medium))
                    .frame(width: SidebarMetrics.iconWidth, height: SidebarMetrics.iconWidth)
                    .foregroundStyle(selected ? Color.white : palette.accent)
                Text(title)
                    .font(.system(size: 13, weight: selected ? .semibold : .regular))
                    .foregroundStyle(selected ? Color.white : Color.primary)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, SidebarMetrics.rowPadding)
            .frame(maxWidth: .infinity, minHeight: SidebarMetrics.rowHeight, maxHeight: SidebarMetrics.rowHeight)
            .background {
                if selected {
                    shape.fill(LinearGradient(colors: palette.control, startPoint: .top, endPoint: .bottom))
                } else if hovered {
                    shape.fill(Color.primary.opacity(0.07))
                }
            }
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
