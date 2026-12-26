import AppKit

// Existing MuciCat status-item silhouette, independent of the animated cats.
func menuIcon() -> NSImage {
    let image = NSImage(size:NSSize(width:20,height:18),flipped:false) { bounds in
        guard let g = NSGraphicsContext.current?.cgContext else { return false }
        g.saveGState()
        defer { g.restoreGState() }
        g.translateBy(x:bounds.midX,y:bounds.midY)
        g.setFillColor(NSColor.black.cgColor)
        g.move(to:.init(x:-8.6,y:0.5))
        g.addQuadCurve(to:.init(x:-7.52,y:7.5),control:.init(x:-9.4,y:9.6))
        g.addLine(to:.init(x:-3.4,y:4.51))
        g.addQuadCurve(to:.init(x:3.4,y:4.51),control:.init(x:0,y:5.45))
        g.addLine(to:.init(x:7.52,y:7.5))
        g.addQuadCurve(to:.init(x:8.6,y:0.5),control:.init(x:9.4,y:9.6))
        g.addCurve(to:.init(x:-8.6,y:0.5),control1:.init(x:11,y:-10.3),control2:.init(x:-11,y:-10.3))
        g.fillPath()
        g.setBlendMode(.clear)
        for x: CGFloat in [-4,4] { g.fillEllipse(in:CGRect(x:x-1.26,y:-2.44,width:2.52,height:3.48)) }
        g.setLineCap(.round); g.setLineWidth(1.15)
        g.move(to:.init(x:-1,y:-2.32)); g.addLine(to:.init(x:0,y:-3.13)); g.addLine(to:.init(x:1,y:-2.32)); g.strokePath()
        return true
    }
    image.isTemplate = true
    return image
}
