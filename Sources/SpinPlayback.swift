import AppKit
import ImageIO

// The spin is stationary and follows a fixed timeline. A position animation
// cannot move its limbs when the WebKit surface stops committing. Play back
// actual poses on the native display clock, keeping a short queue around the
// middle of the clip. Both ends stay in sync with the controller.
final class SpinPlayback {
    private struct Frame {
        let time: Double
        let rect: CGRect
        let image: CGImage
    }

    private let surface = CALayer()
    private var frames = [Frame]()
    private var start: Double?
    private var lastSample = 0.0

    // Ramp up and drain smoothly. Pose spacing stays positive and the
    // original clip duration, trigger time and input handling are unchanged.
    static func delay(_ progress: Double) -> Double {
        guard progress > 0, progress < 1 else { return 0 }
        let x = sin(.pi * progress)
        return 0.145 * x * x
    }

    func accept(_ message: String, in web: NSView) {
        if message == "spin off" { stop(web); return }
        let fields = message.split(separator:" ",maxSplits:6)
        guard fields.count == 7, let elapsed = Double(fields[1]), let length = Double(fields[2]),
              let x = Double(fields[3]), let y = Double(fields[4]), let scale = Double(fields[5]),
              (0...8).contains(elapsed), (1...8).contains(length), (0.5...4).contains(scale),
              x.isFinite, y.isFinite, fields[6].utf8.count < 2_000_000,
              let data = Data(base64Encoded:String(fields[6])),
              let source = CGImageSourceCreateWithData(data as CFData,nil),
              let image = CGImageSourceCreateImageAtIndex(source,0,[kCGImageSourceShouldCacheImmediately:true] as CFDictionary),
              image.width <= 1600, image.height <= 1600 else { stop(web); return }
        let now = CACurrentMediaTime()
        if start == nil || elapsed < lastSample { start = now-elapsed; frames.removeAll() }
        guard let start else { return }
        lastSample = elapsed
        let w = Double(image.width)/scale, h = Double(image.height)/scale
        let top = web.superview?.isFlipped == true ? y : web.bounds.height-y-h
        let rect = CGRect(x:x,y:top,width:w,height:h)
        let time = start + elapsed + Self.delay(elapsed/length)
        frames.append(Frame(time:time,rect:rect,image:image))
        // Bound both the length and decoded memory, including large pets.
        while frames.count > 20 || frames.reduce(0, { $0 + $1.image.bytesPerRow * $1.image.height }) > 48*1024*1024 {
            frames.removeFirst()
        }
        display(web,now:now)
    }

    func display(_ web:NSView,now:Double) {
        guard let start else { return }
        if now-start-lastSample > 0.30 { stop(web); return }
        guard let index = frames.lastIndex(where: { $0.time <= now }),
              let host = web.superview?.layer, let layer = web.layer else { return }
        let frame = frames[index]
        frames.removeFirst(index+1)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        surface.frame = frame.rect
        surface.contents = frame.image
        if surface.superlayer == nil {
            host.addSublayer(surface)
            layer.opacity = 0
        }
        CATransaction.commit()
    }

    func stop(_ web:NSView) {
        guard start != nil else { return }
        start = nil
        frames.removeAll()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        surface.removeFromSuperlayer()
        surface.contents = nil
        web.layer?.opacity = 1
        CATransaction.commit()
    }
}
