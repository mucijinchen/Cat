import Foundation

/// Edge coverage for a cropped, premultiplied RGBA sprite. Retain the native
/// pixel grid and use one row of scratch space, independent of the window size.
/// The rig already has partial coverage. Only soften residual stair steps where
/// the colour changes along BOTH axes, leaving axial lines and flat fills alone.
enum SpriteCoverage {
    static func smooth(_ pixels: UnsafeMutableBufferPointer<UInt32>, width: Int, height: Int) {
        guard width >= 3, height >= 3, pixels.count / width >= height,
              let p = pixels.baseAddress else { return }
        withUnsafeTemporaryAllocation(of: UInt32.self, capacity: width) { memory in
            let row = memory.baseAddress!
            row.initialize(from: p, count: width)
            for y in 1..<(height - 1) {
                let source = p.advanced(by: y * width)
                var left = source[0]
                for x in 1..<(width - 1) {
                    let middle = source[x], top = row[x], bottom = source[x + width]
                    let right = source[x + 1], west = left
                    // Preserve the unfiltered source for both neighbours.
                    row[x] = middle
                    left = middle
                    guard west != right, top != bottom else { continue }
                    source[x] = resolve(middle, west, right, top, bottom)
                }
            }
        }
    }

    @inline(__always)
    private static func resolve(_ c: UInt32, _ w: UInt32, _ e: UInt32,
                                _ n: UInt32, _ s: UInt32) -> UInt32 {
        // Unpack pairs of channels into separate 16-bit lanes. Filter RGB
        // and coverage together so translucent edges never acquire a halo.
        let mask: UInt32 = 0x00ff00ff
        @inline(__always) func channels(_ c: UInt32, _ w: UInt32, _ e: UInt32,
                                        _ n: UInt32, _ s: UInt32) -> UInt32 {
            let sum = (w & mask) &+ (e & mask) &+ (n & mask) &+ (s & mask)
            return (((c & mask) &* 12 &+ sum &+ 0x00080008) >> 4) & mask
        }
        return channels(c,w,e,n,s) | (channels(c>>8,w>>8,e>>8,n>>8,s>>8)<<8)
    }
}
