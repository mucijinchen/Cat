import AppKit
import QuartzCore

/// One source for a visible studio canvas, native controls and demo input.
final class FrameClock {
    private final class Callback: NSObject {
        var tick: ((Double?) -> Void)?
        var reanchoring = true
        weak var active: CADisplayLink?
        @objc func display(_ sender: CADisplayLink) {
            guard sender === active, !sender.isPaused else { return }
            let stamp = reanchoring ? nil : sender.timestamp
            reanchoring = false
            tick?(stamp)
        }
    }

    private let callback = Callback()
    private weak var view: NSView?
    private var link: CADisplayLink?
    private var timer: Timer?
    private(set) var rate = 0
    static let motion = Int.max
    private var budget = MotionBudget()
    private var maximum = 0
    private weak var screen: NSScreen?

    init(view: NSView, tick: @escaping (Double?) -> Void) {
        self.view = view
        callback.tick = tick
    }

    // Keep motion display-linked, subject to the screen and power policy.
    // The paused link is reused on wake. Hidden pages release it entirely.
    static func target(_ requested: Int, peak: Int, lowPower: Bool) -> Int {
        let limit = peak > 0 ? peak : 60
        return max(0, min(requested, limit, lowPower ? 60 : limit))
    }
    private func apply(_ hz: Int, to source: CADisplayLink) {
        let top = Float(hz)
        source.preferredFrameRateRange = CAFrameRateRange(minimum:top,maximum:top,preferred:top)
    }
    func observe(busy: Bool) {
        guard let link, !link.isPaused, budget.limit > 60,
              budget.observe(now: CACurrentMediaTime(), busy: busy) else { return }
        rate = budget.rate
        apply(rate, to: link)
    }
    func setRate(_ fps: Int) {
        guard fps > 0, let view else { stop(); return }
        let target = view.window?.screen ?? NSScreen.main
        // A disconnected display can leave both weak references nil. An
        // orphaned link is not a working fallback timer in that case.
        let ceiling = target?.maximumFramesPerSecond ?? 0
        let limit = Self.target(fps,peak:ceiling,lowPower:ProcessInfo.processInfo.isLowPowerModeEnabled)
        let activeLimit = fps == Self.motion ? limit : 0
        if budget.limit != activeLimit || screen !== target || ceiling != maximum {
            budget.reset(activeLimit)
        }
        let desired = activeLimit > 0 ? budget.rate : limit
        // A timer in the locked-screen test process exercises the same
        // callback path. It makes no claims about physical display delivery.
        let useLink = fps >= 60 && target != nil && !PreviewGeometry.offline
        if rate == desired {
            if useLink, let target {
                if target === screen && ceiling == maximum && link?.isPaused == false { return }
            } else if timer?.isValid == true { return }
        }
        rate = desired
        callback.reanchoring = true
        timer?.invalidate()
        timer = nil
        if useLink, let target {
            if target !== screen || link == nil || ceiling != maximum {
                link?.invalidate()
                let selector = #selector(Callback.display(_:))
                let next = view.displayLink(target:callback,selector:selector)
                apply(desired, to: next)
                maximum = ceiling
                callback.active = next
                next.add(to:.main,forMode:.common)
                link = next
                screen = target
            } else if let link {
                apply(desired, to: link)
            }
            link?.isPaused = false
        } else {
            link?.isPaused = true
            if target == nil || target !== screen || maximum != ceiling {
                link?.invalidate()
                callback.active = nil
                link = nil
                maximum = 0
                screen = nil
            }
            let next = Timer(timeInterval:1/Double(desired),repeats:true) { [weak self] timer in
                guard let self, self.timer === timer else { timer.invalidate(); return }
                self.callback.tick?(nil)
            }
            next.tolerance = desired < 60 ? 0.003 : 0
            timer = next
            RunLoop.main.add(next,forMode:.common)
        }
    }

    func stop() {
        budget.reset(0)
        rate = 0
        timer?.invalidate()
        timer = nil
        callback.active = nil
        link?.invalidate()
        link = nil
        maximum = 0
        screen = nil
    }
    deinit { stop() }
}

