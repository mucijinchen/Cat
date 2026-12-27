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

    // Composite each outline and its ink together once. The render server
    // then moves three small textures instead of tessellating six animated
    // paths on every refresh. Only the ratio of line width to size varies.
    static func tile(_ t: Double) -> CGImage {
        let side = 64
        let c = CGContext(data:nil,width:side,height:side,bitsPerComponent:8,bytesPerRow:side*4,
                          space:CGColorSpace(name:CGColorSpace.sRGB)!,
                          bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.translateBy(x:32,y:32)
        c.scaleBy(x:4,y:-4)
        c.setLineJoin(.round)
        c.setLineCap(.round)
        let size = 2.4+3*t
        let white = CGColor(srgbRed:246/255,green:246/255,blue:243/255,alpha:1)
        let ink = CGColor(srgbRed:58/255,green:58/255,blue:58/255,alpha:1)
        for border in [true,false] {
            c.setStrokeColor(border ? white : ink)
            c.setLineWidth((1.5+0.7*t+(border ? 2.6 : 0))*4/size)
            c.move(to:CGPoint(x:-3.2,y:-4))
            c.addLine(to:CGPoint(x:3.2,y:-4))
            c.addLine(to:CGPoint(x:-3.2,y:4))
            c.addLine(to:CGPoint(x:3.2,y:4))
            c.strokePath()
        }
        return c.makeImage()!
    }

    private static let frames = (0...60).map { i -> (CGImage,NSValue,NSValue,Double) in
        let t = Double(i)/60, p = mark(t)
        let pos = CGPoint(x:17+17*t+2.2*sin(7*t),y:44-30*t)
        let scale = (2.4+3*t)/4
        var matrix = CATransform3DMakeRotation(-0.14+0.1*sin(6*t),0,0,1)
        matrix = CATransform3DScale(matrix,scale,scale,1)
        return (tile(t),NSValue(point:pos),NSValue(caTransform3D:matrix),p.2)
    }

    private func start(phase:Double, now:Double) {
        group.sublayers = nil
        func keys(_ name:String, _ values:[Any]) -> CAKeyframeAnimation {
            let a = CAKeyframeAnimation(keyPath:name)
            a.values = values
            a.duration = duration
            if name == "contents" { a.calculationMode = .discrete }
            return a
        }
        let cycle = CAAnimationGroup()
        cycle.animations = [
            keys("contents",Self.frames.map { $0.0 }),
            keys("position",Self.frames.map { $0.1 }),
            keys("transform",Self.frames.map { $0.2 }),
            keys("opacity",Self.frames.map { $0.3 })
        ]
        cycle.duration = duration
        cycle.repeatCount = .infinity
        let hz = Float(rate)
        cycle.preferredFrameRateRange = CAFrameRateRange(minimum:60,maximum:hz,preferred:hz)
        for i in 0..<3 {
            let glyph = CALayer()
            glyph.bounds = CGRect(x:0,y:0,width:16,height:16)
            glyph.contentsScale = 4
            glyph.contents = Self.frames[0].0
            glyph.opacity = 0
            group.addSublayer(glyph)
            cycle.beginTime = glyph.convertTime(now,from:nil) - (phase+Double(i)/3)*duration
            glyph.add(cycle,forKey:"rise")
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
        let position = CGPoint(x:x,y:flip ? y-64*scale : host.bounds.height-y+64*scale)
        let transform = CGAffineTransform(scaleX:scale,y:flip ? scale : -scale)
        if group.position != position { group.position = position }
        if group.affineTransform() != transform { group.setAffineTransform(transform) }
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
        let opacity:Float = fade > 0 ? 1 : alpha
        if group.opacity != opacity { group.opacity = opacity }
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
