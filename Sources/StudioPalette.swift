import AppKit
import SwiftUI

/// One warm, continuous surface for the stage and the action strip.
enum StudioPalette {
    static let desk = NSColor(name: nil) { appearance in
        if appearance.bestMatch(from:[.darkAqua,.aqua]) == .darkAqua {
            return NSColor(srgbRed: 36/255, green: 36/255, blue: 38/255, alpha: 1)
        }
        return NSColor(srgbRed: 250/255, green: 249/255, blue: 245/255, alpha: 1)
    }
    static let amber = NSColor(srgbRed:0.94,green:0.52,blue:0.15,alpha:1)

    // One flat, matte ellipse. There is no lip, stroke, drop shadow or gradient.
    static func ground(in room: CGRect, dark: Bool, dirty: CGRect) {
        let width = min(382, min(room.width * 0.55, room.height * 0.73))
        let height = width * 0.373
        let rect = CGRect(x:room.midX-width/2, y:room.height*0.395-height/2,
                          width:width, height:height)
        guard dirty.intersects(rect.insetBy(dx:-1,dy:-1)) else { return }
        // Smooth the long, shallow curves over one physical pixel.
        // Coverage accumulates under source-over. Keep the same solid
        // centre and the same final alpha in light and dark appearances.
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        let density = max(1,hypot(context.ctm.a,context.ctm.b))
        let halfPixel = 0.5/density
        let opacity: CGFloat = dark ? 0.79 : 1
        var covered: CGFloat = 0
        context.saveGState()
        defer { context.restoreGState() }
        context.setShouldAntialias(true)
        for (offset, target) in [(-halfPixel,0.22*opacity), (0,0.78*opacity), (halfPixel,opacity)] {
            let alpha = (target-covered)/(1-covered)
            NSColor(srgbRed:240/255, green:184/255, blue:65/255, alpha:alpha).setFill()
            NSBezierPath(ovalIn:rect.insetBy(dx:offset,dy:offset)).fill()
            covered = target
        }
    }
}

/// Compact, round-cheeked mark for the toolbar. The application icon and
/// the selected pet's appearance stay independent of the window branding.
struct StudioCatMark: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        Canvas { context, size in
            context.scaleBy(x:size.width/40,y:size.height/40)
            var face = Path()
            face.move(to:CGPoint(x:4,y:20))
            face.addCurve(to:CGPoint(x:5,y:4),control1:CGPoint(x:3,y:16),control2:CGPoint(x:2,y:5))
            face.addCurve(to:CGPoint(x:14,y:10),control1:CGPoint(x:7,y:3),control2:CGPoint(x:11,y:7))
            face.addQuadCurve(to:CGPoint(x:26,y:10),control:CGPoint(x:20,y:8))
            face.addCurve(to:CGPoint(x:35,y:4),control1:CGPoint(x:30,y:6),control2:CGPoint(x:33,y:3))
            face.addCurve(to:CGPoint(x:36,y:20),control1:CGPoint(x:38,y:5),control2:CGPoint(x:37,y:16))
            face.addCurve(to:CGPoint(x:20,y:36),control1:CGPoint(x:40,y:30),control2:CGPoint(x:31,y:36))
            face.addCurve(to:CGPoint(x:4,y:20),control1:CGPoint(x:9,y:36),control2:CGPoint(x:0,y:30))
            face.closeSubpath()
            if scheme == .dark { context.stroke(face,with:.color(.white.opacity(0.87)),lineWidth:2.8) }
            context.fill(face,with:.color(Color(white:0.075)))
            for x:CGFloat in [13,27] {
                context.stroke(Path(ellipseIn:CGRect(x:x-3.35,y:18.6,width:6.7,height:7.6)),
                    with:.color(Color(red:1,green:0.76,blue:0.25)),lineWidth:2.25)
            }
            var nose=Path()
            nose.move(to:CGPoint(x:18.6,y:26.5))
            nose.addQuadCurve(to:CGPoint(x:21.4,y:26.5),control:CGPoint(x:20,y:29.5))
            context.stroke(nose,with:.color(.white),style:StrokeStyle(lineWidth:1.35,lineCap:.round))
        }
        .frame(width:34,height:34)
        .accessibilityHidden(true)
    }
}
