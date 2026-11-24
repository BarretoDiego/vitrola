import Foundation

func formatDuration(_ time: Double) -> String {
    guard time.isFinite, time >= 0, time < Double(Int.max) else { return "0:00" }
    let total = Int(time)
    if total >= 3600 { return String(format: "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60) }
    return String(format: "%d:%02d", total / 60, total % 60)
}

/// "42 min" ou "1 h 12 min", para cabeçalhos de álbum.
func formatTotalDuration(_ seconds: Double) -> String {
    guard seconds.isFinite, seconds > 0 else { return "" }
    let minutes = Int((seconds / 60).rounded())
    return minutes >= 60 ? "\(minutes / 60) h \(minutes % 60) min" : "\(max(1, minutes)) min"
}
