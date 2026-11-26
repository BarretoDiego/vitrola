import Foundation
import Testing
@testable import DiscotecaCore

@Suite struct SignalPathTests {
    @Test func hiResFlacWithoutDSPOrResamplingIsBitPerfect() {
        let song = Song(
            id: "s1",
            title: "So What",
            suffix: "flac",
            bitRate: 3012,
            bitDepth: 24,
            samplingRate: 96_000,
            channelCount: 2
        )
        let path = SignalPathBuilder.build(SignalPathInput(
            song: song,
            isOffline: false,
            outputDeviceName: "USB DAC",
            outputSampleRateHz: 96_000
        ))

        #expect(path.tier == .bitPerfect)
        #expect(path.badgeLabel == "FLAC 24/96")
        #expect(path.nodes.count == 4)
        #expect(path.nodes.map(\.stage) == [.source, .transport, .processing, .output])
        #expect(path.nodes.allSatisfy { $0.tier == .bitPerfect })
    }

    @Test func alacCDQualityFormatsDecimalSampleRate() {
        let song = Song(id: "s2", title: "CD", suffix: "alac", bitDepth: 16, samplingRate: 44_100)
        let path = SignalPathBuilder.build(SignalPathInput(song: song, isOffline: true))

        #expect(path.tier == .bitPerfect)
        #expect(path.badgeLabel == "ALAC 16/44.1")
        #expect(path.isOffline == true)
        #expect(path.nodes[1].title.contains("Offline"))
    }

    @Test func replayGainOrPEQDowngradesLosslessToEnhanced() {
        let song = Song(id: "s3", title: "RG", suffix: "flac", bitDepth: 16, samplingRate: 44_100)
        let path = SignalPathBuilder.build(SignalPathInput(
            song: song,
            replayGainDb: -6.4,
            peqProfileName: "HD 600"
        ))

        #expect(path.tier == .enhanced)
        #expect(path.nodes[2].tier == .enhanced)
        #expect(path.nodes[2].title.contains("-6.4 dB"))
        #expect(path.nodes[2].title.contains("HD 600"))
    }

    @Test func sampleRateMismatchDowngradesOutputToEnhancedUnlessExclusive() {
        let song = Song(id: "s4", title: "Mismatch", suffix: "flac", bitDepth: 24, samplingRate: 96_000)
        let resampled = SignalPathBuilder.build(SignalPathInput(
            song: song,
            outputDeviceName: "Built-in",
            outputSampleRateHz: 48_000,
            isExclusiveOutput: false
        ))
        #expect(resampled.tier == .enhanced)
        #expect(resampled.nodes[3].detail.contains("re-amostrado"))

        let exclusive = SignalPathBuilder.build(SignalPathInput(
            song: song,
            outputDeviceName: "USB DAC",
            outputSampleRateHz: 96_000,
            isExclusiveOutput: true
        ))
        #expect(exclusive.tier == .bitPerfect)
        #expect(exclusive.nodes[3].detail.contains("Exclusive"))
    }

    @Test func lossyCodecOrAdaptiveStreamProducesAdaptiveTier() {
        let mp3 = Song(id: "s5", title: "MP3", suffix: "mp3", bitRate: 320)
        let mp3Path = SignalPathBuilder.build(SignalPathInput(song: mp3))
        #expect(mp3Path.tier == .adaptive)
        #expect(mp3Path.badgeLabel == "MP3 320k")

        let flacAdaptive = Song(id: "s6", title: "Opus", suffix: "flac", bitRate: 256, bitDepth: 16, samplingRate: 44_100)
        let adaptivePath = SignalPathBuilder.build(SignalPathInput(song: flacAdaptive, isAdaptiveStream: true))
        #expect(adaptivePath.tier == .adaptive)
        #expect(adaptivePath.badgeLabel == "Adaptativo 256k")
    }
}
