import AppKit

// The three rising marks from CatRig.drawFx. Keep the same paths, colours,
// timing and phase as the canvas, but let the compositor advance them when
// WebKit is between two sleep poses. The body and sound stay on the live rig.
final class SleepMarks {
    private let group = CALayer()
    // During a focus-only handoff the compositor already has every
    // future pose of the three marks. A missing layer must still recover.
    var isAnimating: Bool {
        group.superlayer != nil && glyphs.allSatisfy {
            $0.superlayer === group && $0.animationKeys()?.contains("rise") == true
        }
    }
    private var duration = 0.0
    private var rate = 0

    // Reuse the masks across a wake. The first live pose must not have to
    // tear down the textures and the next nap must not allocate new layers.
    private let glyphs: [CALayer] = (0..<3).map { _ in
        let glyph = CALayer()
        glyph.bounds = CGRect(x:0,y:0,width:16,height:16)
        glyph.contentsScale = 4
        glyph.contents = SleepMarks.atlas
        glyph.contentsRect = SleepMarks.frames[0].0.rectValue
        glyph.opacity = 0
        return glyph
    }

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
    // A single strip avoids sending a sequence of separate images to
    // WindowServer at the same moment a Space transition is starting.
    private static let count = 61
    private static let atlas: CGImage = {
        let width = count*64
        let c = CGContext(data:nil,width:width,height:64,bitsPerComponent:8,bytesPerRow:width*4,
                          space:CGColorSpace(name:CGColorSpace.sRGB)!,
                          bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
        for i in 0..<count {
            c.saveGState()
            c.translateBy(x:CGFloat(i*64+32),y:32)
            drawTile(c,Double(i)/Double(count-1))
            c.restoreGState()
        }
        return c.makeImage()!
    }()

    private static func drawTile(_ c:CGContext,_ t:Double) {
        // The containing layer already converts the canvas Y axis.
        // Draw these points in the same local coordinates as the path.
        c.scaleBy(x:4,y:4)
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
    }

    private static let frames = (0..<count).map { i -> (NSValue,NSValue,Double) in
        let t = Double(i)/Double(count-1), p = mark(t)
        let rect = CGRect(x:Double(i)/Double(count),y:0,width:1/Double(count),height:1)
        let pos = CGPoint(x:17+17*t+2.2*sin(7*t),y:44-30*t)
        let scale = (2.4+3*t)/4
        var matrix = CATransform3DMakeRotation(-0.14+0.1*sin(6*t),0,0,1)
        matrix = CATransform3DScale(matrix,scale,scale,1)
        // The layer stays at the origin. Add translation after rotating
        // and scaling so it stays in parent coordinates. Core Animation
        // can interpolate the entire pose with one track per mark.
        matrix.m41 = pos.x
        matrix.m42 = pos.y
        return (NSValue(rect:rect),NSValue(caTransform3D:matrix),p.2)
    }

    // Build the immutable keyframe values with the atlas, before a
    // Space change can coincide with the first lie-down. The timings
    // remain local to each controller and can change between displays.
    private let tracks: [CAKeyframeAnimation] = {
        func keys(_ name:String, _ values:[Any]) -> CAKeyframeAnimation {
            let a = CAKeyframeAnimation(keyPath:name)
            a.values = values
            if name == "contentsRect" { a.calculationMode = .discrete }
            return a
        }
        return [
            keys("contentsRect",SleepMarks.frames.map { $0.0 }),
            keys("transform",SleepMarks.frames.map { $0.1 }),
            keys("opacity",SleepMarks.frames.map { $0.2 })
        ]
    }()

    private func start(phase:Double, now:Double) {
        let cycle = CAAnimationGroup()
        for track in tracks where track.duration != duration { track.duration = duration }
        cycle.animations = tracks
        cycle.duration = duration
        cycle.repeatCount = .infinity
        let hz = Float(rate)
        // Match the negotiated screen rate for the entire cycle,
        // including the low-power 60 Hz path. Do not request a range
        // that allows an idle downshift during the same rise.
        cycle.preferredFrameRateRange = CAFrameRateRange(minimum:hz,maximum:hz,preferred:hz)
        for (i,glyph) in glyphs.enumerated() {
            if glyph.superlayer !== group { group.addSublayer(glyph) }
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
        let attach = group.superlayer !== host
        let flip = host.isGeometryFlipped
        let position = CGPoint(x:x,y:flip ? y-64*scale : host.bounds.height-y+64*scale)
        let transform = CGAffineTransform(scaleX:scale,y:flip ? scale : -scale)
        let fps = min(120,max(hz,60))
        let opacity:Float = fade > 0 ? 1 : alpha
        let restart = attach || duration != period || rate != fps || !isAnimating
        // WebKit repeats the anchor as a liveness check. Avoid opening
        // a transaction or copying keyframes when the scene is unchanged.
        guard restart || group.position != position || group.affineTransform() != transform ||
                group.opacity != opacity else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        if attach {
            group.bounds = CGRect(x:0,y:0,width:56,height:64)
            group.anchorPoint = .zero
            host.addSublayer(group)
        }
        if group.position != position { group.position = position }
        if group.affineTransform() != transform { group.setAffineTransform(transform) }
        let now = CACurrentMediaTime()
        if restart {
            duration = period
            rate = fps
            start(phase:phase,now:now)
        }
        // Fade on the same clock as the paths. The exact smoothstep
        // curve has x(t) = t and y(t) = 3t² - 2t³. Do not restart the
        // fade on head movement or on a delayed WebKit frame.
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
        guard group.superlayer != nil || group.sublayers?.isEmpty == false else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        for glyph in glyphs { glyph.removeAnimation(forKey:"rise") }
        group.removeAnimation(forKey:"settle")
        group.removeFromSuperlayer()
        group.sublayers = nil
    }
}
