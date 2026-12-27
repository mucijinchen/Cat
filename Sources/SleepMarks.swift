import AppKit

// The three rising marks from CatRig.drawFx. Keep the same paths, colours,
// timing and phase as the canvas, but let the compositor advance them when
// WebKit is between two sleep poses. The body and sound stay on the live rig.
final class SleepMarks {
    private let group = CALayer()
    private var duration = 0.0
    private var rate = 0

    static func mark(_ t: Double) -> (CGPath, Double, Double) {
        let size = 2.4 + 3*t
        let angle = -0.14 + 0.1*sin(6*t)
        let x = 17 + 17*t + 2.2*sin(7*t), y = 44 - 30*t
        func point(_ u:Double,_ v:Double) -> CGPoint {
            CGPoint(x:x + size*(u*cos(angle)-v*sin(angle)),
                    y:y + size*(u*sin(angle)+v*cos(angle)))
        }
        let line = CGMutablePath()
        line.move(to:point(-0.8,-1))
        line.addLine(to:point(0.8,-1))
        line.addLine(to:point(-0.8,1))
        line.addLine(to:point(0.8,1))
        func fade(_ value:Double) -> Double {
            let a = min(1,max(0,value))
            return a*a*(3-2*a)
        }
        return (line,1.5+0.7*t,fade(t/0.18)*fade((1-t)/0.28))
    }

    // Interpolate a short vector path, not a cache of full cat bitmaps.
    private static let marks = (0...60).map { mark(Double($0)/60) }

    private func start(phase:Double, now:Double) {
        group.sublayers = nil
        let white = CGColor(srgbRed:246/255,green:246/255,blue:243/255,alpha:1)
        let ink = CGColor(srgbRed:58/255,green:58/255,blue:58/255,alpha:1)
        for i in 0..<3 {
            for border in [true,false] {
                let stroke = CAShapeLayer()
                stroke.frame = group.bounds
                stroke.fillColor = nil
                stroke.strokeColor = border ? white : ink
                stroke.lineJoin = .round
                stroke.lineCap = .round
                group.addSublayer(stroke)
                func keys(_ name:String, _ values:[Any]) -> CAKeyframeAnimation {
                    let a = CAKeyframeAnimation(keyPath:name)
                    a.values = values
                    a.duration = duration
                    return a
                }
                let cycle = CAAnimationGroup()
                cycle.animations = [
                    keys("path", Self.marks.map { $0.0 }),
                    keys("lineWidth", Self.marks.map { $0.1 + (border ? 2.6 : 0) }),
                    keys("opacity", Self.marks.map { $0.2 })
                ]
                cycle.duration = duration
                cycle.repeatCount = .infinity
                cycle.beginTime = stroke.convertTime(now,from:nil) - (phase+Double(i)/3)*duration
                let hz = Float(rate)
                cycle.preferredFrameRateRange = CAFrameRateRange(minimum:60,maximum:hz,preferred:hz)
                stroke.add(cycle,forKey:"rise")
            }
        }
    }

    func update(_ message:String, in view:NSView?, hz:Int) {
        let p = message.split(separator:" ")
        guard let host = view?.layer, p.count == 8,
              let x = Double(p[1]), let y = Double(p[2]),
              abs(x) <= host.bounds.width+400, abs(y) <= host.bounds.height+400,
              let scale = Double(p[3]), (0.01...8).contains(scale),
              let phase = Double(p[4]), (0...1).contains(phase),
              let period = Double(p[5]), (0.25...30).contains(period),
              let alpha = Float(p[6]), (0...1).contains(alpha),
              let fade = Double(p[7]), (0...1).contains(fade) else { stop(); return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let attach = group.superlayer !== host
        if attach {
            group.bounds = CGRect(x:0,y:0,width:56,height:64)
            group.anchorPoint = .zero
            host.addSublayer(group)
        }
        let flip = host.isGeometryFlipped
        group.position = CGPoint(x:x,y:flip ? y-64*scale : host.bounds.height-y+64*scale)
        group.setAffineTransform(CGAffineTransform(scaleX:scale,y:flip ? scale : -scale))
        let now = CACurrentMediaTime(), fps = min(120,max(hz,60))
        if attach || duration != period || rate != fps ||
            group.sublayers?.first?.animation(forKey:"rise") == nil {
            duration = period
            rate = fps
            start(phase:phase,now:now)
        }
        // Fade on the same clock as the paths. The exact smoothstep
        // curve has x(t) = t and y(t) = 3t² - 2t³. Do not restart the
        // fade on head movement or on a delayed WebKit frame.
        group.opacity = fade > 0 ? 1 : alpha
        if fade > 0 && attach {
            let curve = CABasicAnimation(keyPath:"opacity")
            curve.fromValue = 0
            curve.toValue = 1
            curve.duration = fade
            curve.beginTime = group.convertTime(now,from:nil) - max(0,fade-(1-phase)*period)
            curve.timingFunction = CAMediaTimingFunction(controlPoints:1/3,0,2/3,1)
            group.add(curve,forKey:"settle")
        }
    }
    func stop() {
        group.removeAnimation(forKey:"settle")
        group.removeFromSuperlayer()
        group.sublayers = nil
    }
}
