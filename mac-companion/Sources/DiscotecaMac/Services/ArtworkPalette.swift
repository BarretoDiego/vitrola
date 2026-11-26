import AppKit
import CoreGraphics
import SwiftUI

struct RGBColor: Equatable, Sendable {
    let r: Double
    let g: Double
    let b: Double

    var color: Color {
        Color(red: r, green: g, blue: b)
    }

    var relativeLuminance: Double {
        func linearize(_ c: Double) -> Double {
            c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b)
    }

    func contrastRatio(against other: RGBColor) -> Double {
        let l1 = max(relativeLuminance, other.relativeLuminance)
        let l2 = min(relativeLuminance, other.relativeLuminance)
        return (l1 + 0.05) / (l2 + 0.05)
    }

    func mixed(with other: RGBColor, amount: Double) -> RGBColor {
        let t = max(0, min(1, amount))
        return RGBColor(
            r: r + (other.r - r) * t,
            g: g + (other.g - g) * t,
            b: b + (other.b - b) * t
        )
    }

    func darkenedForWhiteText(minContrast: Double = 5.2) -> RGBColor {
        let white = RGBColor(r: 1, g: 1, b: 1)
        let darkAnchor = RGBColor(r: 0.06, g: 0.06, b: 0.11)
        if contrastRatio(against: white) >= minContrast { return self }
        var low = 0.0
        var high = 1.0
        for _ in 0..<10 {
            let mid = (low + high) / 2
            let candidate = mixed(with: darkAnchor, amount: mid)
            if candidate.contrastRatio(against: white) >= minContrast {
                high = mid
            } else {
                low = mid
            }
        }
        return mixed(with: darkAnchor, amount: high)
    }

    func lightenedForDarkBackground(_ background: RGBColor, minContrast: Double = 4.6) -> RGBColor {
        let lightAnchor = RGBColor(r: 0.94, g: 0.92, b: 1.0)
        if contrastRatio(against: background) >= minContrast { return self }
        var low = 0.0
        var high = 1.0
        for _ in 0..<10 {
            let mid = (low + high) / 2
            let candidate = mixed(with: lightAnchor, amount: mid)
            if candidate.contrastRatio(against: background) >= minContrast {
                high = mid
            } else {
                low = mid
            }
        }
        return mixed(with: lightAnchor, amount: high)
    }
}

struct CoverPalette: Equatable, Sendable {
    let base: RGBColor
    let primary: RGBColor
    let secondary: RGBColor
    let accent: RGBColor

    static let fallback = CoverPalette(
        base: RGBColor(r: 0.082, g: 0.086, b: 0.153),
        primary: RGBColor(r: 0.153, g: 0.165, b: 0.306),
        secondary: RGBColor(r: 0.204, g: 0.161, b: 0.255),
        accent: RGBColor(r: 0.765, g: 0.671, b: 1.0)
    )

    var meshColors: [Color] {
        let mid1 = base.mixed(with: primary, amount: 0.55)
        let mid2 = primary.mixed(with: secondary, amount: 0.50)
        let glow = primary.mixed(with: accent, amount: 0.25).darkenedForWhiteText(minContrast: 4.8)
        let deep = base.mixed(with: RGBColor(r: 0.05, g: 0.05, b: 0.09), amount: 0.4)
        return [
            base.color, mid1.color, primary.color,
            secondary.color, glow.color, mid2.color,
            deep.color, base.color, secondary.darkenedForWhiteText(minContrast: 6.0).color,
        ]
    }
}

