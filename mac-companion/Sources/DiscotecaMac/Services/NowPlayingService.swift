import AppKit
import CoreAudio
import DiscotecaCore
import Foundation
import MediaPlayer

struct AudioOutputDeviceInfo: Sendable {
    let name: String?
    let sampleRateHz: Double?
}

enum AudioOutputInspector {
    static func currentDevice() -> AudioOutputDeviceInfo {
        var deviceID = AudioDeviceID(kAudioObjectUnknown)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let status = AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &deviceID)
        guard status == noErr, deviceID != kAudioObjectUnknown else {
            return AudioOutputDeviceInfo(name: nil, sampleRateHz: nil)
        }

        var nameAddress = AudioObjectPropertyAddress(
            mSelector: kAudioObjectPropertyName,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var nameRef: Unmanaged<CFString>?
        var nameSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let nameStatus = AudioObjectGetPropertyData(deviceID, &nameAddress, 0, nil, &nameSize, &nameRef)
        let deviceName: String? = (nameStatus == noErr) ? (nameRef?.takeRetainedValue() as String?) : nil

        var rateAddress = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyNominalSampleRate,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var rate: Float64 = 0
        var rateSize = UInt32(MemoryLayout<Float64>.size)
        let rateStatus = AudioObjectGetPropertyData(deviceID, &rateAddress, 0, nil, &rateSize, &rate)
        let sampleRate: Double? = (rateStatus == noErr && rate > 0) ? rate : nil

        return AudioOutputDeviceInfo(name: deviceName, sampleRateHz: sampleRate)
    }
}

/// Integração nativa com `MPNowPlayingInfoCenter` e `MPRemoteCommandCenter` (teclas de mídia e Central de Controle).
@MainActor
final class NowPlayingService {
    struct Handlers {
        var play: @MainActor () -> Void
        var pause: @MainActor () -> Void
        var togglePlayPause: @MainActor () -> Void
        var next: @MainActor () -> Void
        var previous: @MainActor () -> Void
        var seek: @MainActor (Double) -> Void
        var seekRelative: @MainActor (Double) -> Void
        var setShuffle: @MainActor (Bool) -> Void
        var setRepeat: @MainActor (RepeatMode) -> Void
        var toggleLike: @MainActor () -> Void
    }

    private var handlers: Handlers?
    private var installed = false
    private var commandTokens: [(MPRemoteCommand, Any)] = []

    func configure(handlers: Handlers) {
        self.handlers = handlers
        guard !installed else { return }
        installed = true

        let center = MPRemoteCommandCenter.shared()

        addTarget(center.playCommand) { [weak self] _ in
            Task { @MainActor in self?.handlers?.play() }
            return .success
        }
        addTarget(center.pauseCommand) { [weak self] _ in
            Task { @MainActor in self?.handlers?.pause() }
            return .success
        }
        addTarget(center.togglePlayPauseCommand) { [weak self] _ in
            Task { @MainActor in self?.handlers?.togglePlayPause() }
            return .success
        }
        addTarget(center.nextTrackCommand) { [weak self] _ in
            Task { @MainActor in self?.handlers?.next() }
            return .success
        }
        addTarget(center.previousTrackCommand) { [weak self] _ in
            Task { @MainActor in self?.handlers?.previous() }
            return .success
        }
        addTarget(center.changePlaybackPositionCommand) { [weak self] event in
            guard let positionEvent = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            let target = positionEvent.positionTime
            Task { @MainActor in self?.handlers?.seek(target) }
            return .success
        }
        addTarget(center.changeShuffleModeCommand) { [weak self] event in
            guard let shuffleEvent = event as? MPChangeShuffleModeCommandEvent else { return .commandFailed }
            let enabled = shuffleEvent.shuffleType != .off
            Task { @MainActor in self?.handlers?.setShuffle(enabled) }
            return .success
        }
        addTarget(center.changeRepeatModeCommand) { [weak self] event in
            guard let repeatEvent = event as? MPChangeRepeatModeCommandEvent else { return .commandFailed }
            let mode: RepeatMode = switch repeatEvent.repeatType {
            case .off: .off
            case .one: .one
            case .all: .all
            @unknown default: .off
            }
            Task { @MainActor in self?.handlers?.setRepeat(mode) }
            return .success
        }
        addTarget(center.likeCommand) { [weak self] _ in
            Task { @MainActor in self?.handlers?.toggleLike() }
            return .success
        }
        center.skipForwardCommand.preferredIntervals = [15]
        addTarget(center.skipForwardCommand) { [weak self] event in
            let interval = (event as? MPSkipIntervalCommandEvent)?.interval ?? 15
            Task { @MainActor in self?.handlers?.seekRelative(interval) }
            return .success
        }
        center.skipBackwardCommand.preferredIntervals = [15]
        addTarget(center.skipBackwardCommand) { [weak self] event in
            let interval = (event as? MPSkipIntervalCommandEvent)?.interval ?? 15
            Task { @MainActor in self?.handlers?.seekRelative(-interval) }
            return .success
        }
    }

