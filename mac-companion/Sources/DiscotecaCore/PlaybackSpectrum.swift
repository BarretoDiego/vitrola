import Accelerate
import AVFoundation
import MediaToolbox
import os

public struct SpectrumSnapshot: Sendable {
    public let bands: SIMD32<Float>
    /// Energia normalizada de graves (40–150 Hz, bandas 0..<6).
    public let bassEnergy: Float
    /// Energia normalizada de médios (150–2000 Hz, bandas 6..<20).
    public let midEnergy: Float

    public static let zero = SpectrumSnapshot(bands: .zero, bassEnergy: 0, midEnergy: 0)

    public init(bands: SIMD32<Float>, bassEnergy: Float, midEnergy: Float) {
        self.bands = bands
        self.bassEnergy = bassEnergy
        self.midEnergy = midEnergy
    }
}

/// Reads decoded samples before any player volume adjustment and leaves playback PCM untouched.
public final class PlaybackSpectrum: @unchecked Sendable {
    public static let bandCount = 32
    private static let fftOrder: vDSP_Length = 11
    private static let windowSize = 1 << Int(fftOrder)

    private struct Frame {
        var previous = SIMD32<Float>(repeating: 0)
        var bands = SIMD32<Float>(repeating: 0)
        var bassEnergy: Float = 0
        var midEnergy: Float = 0
        var timestamp: UInt64 = 0
    }

    private enum SampleFormat {
        case float32, int16, int32
    }

    private let frame = OSAllocatedUnfairLock(initialState: Frame())
    private let setup: FFTSetup
    private let left = UnsafeMutablePointer<Float>.allocate(capacity: windowSize)
    private let right = UnsafeMutablePointer<Float>.allocate(capacity: windowSize)
    private let window = UnsafeMutablePointer<Float>.allocate(capacity: windowSize)
    private let real = UnsafeMutablePointer<Float>.allocate(capacity: windowSize)
    private let imaginary = UnsafeMutablePointer<Float>.allocate(capacity: windowSize)
    private let magnitudes = UnsafeMutablePointer<Float>.allocate(capacity: windowSize / 2)
    private let rightMagnitudes = UnsafeMutablePointer<Float>.allocate(capacity: windowSize / 2)
    private var sampleFormat: SampleFormat?
    private var ranges: [Range<Int>] = []
    private var cursor = 0
    private var sampleCount = 0
    private var interval = windowSize
    private var sinceAnalysis = 0

    public init?() {
        guard let setup = vDSP_create_fftsetup(Self.fftOrder, FFTRadix(kFFTRadix2)) else { return nil }
        self.setup = setup
        vDSP_hann_window(window, vDSP_Length(Self.windowSize), Int32(vDSP_HANN_NORM))
    }

    deinit {
        vDSP_destroy_fftsetup(setup)
        left.deallocate()
        right.deallocate()
        window.deallocate()
        real.deallocate()
        imaginary.deallocate()
        magnitudes.deallocate()
        rightMagnitudes.deallocate()
    }

    /// Returning a value copy keeps the display independent of the audio thread.
    public func levels() -> SIMD32<Float> {
        snapshot().bands
    }

    public func bassEnergy() -> Float {
        snapshot().bassEnergy
    }

    public func midEnergy() -> Float {
        snapshot().midEnergy
    }

    public func snapshot() -> SpectrumSnapshot {
        let latest = frame.withLock { $0 }
        let age = DispatchTime.now().uptimeNanoseconds &- latest.timestamp
        guard age < 260_000_000 else { return .zero }
        let blend = min(1, Float(age) / 42_000_000)
        let bands = latest.previous + (latest.bands - latest.previous) * blend
        return SpectrumSnapshot(bands: bands, bassEnergy: latest.bassEnergy, midEnergy: latest.midEnergy)
    }