// Input stays responsive in active motion. A single miss never lowers the
// target. Only consecutive busy windows back off, and recovery is slower.
// Tiers are whole refresh intervals to keep fixed-rate displays even.
struct MotionBudget {
    private(set) var limit = 0
    private(set) var rate = 0
    private var first: Double?
    private var count = 0, ready = 0
    private var slow = 0, good = 0, recovery = 5
    private var lastRise: Double?
    var floor: Int { min(60, limit) }

    mutating func reset(_ peak: Int) {
        self = MotionBudget()
        rate = max(0, peak)
        limit = rate
    }

    // The native overlay has one draw in flight and one pending slot.
    // A first late tick uses that slot and can still be served immediately
    // on completion. Only count a miss if a later tick overwrites it.
    mutating func desktopTick(now: Double, drawing: Bool, pending: Bool, started: Double, dragging: Bool = false) -> Bool {
        let missed = drawing && pending && now-started >= 1/Double(max(1,rate))
        return observe(now:now,busy:missed,desktop:true,dragging:dragging)
    }

    mutating func observe(now: Double, busy: Bool, desktop: Bool = false, dragging: Bool = false) -> Bool {
        guard limit > 60 else { return false }
        guard let start = first, now > start, now-start < 2 else {
            first = now
            count = 0; ready = 0; slow = 0; good = 0
            return false
        }
        count += 1
        if !busy { ready += 1 }
        let duration = now-start
        guard duration >= 0.5 else { return false }
        let free = Double(ready) / Double(count)
        // The desktop sees only the callbacks provided by the compositor.
        // A lower callback rate by itself says nothing about render cost.
        let ratio = desktop ? free : Double(ready) / (Double(rate)*duration)
        first = now; count = 0; ready = 0
        let divisor = max(1, Int((Double(limit)/Double(rate)).rounded()))
        var overloaded = ratio < 0.84 || free < 0.89
        if desktop && dragging && rate > floor {
            // The next whole-refresh tier can be a very large step. A drag
            // sustaining 96 Hz is closer to 120 than to 60 in frame time.
            // Only back off if the mean interval crosses the midpoint.
            let lower = max(floor, Int((Double(limit)/Double(divisor+1)).rounded()))
            let midpoint = (1/Double(rate) + 1/Double(lower)) * 0.5
            overloaded = overloaded && Double(rate)*free*midpoint < 1
        }
        slow = overloaded ? slow+1 : 0
        good = ratio >= 0.96 && free >= 0.98 ? good+1 : 0
        if slow >= 2 && rate > floor {
            let sustainable = max(1, Double(rate)*ratio)
            let next = max(divisor+1, Int((Double(limit)/sustainable).rounded()))
            rate = max(floor, Int((Double(limit)/Double(next)).rounded()))
            if let rise = lastRise, now-rise < 3 {
                recovery = min(40, recovery*2)
            } else { recovery = 5 }
            lastRise = nil
        } else if good >= recovery && rate < limit {
            // The 60 Hz floor need not be an exact divisor (e.g. 144 Hz).
            let next = max(1, Int(ceil(Double(limit)/Double(rate)))-1)
            let higher = Int((Double(limit)/Double(next)).rounded())
            rate = higher > rate ? higher : limit
            lastRise = now
        } else { return false }
        slow = 0; good = 0
        return true
    }
}

// Keep a fast reply from replacing a late drag pose in the very same
// compositor interval. Arm only on an actual overrun, then give time
// back on each frame. Never wait for an extra refresh on a healthy drag.
struct DragPacing {
    private var earliest = 0.0
    private var rate = 0
    mutating func delay(at now: Double, hz: Int, late: Bool) -> Double {
        if rate != hz { earliest = 0; rate = hz }
        guard hz > 60 else {return 0}
        let period = 1/Double(hz)
        // Bound additional delay to less than one refresh (7 ms absolute)
        // and reclaim 4% of a period on each subsequent early reply.
        let wait = min(0.007, period * 0.82, max(0,earliest-now))
        earliest = late || wait>0 ? now + wait + period * 0.96 : 0
        return wait
    }
}
