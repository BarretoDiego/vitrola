import Foundation
import Observation

enum SleepTimerOption: Equatable, Hashable, Sendable {
    case off
    case minutes(Int)
    case endOfTrack

    var label: String {
        switch self {
        case .off: "Desativado"
        case let .minutes(min): "\(min) min"
        case .endOfTrack: "Fim da faixa atual"
        }
    }

    static let presets: [SleepTimerOption] = [
        .off, .minutes(15), .minutes(30), .minutes(45), .minutes(60), .endOfTrack,
    ]
}

/// Timer de sono (15/30/45/60 min ou fim da faixa atual) com fade-out linear nos últimos 5s antes de pausar.
@MainActor
@Observable
final class SleepTimer {
    private(set) var option: SleepTimerOption = .off
    private(set) var remainingSeconds: TimeInterval?
    /// Fator multiplicador de volume (`0.0...1.0`) aplicado durante o fade-out dos últimos 5s.
    private(set) var fadeMultiplier: Float = 1.0

    var isActive: Bool { option != .off }
    var isEndOfTrack: Bool { option == .endOfTrack }

    @ObservationIgnored private var tickTask: Task<Void, Never>?
    @ObservationIgnored private var deadline: Date?

    func set(
        _ newOption: SleepTimerOption,
        onFadeUpdate: @escaping @MainActor (Float) -> Void,
        onExpire: @escaping @MainActor () -> Void
    ) {
        cancel(resetFade: onFadeUpdate)
        option = newOption
        switch newOption {
        case .off:
            break
        case .endOfTrack:
            remainingSeconds = nil
        case let .minutes(minutes):
            let total = TimeInterval(max(1, minutes) * 60)
            let end = Date().addingTimeInterval(total)
            deadline = end
            remainingSeconds = total
            tickTask = Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(250))
                    guard !Task.isCancelled, let self, let target = self.deadline else { return }
                    let left = target.timeIntervalSinceNow
                    if left <= 0 {
                        self.option = .off
                        self.deadline = nil
                        self.remainingSeconds = nil
                        self.fadeMultiplier = 1.0
                        onExpire()
                        onFadeUpdate(1.0)
                        return
                    }
                    self.remainingSeconds = left
                    let fade: Float = left <= 5.0 ? Float(max(0.0, min(1.0, left / 5.0))) : 1.0
                    if abs(fade - self.fadeMultiplier) > 0.01 {
                        self.fadeMultiplier = fade
                        onFadeUpdate(fade)
                    }
                }
            }
        }
    }

    func consumeEndOfTrack() -> Bool {
        guard option == .endOfTrack else { return false }
        option = .off
        remainingSeconds = nil
        fadeMultiplier = 1.0
        return true
    }

    func cancel(resetFade: (@MainActor (Float) -> Void)? = nil) {
        tickTask?.cancel()
        tickTask = nil
        deadline = nil
        option = .off
        remainingSeconds = nil
        fadeMultiplier = 1.0
        resetFade?(1.0)
    }

    var formattedRemaining: String? {
        if option == .endOfTrack { return "Fim da faixa" }
        guard let remainingSeconds else { return nil }
        let total = max(0, Int(remainingSeconds.rounded(.up)))
        let minutes = total / 60
        let seconds = total % 60
        return String(format: "%d:%02d", minutes, seconds)
    }
}