actor ArtworkPaletteExtractor {
    static let shared = ArtworkPaletteExtractor()

    private var cache: [String: CoverPalette] = [:]

    func cached(for key: String) -> CoverPalette? {
        cache[key]
    }

    func extract(key: String, cgImage: CGImage) async -> CoverPalette {
        if let existing = cache[key] { return existing }
        let computed = await Task.detached(priority: .userInitiated) {
            Self.computePalette(from: cgImage)
        }.value
        if cache.count > 120 { cache.removeAll() }
        cache[key] = computed
        return computed
    }

    private nonisolated static func computePalette(from cgImage: CGImage) -> CoverPalette {
        let size = 24
        let bytesPerPixel = 4
        let bytesPerRow = size * bytesPerPixel
        var pixels = [UInt8](repeating: 0, count: size * bytesPerRow)
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(
            data: &pixels,
            width: size,
            height: size,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return .fallback
        }
        context.interpolationQuality = .low
        context.draw(cgImage, in: CGRect(x: 0, y: 0, width: size, height: size))

        struct Bucket {
            var r = 0.0
            var g = 0.0
            var b = 0.0
            var weight = 0.0
        }

        var buckets: [Int: Bucket] = [:]
        var avgR = 0.0, avgG = 0.0, avgB = 0.0, totalCount = 0.0

        for idx in stride(from: 0, to: pixels.count, by: 4) {
            let alpha = Double(pixels[idx + 3]) / 255.0
            if alpha < 0.25 { continue }
            let r = Double(pixels[idx]) / 255.0
            let g = Double(pixels[idx + 1]) / 255.0
            let b = Double(pixels[idx + 2]) / 255.0
            avgR += r; avgG += g; avgB += b; totalCount += 1

            let maxC = max(r, max(g, b))
            let minC = min(r, min(g, b))
            let sat = maxC > 0 ? (maxC - minC) / maxC : 0
            let luma = 0.299 * r + 0.587 * g + 0.114 * b

            let lumaWeight = (luma > 0.08 && luma < 0.92) ? 1.0 : 0.35
            let weight = (0.35 + sat * 1.8) * lumaWeight

            let qr = min(3, Int(r * 4))
            let qg = min(3, Int(g * 4))
            let qb = min(3, Int(b * 4))
            let key = (qr << 4) | (qg << 2) | qb

            var bucket = buckets[key] ?? Bucket()
            bucket.r += r * weight
            bucket.g += g * weight
            bucket.b += b * weight
            bucket.weight += weight
            buckets[key] = bucket
        }

        guard totalCount > 0 else { return .fallback }
        let sorted = buckets.values
            .filter { $0.weight > 0 }
            .sorted { $0.weight > $1.weight }
            .map { RGBColor(r: $0.r / $0.weight, g: $0.g / $0.weight, b: $0.b / $0.weight) }

        let mean = RGBColor(r: avgR / totalCount, g: avgG / totalCount, b: avgB / totalCount)
        let rawPrimary = sorted.first ?? mean
        let rawSecondary = sorted.dropFirst().first { colorDistance($0, rawPrimary) > 0.22 }
            ?? sorted.dropFirst().first
            ?? rawPrimary.mixed(with: CoverPalette.fallback.secondary, amount: 0.45)

        let rawAccent = sorted.first { candidate in
            let maxC = max(candidate.r, max(candidate.g, candidate.b))
            let minC = min(candidate.r, min(candidate.g, candidate.b))
            let sat = maxC > 0 ? (maxC - minC) / maxC : 0
            return sat > 0.28 && colorDistance(candidate, rawPrimary) > 0.18
        } ?? rawPrimary

        let base = mean.darkenedForWhiteText(minContrast: 9.0)
        let primary = rawPrimary.darkenedForWhiteText(minContrast: 5.5)
        let secondary = rawSecondary.darkenedForWhiteText(minContrast: 6.2)
        let accent = rawAccent.lightenedForDarkBackground(base, minContrast: 4.8)

        return CoverPalette(base: base, primary: primary, secondary: secondary, accent: accent)
    }

    private nonisolated static func colorDistance(_ a: RGBColor, _ b: RGBColor) -> Double {
        let dr = a.r - b.r
        let dg = a.g - b.g
        let db = a.b - b.b
        return sqrt(dr * dr + dg * dg + db * db)
    }
}
