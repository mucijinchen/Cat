import AppKit
import QuartzCore

/// Only drives AppKit UI controls and simulated pointer input in the studio.
final class FrameClock {
    private final class Callback: NSObject {
        var tick: ((Double?) -> Void)?
        var reanchoring = true
        @objc func display(_ sender: CADisplayLink) {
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
        if rate == fps && (fps < 60 || target === screen) { return }
        rate = fps
        callback.reanchoring = true
        timer?.invalidate()
        timer = nil
        if fps >= 60, let target {
            if target !== screen || link == nil {
                link?.invalidate()
                let selector = #selector(Callback.display(_:))
                let next = view.displayLink(target:callback,selector:selector)
                let top = Float(max(1,target.maximumFramesPerSecond))
                next.preferredFrameRateRange = CAFrameRateRange(minimum: min(60,top),maximum:top,preferred:top)
                next.add(to:.main,forMode:.common)
                link = next
                screen = target
            }
            link?.isPaused = false
        } else {
            link?.isPaused = true
            let next = Timer(timeInterval:1/Double(fps),repeats:true) { [weak self] _ in self?.callback.tick?(nil) }
            next.tolerance = fps < 60 ? 0.005 : 0.001
            timer = next
            RunLoop.main.add(next,forMode:.common)
        }
    }

    func stop() {
        rate = 0
        timer?.invalidate()
        timer = nil
        link?.invalidate()
        link = nil
        screen = nil
    }
    deinit { stop() }
}
