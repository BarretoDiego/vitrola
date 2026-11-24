import DiscotecaCore
import Foundation

private func formatDownloadSize(_ bytes: Int64, estimated: Bool, partial: Bool = false) -> String {
    let (unit, scale): (String, Double) = bytes >= 1_000_000_000 ? ("GB", 1e9)
        : bytes >= 1_000_000 ? ("MB", 1e6) : ("KB", 1e3)
    let amount = (Double(bytes) / scale).formatted(.number.locale(Locale(identifier: "pt_BR")).precision(.fractionLength(0...1)))
    return (estimated ? "≈ " : "") + amount + " " + unit + (partial ? " (parcial)" : "")
}

func downloadSizeText(_ bytes: Int64?, estimated: Bool = false, partial: Bool = false) -> String? {
    guard let bytes, bytes > 0 else { return nil }
    return formatDownloadSize(bytes, estimated: estimated, partial: partial)
}

private func songDownloadSize(_ song: Song) -> (bytes: Int64, estimated: Bool)? {
    if let size = song.size, size > 0 { return (size, false) }
    guard let duration = song.duration, let bitRate = song.bitRate, bitRate > 0 else { return nil }
    let bytes = (duration * Double(bitRate) * 125).rounded()
    guard bytes.isFinite, bytes > 0, bytes < Double(Int64.max) else { return nil }
    return (Int64(bytes), true)
}

func downloadSizeText(_ song: Song) -> String? {
    guard let size = songDownloadSize(song) else { return nil }
    return formatDownloadSize(size.bytes, estimated: size.estimated)
}

func downloadSizeText(_ songs: [Song]) -> String? {
    let sizes = songs.compactMap(songDownloadSize)
    var total: Int64 = 0
    for size in sizes {
        let (sum, overflow) = total.addingReportingOverflow(size.bytes)
        guard !overflow else { return nil }
        total = sum
    }
    return downloadSizeText(total, estimated: sizes.contains { $0.estimated }, partial: sizes.count < songs.count)
}