    private func addTarget(_ command: MPRemoteCommand, handler: @escaping @Sendable (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus) {
        let token = command.addTarget(handler: handler)
        commandTokens.append((command, token))
    }

    func update(
        song: Song?,
        artwork: NSImage?,
        elapsed: Double,
        duration: Double,
        isPlaying: Bool,
        isPodcast: Bool,
        isRadio: Bool = false,
        playbackRate: Float = 1.0,
        hasNext: Bool,
        hasPrevious: Bool,
        shuffle: Bool,
        repeatMode: RepeatMode,
        isStarred: Bool
    ) {
        let infoCenter = MPNowPlayingInfoCenter.default()
        let commands = MPRemoteCommandCenter.shared()

        guard let song else {
            infoCenter.nowPlayingInfo = nil
            infoCenter.playbackState = .stopped
            commands.playCommand.isEnabled = false
            commands.pauseCommand.isEnabled = false
            commands.togglePlayPauseCommand.isEnabled = false
            commands.nextTrackCommand.isEnabled = false
            commands.previousTrackCommand.isEnabled = false
            commands.changePlaybackPositionCommand.isEnabled = false
            commands.changeShuffleModeCommand.isEnabled = false
            commands.changeRepeatModeCommand.isEnabled = false
            commands.likeCommand.isEnabled = false
            commands.skipForwardCommand.isEnabled = false
            commands.skipBackwardCommand.isEnabled = false
            return
        }

        var info: [String: Any] = [
            MPMediaItemPropertyTitle: song.title,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: isRadio ? 0 : max(0, elapsed),
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? Double(playbackRate) : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: Double(playbackRate),
            MPNowPlayingInfoPropertyIsLiveStream: isRadio,
        ]
        if let artist = song.displayArtist ?? song.artist, !artist.isEmpty {
            info[MPMediaItemPropertyArtist] = artist
        }
        if let album = song.album, !album.isEmpty {
            info[MPMediaItemPropertyAlbumTitle] = album
        }
        if !isRadio, duration > 0 && duration.isFinite {
            info[MPMediaItemPropertyPlaybackDuration] = duration
        }
        if let artwork, let cgImage = artwork.cgImage(forProposedRect: nil, context: nil, hints: nil) {
            let bounds = NSSize(width: cgImage.width, height: cgImage.height)
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: bounds) { _ in
                NSImage(cgImage: cgImage, size: bounds)
            }
        }

        infoCenter.nowPlayingInfo = info
        infoCenter.playbackState = isPlaying ? .playing : .paused

        let isStandardMusic = !isPodcast && !isRadio
        commands.playCommand.isEnabled = true
        commands.pauseCommand.isEnabled = true
        commands.togglePlayPauseCommand.isEnabled = true
        commands.changePlaybackPositionCommand.isEnabled = !isRadio && duration > 0
        commands.nextTrackCommand.isEnabled = isStandardMusic && hasNext
        commands.previousTrackCommand.isEnabled = isStandardMusic && hasPrevious
        commands.skipForwardCommand.isEnabled = isPodcast
        commands.skipBackwardCommand.isEnabled = isPodcast
        commands.changeShuffleModeCommand.isEnabled = isStandardMusic
        commands.changeShuffleModeCommand.currentShuffleType = shuffle ? .items : .off
        commands.changeRepeatModeCommand.isEnabled = isStandardMusic
        commands.changeRepeatModeCommand.currentRepeatType = switch repeatMode {
        case .off: .off
        case .one: .one
        case .all: .all
        }
        commands.likeCommand.isEnabled = isStandardMusic
        commands.likeCommand.isActive = isStarred
    }
}
