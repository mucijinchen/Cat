import AppKit

// The three rising marks from CatRig.drawFx. Keep the same paths, colours,
// timing and phase as the canvas, but let the compositor advance them when
// WebKit is between two sleep poses. The body and sound stay on the live rig.
final class SleepMarks {
    // Keep the studio's timing and the original three overlapping paths.
    // On the much smaller desktop glyph the diagonal can be two pixels
    // wide. Compute coverage in physical pixels instead of rotating a
    // hard edge and relying on the compositor to find all its samples.
    private let desktop:Bool
    private var markDensity:CGFloat=0
    private static let paddedSide:CGFloat=24

    init(desktop:Bool = false) {
        self.desktop=desktop
        if desktop { prepareInk(0.64*(NSScreen.main?.backingScaleFactor ?? 2)) }
    }

    // Distance to a horizontal segment or to the clamped diagonal.
    // The rounded joins and caps are the union of these three strokes.
    // The bitmap's first row is at the top of the unflipped CG path.
    private static let distance:[Float] = {
        let step=Double(paddedSide)/Double(side)
        return (0..<(side*side)).map { index in
            let x=(Double(index%side)+0.5-Double(side)/2)*step
            let y=(Double(side)/2-0.5-Double(index/side))*step
            let h=hypot(max(0,abs(x)-3.2),abs(y)-4)
            let t=min(1,max(-1,(3.2*x-4*y)/(3.2*3.2+16)))
            return Float(min(h,hypot(x-3.2*t,y+4*t)))
        }
    }()

    private static func inkAtlas(density:CGFloat) -> CGImage? {
        let width=side*columns
        guard let c=CGContext(data:nil,width:width,height:width,bitsPerComponent:8,bytesPerRow:width*4,
                              space:CGColorSpace(name:CGColorSpace.sRGB)!,
                              bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue),
              let buf=c.data?.assumingMemoryBound(to:UInt8.self) else {return nil}
        let d=Float(density)
        let extent=min(1.05,max(0.75,0.55+0.39*d))
        @inline(__always) func coverage(_ delta:Float) -> Float {
            let f=min(1,max(0,0.5+delta*(0.5/extent)))
            return f*f*(3-2*f)
        }
        let distances=distance
        for i in 0..<count {
            let t=Float(i)/Float(count-1)
            let r=(1.5+0.7*t)*0.5*d, border=r+1.3*d
            let unit=(2.4+3*t)*d/4
            let first=(i/columns)*side*width+(i%columns)*side
            for j in distances.indices {
                let dist=distances[j]*unit
                if dist >= border+extent { continue }
                let alpha=coverage(border-dist), ink=coverage(r-dist)
                let white=alpha-ink
                let p=buf.advanced(by:4*(first+(j/side)*width+(j%side)))
                let grey=UInt8(58*ink+246*white+0.5)
                p[0]=grey; p[1]=grey; p[2]=UInt8(58*ink+243*white+0.5)
                p[3]=UInt8(255*alpha+0.5)
            }
        }
        return c.makeImage()
    }

    private func prepareInk(_ density:CGFloat) {
        guard desktop, abs(markDensity-density)>0.0001,
              let image=Self.inkAtlas(density:density) else {return}
        // The transparent gutter only gives the edge samples space. The
        // centreline, end points, stroke widths and transforms are unchanged.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for glyph in glyphs {
            glyph.bounds=CGRect(x:0,y:0,width:Self.paddedSide,height:Self.paddedSide)
            glyph.contentsScale=CGFloat(Self.side)/Self.paddedSide
            glyph.minificationFilter = .linear
            glyph.minificationFilterBias=0
            glyph.contents=image
        }
        markDensity=density
        CATransaction.commit()
    }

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
        glyph.contentsScale = CGFloat(SleepMarks.side) / glyph.bounds.width
        // A rising glyph rotates and usually covers far fewer screen pixels
        // than its source. Filter the footprint, including the diagonal.
        glyph.minificationFilter = .trilinear
        glyph.minificationFilterBias = -0.35
        glyph.magnificationFilter = .linear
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
    // A single atlas avoids sending a sequence of separate images to
    // WindowServer at the same moment a Space transition is starting.
    private static let count = 61
    // Power-of-two tiles stay aligned in every mip. Keep transparent
    // margins around the white outline and a single shared 1024² texture.
    private static let columns = 8
    private static let side = 128
    private static func tile(_ i:Int) -> CGRect {
        CGRect(x:(i % columns)*side,y:(i / columns)*side,width:side,height:side)
    }
    private static let atlas: CGImage = {
        let width = columns*side
        let c = CGContext(data:nil,width:width,height:width,bitsPerComponent:8,bytesPerRow:width*4,
                          space:CGColorSpace(name:CGColorSpace.sRGB)!,
                          bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
        for i in 0..<count {
            c.saveGState()
            let box = tile(i)
            c.translateBy(x:box.midX,y:CGFloat(width)-box.midY)
            drawTile(c,Double(i)/Double(count-1))
            c.restoreGState()
        }
        return c.makeImage()!
    }()

    private static func drawTile(_ c:CGContext,_ t:Double) {
        // The containing layer already converts the canvas Y axis.
        // Draw these points in the same local coordinates as the path.
        let density = CGFloat(side)/16
        c.scaleBy(x:density,y:density)
        c.setShouldAntialias(true)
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
        let unit = 1/CGFloat(columns*side)
        let rect = tile(i).applying(CGAffineTransform(scaleX:unit,y:unit))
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
        prepareInk(scale * (view?.window?.backingScaleFactor ?? host.contentsScale))
        update(x:x,y:y,scale:scale,phase:phase,period:period,alpha:alpha,fade:fade,
               in:host,hz:min(120,max(hz,60)))
    }

    func update(x:Double,y:Double,scale:Double,phase:Double,period:Double,alpha:Float,
                fade:Double,in host:CALayer,hz:Int) {
        let attach = group.superlayer !== host
        let flip = host.isGeometryFlipped
        let position = CGPoint(x:x,y:flip ? y-64*scale : host.bounds.height-y+64*scale)
        let transform = CGAffineTransform(scaleX:scale,y:flip ? scale : -scale)
        let fps = max(1,hz)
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
