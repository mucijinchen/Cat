import AppKit
import QuartzCore

/// Only drives AppKit UI controls and simulated pointer input in the studio.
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
    private var rate = 0
    private var maximum = 0
    private weak var screen: NSScreen?

    init(view: NSView, tick: @escaping (Double?) -> Void) {
        self.view = view
        callback.tick = tick
    }

    /// 60 means native active cadence, including high refresh rate displays.
    /// Long idle intervals use a timer so an idle app does not request high refresh.
    func setRate(_ fps: Int) {
        guard fps > 0, let view else { stop(); return }
        let target = view.window?.screen ?? NSScreen.main
        // A disconnected display can leave both weak references nil. An
        // orphaned link is not a working fallback timer in that case.
        let ceiling = target.map { max(1,$0.maximumFramesPerSecond) } ?? 0
        if rate == fps {
            if fps >= 60, let target {
                if target === screen && ceiling == maximum && link?.isPaused == false { return }
            } else if timer?.isValid == true { return }
        }
        rate = fps
        callback.reanchoring = true
        timer?.invalidate()
        timer = nil
        if fps >= 60, let target {
            if target !== screen || link == nil || ceiling != maximum {
                link?.invalidate()
                let selector = #selector(Callback.display(_:))
                let next = view.displayLink(target:callback,selector:selector)
                let top = Float(ceiling)
                next.preferredFrameRateRange = CAFrameRateRange(minimum: min(60,top),maximum:top,preferred:top)
                maximum = ceiling
                callback.active = next
                next.add(to:.main,forMode:.common)
                link = next
                screen = target
            }
            link?.isPaused = false
        } else {
            link?.isPaused = true
            let next = Timer(timeInterval:1/Double(fps),repeats:true) { [weak self] timer in
                guard let self, self.timer === timer else { timer.invalidate(); return }
                self.callback.tick?(nil)
            }
            next.tolerance = fps < 60 ? 0.005 : 0.001
            timer = next
            RunLoop.main.add(next,forMode:.common)
        }
    }

    func stop() {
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
