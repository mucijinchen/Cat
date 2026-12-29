import AppKit
import ImageIO

// The audio source starts on the live controller's transition to spinFall.
// The web renderer sends a lightweight start event in that same callback.
// Pose messages use original clip times, including prefetched poses.
final class SpinPlayback {
    private struct Frame {
        let time: Double
        let size: CGSize
        let image: CGImage
    }
    private let clock: () -> Double
    private let wall: () -> Double
    init(clock: @escaping () -> Double = CACurrentMediaTime,
         wall: @escaping () -> Double = { Date().timeIntervalSince1970 }) {
        self.clock = clock
        self.wall = wall
    }
    var ownsSurface: Bool { surface.superlayer != nil }
    private let surface = CALayer()
    private var frames = [Frame]()
    private var start: Double?
    private var rate = 60
    private var origin = CGPoint.zero
    private var lastArrival = 0.0
    private var lastShown = -Double.infinity
    private var lastOrigin: CGPoint?
    private static let poses = "Cat.spin.poses"
    private var scheduledUntil = 0.0

    // Opt-in test evidence for the pet's own presentation layer. Keep it
    // distinct from the two external screen/window streams. No image, mouse
    // coordinates or other window contents are exported.
    private let traceLayer = CommandLine.arguments.contains("--measure-layer") &&
        CommandLine.arguments.contains("--measure")
    private var observed: AnyObject?
    private var serial = 0
    private var readings = [String]()

    func observe() {
        guard traceLayer, surface.superlayer != nil,
              let visible = surface.presentation(), !visible.isHidden,
              visible.opacity > 0, let contents = visible.contents else { return }
        let image = contents as AnyObject
        guard CFGetTypeID(image) == CGImage.typeID else { return }
        if image !== observed {
            observed = image
            serial += 1
        }
        readings.append("\(Int64(CACurrentMediaTime()*1e6))/\(serial)")
        if readings.count >= 16 { flushReadings() }
    }

    private func flushReadings() {
        guard !readings.isEmpty else { return }
        print("sample spin-layer",readings.joined(separator:" "))
        fflush(stdout)
        readings.removeAll(keepingCapacity:true)
    }

    static func frameTime(start: Double, clipTime: Double, rate: Int = 60) -> Double {
        let time = start + clipTime
        guard rate > 60 else { return time }
        // The first side contact in spinFall is at 57%. On the original
        // 60 Hz grid it lands at 2066.7 ms, near the supplied sound's
        // 2069 ms impact. A finer grid would show it one pose early.
        // Keep that contact deadline by easing only the surrounding poses
        // over one second on each side. Never hold a frame or shift onset.
        let contact = 3.6 * 0.57
        let first = ceil(contact * Double(rate)) / Double(rate)
        let reference = ceil(contact * 60) / 60
        let weight = max(0,1 - abs(clipTime - first))
        return time + (reference - first) * weight * weight * (3 - 2 * weight)
    }

    func accept(_ message: String, in web: NSView) {
        if message == "spin off" { stop(web); return }
        let now = clock()
        if message.hasPrefix("spin begin ") {
            stop(web)
            let anchor = message.split(separator:" ")
            guard anchor.count == 4 || anchor.count == 5,
                  let age = Double(anchor[2]), (0...8).contains(age),
                  let stamp = Double(anchor[3]), stamp.isFinite,
                  let hz = anchor.count == 5 ? Int(anchor[4]) : 60,
                  hz == 60 || (90...120).contains(hz) else { return }
            rate = hz
            // Estimate bridge transit once, then use only the monotonic
            // compositor clock. Ignore a wall clock correction or a stale
            // stamp instead of shifting the entire animation.
            let transit = wall() - stamp/1000
            start = now - age - ((0...0.25).contains(transit) ? transit : 0)
            lastArrival = now
            return
        }
        guard let start else { return }
        let fields = message.split(separator:" ",maxSplits:5)
        guard fields.count >= 4, let x = Double(fields[2]), let y = Double(fields[3]),
              x.isFinite, y.isFinite else { stop(web); return }
        origin = CGPoint(x:x,y:y)
        lastArrival = now
        if fields[1] == "origin" {
            display(web,now:now)
            return
        }
        guard fields.count == 6, let elapsed = Double(fields[1]), (0...8).contains(elapsed),
              let scale = Double(fields[4]), (0.5...4).contains(scale),
              fields[5].utf8.count < 2_000_000,
              let data = Data(base64Encoded:String(fields[5])),
              let source = CGImageSourceCreateWithData(data as CFData,nil),
              let image = CGImageSourceCreateImageAtIndex(source,0,[kCGImageSourceShouldCacheImmediately:true] as CFDictionary),
              image.width <= 1600, image.height <= 1600 else { stop(web); return }
        let time = Self.frameTime(start:start,clipTime:elapsed,rate:rate)
        guard time > lastShown && time > (frames.last?.time ?? -Double.infinity) else { return }
        let size = CGSize(width:Double(image.width)/scale,height:Double(image.height)/scale)
        frames.append(Frame(time:time,size:size,image:image))
        // Keep the next due frame even if an oversized preview would
        // exceed our maximum decoded footprint. Drop farthest predictions.
        // 400 ms at 120 Hz needs 48 images plus handoff room. The
        // decoded byte cap still takes precedence for large surfaces.
        while frames.count > 52 || frames.reduce(0, { $0 + $1.image.bytesPerRow * $1.image.height }) > 48*1024*1024 {
            frames.removeLast()
        }
        display(web,now:clock())
    }

