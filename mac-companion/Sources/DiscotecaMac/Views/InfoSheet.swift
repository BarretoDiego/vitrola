import DiscotecaCore
import SwiftUI

/// Metadados técnicos (gravadora, ISRC, tamanho…). Aparecem só quando pedidos pelo menu "Informações".
struct InfoSheet: View {
    let item: InfoItem
    let browser: LibraryBrowser
    @Environment(\.dismiss) private var dismiss
    @State private var labels: [String] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(title).font(.title2.weight(.semibold)).lineLimit(2).accessibilityAddTraits(.isHeader)
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 16, verticalSpacing: 7) {
                ForEach(rows, id: \.0) { row in
                    GridRow {
                        Text(row.0).foregroundStyle(.secondary).gridColumnAlignment(.trailing)
                        Text(row.1).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
            HStack {
                Spacer()
                Button("Fechar") { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(24)
        .frame(width: 440)
        .task(id: item.id) {
            switch item {
            case let .song(song):
                if let id = song.albumId { labels = (try? await browser.albumDetail(id))?.album.recordLabels ?? [] }
            case let .album(album):
                labels = album.recordLabels
                if labels.isEmpty { labels = (try? await browser.albumDetail(album.id))?.album.recordLabels ?? [] }
            }
        }
    }

    private var title: String {
        switch item {
        case let .song(song): song.title
        case let .album(album): album.name
        }
    }

    private var rows: [(String, String)] {
        var values: [(String, String?)]
        switch item {
        case let .song(song):
            values = [
                ("Artista", song.artist), ("Álbum", song.album), ("Ano", song.year.map(String.init)),
                ("Gênero", song.genre),
                ("Faixa", song.track.map { number in song.discNumber.map { "\(number) (disco \($0))" } ?? String(number) }),
                ("Duração", song.duration.map(formatDuration)),
                ("Formato", song.suffix?.uppercased()),
                ("Taxa de bits", song.bitRate.map { "\($0) kbps" }),
                ("Resolução", resolution(song)),
                ("Tamanho", downloadSizeText(song)),
                ("Gravadora", labels.isEmpty ? nil : labels.joined(separator: ", ")),
                ("ISRC", song.isrc?.joined(separator: ", ")),
            ]
        case let .album(album):
            values = [
                ("Artista", album.artist), ("Ano", album.year.map(String.init)), ("Gênero", album.genre),
                ("Faixas", album.songCount.map(String.init)),
                ("Duração", album.duration.map { formatTotalDuration($0) }),
                ("Gravadora", labels.isEmpty ? nil : labels.joined(separator: ", ")),
            ]
        }
        return values.compactMap { label, value in value.flatMap { $0.isEmpty ? nil : (label, $0) } }
    }

    private func resolution(_ song: Song) -> String? {
        switch (song.bitDepth, song.samplingRate) {
        case let (depth?, rate?) where depth > 0 && rate > 0: "\(depth) bits · \((Double(rate) / 1000).formatted()) kHz"
        case let (_, rate?) where rate > 0: "\((Double(rate) / 1000).formatted()) kHz"
        default: nil
        }
    }
}