    @MainActor
    public func makeMix(for track: AVAssetTrack, linearVolume: Float = 1.0) -> AVAudioMix? {
        guard let tap = makeTap() else { return nil }
        let parameters = AVMutableAudioMixInputParameters(track: track)
        parameters.audioTapProcessor = tap
        let clamped = max(0, min(1, linearVolume))
        if clamped < 0.9999 {
            parameters.setVolume(clamped, at: .zero)
        }
        let mix = AVMutableAudioMix()
        mix.inputParameters = [parameters]
        return mix
    }

    @MainActor
    public static func makeVolumeMix(for track: AVAssetTrack, linearVolume: Float) -> AVAudioMix? {
        let clamped = max(0, min(1, linearVolume))
        guard clamped < 0.9999 else { return nil }
        let parameters = AVMutableAudioMixInputParameters(track: track)
        parameters.setVolume(clamped, at: .zero)
        let mix = AVMutableAudioMix()
        mix.inputParameters = [parameters]
        return mix
    }

    private func makeTap() -> MTAudioProcessingTap? {
        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: Unmanaged.passUnretained(self).toOpaque(),
            init: { _, context, storage in
                guard let context else { return }
                storage.pointee = Unmanaged<PlaybackSpectrum>.fromOpaque(context).retain().toOpaque()
            },
            finalize: { tap in
                Unmanaged<PlaybackSpectrum>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release()
            },
            prepare: { tap, _, format in
                let analyzer = Unmanaged<PlaybackSpectrum>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                analyzer.prepare(format.pointee)
            },
            unprepare: nil,
            process: { tap, count, _, buffers, produced, flags in
                let status = MTAudioProcessingTapGetSourceAudio(tap, count, buffers, flags, nil, produced)
                guard status == noErr, produced.pointee > 0 else { return }
                let analyzer = Unmanaged<PlaybackSpectrum>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                if flags.pointee & kMTAudioProcessingTapFlag_StartOfStream != 0 {
                    analyzer.resetWindow()
                }
                analyzer.consume(buffers, count: produced.pointee)
            }
        )
        var tap: MTAudioProcessingTap?
        let status = MTAudioProcessingTapCreate(nil, &callbacks, kMTAudioProcessingTapCreationFlag_PreEffects, &tap)
        return status == noErr ? tap : nil
    }

    private func resetWindow() {
        cursor = 0
        sampleCount = 0
        sinceAnalysis = 0
    }

    private func prepare(_ format: AudioStreamBasicDescription) {
        resetWindow()
        sampleFormat = nil
        guard format.mFormatID == kAudioFormatLinearPCM, format.mSampleRate.isFinite, format.mSampleRate > 0,
              format.mFormatFlags & kAudioFormatFlagIsBigEndian == 0 else { return }
        if format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel == 32 {
            sampleFormat = .float32
        } else if format.mFormatFlags & kAudioFormatFlagIsSignedInteger != 0 {
            if format.mBitsPerChannel == 16 { sampleFormat = .int16 }
            if format.mBitsPerChannel == 32 { sampleFormat = .int32 }
        }
        let ceiling = min(16_000, format.mSampleRate * 0.48)
        let binWidth = format.mSampleRate / Double(Self.windowSize)
        let low = max(40, binWidth)
        guard ceiling > low else { sampleFormat = nil; return }
        let edges = (0...Self.bandCount).map { index in
            Int((low * pow(ceiling / low, Double(index) / Double(Self.bandCount)) / binWidth).rounded(.down))
        }
        ranges = (0..<Self.bandCount).map { index in
            let start = max(1, min(Self.windowSize / 2 - 1, edges[index]))
            return start..<min(Self.windowSize / 2, max(start + 1, edges[index + 1]))
        }
        interval = max(Self.windowSize, Int(format.mSampleRate / 30))
    }

    private func consume(_ list: UnsafeMutablePointer<AudioBufferList>, count: Int) {
        guard let sampleFormat else { return }
        let buffers = UnsafeMutableAudioBufferListPointer(list)
        guard let first = buffers.first else { return }
        let second = buffers.count > 1 ? buffers[1] : nil
        let stereo: Bool?
        switch sampleFormat {
        case .float32:
            stereo = append(first, second, count: count) { (sample: Float) in sample }
        case .int16:
            stereo = append(first, second, count: count) { (sample: Int16) in Float(sample) / 32_768 }
        case .int32:
            stereo = append(first, second, count: count) { (sample: Int32) in Float(sample) / 2_147_483_648 }
        }
        guard let stereo else { return }
        sampleCount = min(Self.windowSize, sampleCount + count)
        sinceAnalysis += count
        guard sampleCount == Self.windowSize, sinceAnalysis >= interval else { return }
        sinceAnalysis = 0
        publish(stereo: stereo)
    }

    private func append<Sample>(
        _ first: AudioBuffer, _ second: AudioBuffer?, count: Int, converting convert: (Sample) -> Float
    ) -> Bool? {
        let channels = Int(first.mNumberChannels)
        let stride = MemoryLayout<Sample>.stride
        guard channels > 0, let data = first.mData, Int(first.mDataByteSize) >= count * channels * stride else { return nil }
        let primary = data.assumingMemoryBound(to: Sample.self)
        let secondary: UnsafeMutablePointer<Sample>?
        let rightStride: Int
        if channels > 1 {
            secondary = primary + 1
            rightStride = channels
        } else if let second, second.mNumberChannels > 0,
                  Int(second.mDataByteSize) >= count * Int(second.mNumberChannels) * stride {
            secondary = second.mData?.assumingMemoryBound(to: Sample.self)
            rightStride = Int(second.mNumberChannels)
        } else {
            secondary = nil
            rightStride = 0
        }
        for index in max(0, count - Self.windowSize)..<count {
            left[cursor] = convert(primary[index * channels])
            right[cursor] = secondary.map { convert($0[index * rightStride]) } ?? 0
            cursor = (cursor + 1) & (Self.windowSize - 1)
        }
        return secondary != nil
    }

    private func transform(_ input: UnsafeMutablePointer<Float>, into power: UnsafeMutablePointer<Float>) {
        let count = Self.windowSize
        vDSP_vmul(input + cursor, 1, window, 1, real, 1, vDSP_Length(count - cursor))
        if cursor > 0 {
            vDSP_vmul(input, 1, window + count - cursor, 1, real + count - cursor, 1, vDSP_Length(cursor))
        }
        vDSP_vclr(imaginary, 1, vDSP_Length(count))
        var split = DSPSplitComplex(realp: real, imagp: imaginary)
        vDSP_fft_zip(setup, &split, 1, Self.fftOrder, FFTDirection(FFT_FORWARD))
        vDSP_zvmags(&split, 1, power, 1, vDSP_Length(count / 2))
    }

    private func publish(stereo: Bool) {
        let count = Self.windowSize
        transform(left, into: magnitudes)
        if stereo {
            transform(right, into: rightMagnitudes)
            vDSP_vadd(magnitudes, 1, rightMagnitudes, 1, magnitudes, 1, vDSP_Length(count / 2))
        }
        var bands = SIMD32<Float>.zero
        let normalization = (stereo ? 8.0 : 16.0) / Float(count * count)
        for index in ranges.indices {
            let range = ranges[index]
            var peak: Float = 0
            vDSP_maxv(magnitudes + range.lowerBound, 1, &peak, vDSP_Length(range.count))
            let decibels = 10 * log10(max(0.000_000_1, peak * normalization))
            bands[index] = max(0, min(1, (decibels + 65) / 65))
        }
        let timestamp = DispatchTime.now().uptimeNanoseconds
        _ = frame.withLockIfAvailable { [bands] previous in
            previous.previous = previous.bands
            for index in 0..<Self.bandCount {
                let rate: Float = bands[index] > previous.bands[index] ? 0.64 : 0.28
                previous.bands[index] += (bands[index] - previous.bands[index]) * rate
            }
            var bassSum: Float = 0
            for index in 0..<6 { bassSum += previous.bands[index] }
            var midSum: Float = 0
            for index in 6..<20 { midSum += previous.bands[index] }
            previous.bassEnergy = max(0, min(1, bassSum / 6.0))
            previous.midEnergy = max(0, min(1, midSum / 14.0))
            previous.timestamp = timestamp
        }
    }
}