    func display(_ web:NSView,now:Double) {
        guard start != nil else { return }
        // After a missed heartbeat, finish real queued poses before
        // restoring WebKit. Explicit stops still remove the layer at once.
        let silence = now - lastArrival
        if silence > 0.50 || (silence > 0.30 && now > (frames.last?.time ?? lastShown) + 0.02) {
            stop(web)
            return
        }
        guard let host = web.superview?.layer, let layer = web.layer else { return }
        // AppKit can detach an animation during a display or Space
        // change. Re-arm from the current pose on this very tick.
        if scheduledUntil > 0 && surface.animation(forKey:Self.poses) == nil {
            scheduledUntil = 0
        }
        let index = frames.lastIndex(where: { $0.time <= now })
        // The final one or two poses extend a previous batch by less than
        // 35 ms. Send them before the batch expires, even if no new pose is
        // due on this tick. A delayed UI callback must not strand the tail.
        let tail = frames.last?.time ?? 0
        // Use a longer refill deadline while enough poses are ready.
        // Do not shorten it to 100 ms just because WebKit has stopped
        // supplying images and the buffered span is shrinking.
        let refill = tail - now > 0.20 ? 0.20 : 0.10
        let extending = scheduledUntil > 0 && scheduledUntil - now < refill &&
            tail > scheduledUntil
        // No second image upload while Core Animation already owns
        // this interval. Retain the newest due pose in the bounded
        // queue for instant recovery, dropping only its predecessors.
        if let i = index, now < scheduledUntil, !extending, lastOrigin == origin,
           surface.superlayer === host, surface.bounds.size == frames[i].size {
            if i > 0 { frames.removeFirst(i) }
            return
        }
        // A new batch can arrive between display ticks. Schedule it even
        // when the due model frame has not changed yet.
        let ready = (frames.last?.time ?? now) - now > 0.020
        let starting = scheduledUntil == 0 && ready
        guard index != nil || (surface.superlayer != nil &&
            (lastOrigin != origin || starting || extending)) else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if let i = index {
            let frame = frames[i]
            lastShown = frame.time
            surface.contents = frame.image
            surface.bounds = CGRect(origin:.zero, size:frame.size)
            frames.removeFirst(i+1)
        }
        let top = web.superview?.isFlipped == true ? origin.y : web.bounds.height-origin.y-surface.bounds.height
        surface.frame = CGRect(x:origin.x,y:top,width:surface.bounds.width,height:surface.bounds.height)
        lastOrigin = origin
        if surface.superlayer == nil {
            host.addSublayer(surface)
            layer.opacity = 0
        }
        // Send upcoming images to the compositor in one transaction.
        // Update the model at each handoff. Keep the original clock
        // for future frames, including after an interrupted animation.
        if scheduledUntil > 0 && lastShown >= scheduledUntil {
            surface.removeAnimation(forKey:Self.poses)
            scheduledUntil = 0
        }
        // Start with the first short wind-up batch. Waiting for 65 ms of
        // coverage leaves the first few poses dependent on UI callbacks.
        if let current = surface.contents, let last = frames.last,
           extending || (scheduledUntil == 0 && ready) {
            let duration = last.time - now + 1.0/Double(rate)
            let animation = CAKeyframeAnimation(keyPath:"contents")
            if rate > 60 {
                let hz = Float(rate)
                animation.preferredFrameRateRange = CAFrameRateRange(minimum:60,maximum:hz,preferred:hz)
            }
            // If the main thread stalls beyond the last queued pose, keep
            // it visible until the model catches up. Otherwise Core Animation
            // could briefly restore an older model image at animation end.
            animation.fillMode = .forwards
            animation.isRemovedOnCompletion = false
            animation.calculationMode = .discrete
            animation.beginTime = surface.convertTime(now,from:nil)
            animation.duration = duration
            animation.values = [current] + frames.map { $0.image as Any }
            animation.keyTimes = [NSNumber(value:0)] + frames.map {
                NSNumber(value:($0.time-now)/duration)
            }
            surface.add(animation,forKey:Self.poses)
            scheduledUntil = last.time
        }
        CATransaction.commit()
    }

    func stop(_ web:NSView) {
        guard start != nil else { return }
        flushReadings()
        observed = nil
        start = nil
        lastShown = -Double.infinity
        lastOrigin = nil
        frames.removeAll()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        scheduledUntil = 0
        surface.removeAnimation(forKey:Self.poses)
        surface.removeFromSuperlayer()
        surface.contents = nil
        web.layer?.opacity = 1
        CATransaction.commit()
    }
}
