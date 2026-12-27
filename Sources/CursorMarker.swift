import AppKit
import ImageIO

/// The animal's WebKit layer is translated for smooth motion and can be
/// hidden during spin playback. Anchor the optional cursor decoration to
/// the actual pointer instead. This layer has no window or event handling.
final class CursorMarker {
    private let layer = CALayer()
    var ready: Bool { layer.superlayer != nil && layer.contents != nil }
    var visible: Bool { ready && !layer.isHidden }
    func present(_ show: Bool) {
        guard layer.isHidden == show else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.isHidden = !show
        CATransaction.commit()
    }
    var position: CGPoint? { visible ? layer.position : nil }

    init() {
        layer.zPosition = 1
        layer.magnificationFilter = .nearest
    }

    func accept(_ message: String, at point: CGPoint, in frame: CGRect, view: NSView?) {
        let fields = message.split(separator:" ",maxSplits:2)
        guard let host = view?.layer, fields.count == 3,
              let scale = Double(fields[1]), (0.5...8).contains(scale),
              fields[2].utf8.count < 300_000, let data = Data(base64Encoded:String(fields[2])),
              let source = CGImageSourceCreateWithData(data as CFData,nil),
              let image = CGImageSourceCreateImageAtIndex(source,0,nil),
              image.width == image.height, (1...640).contains(image.width) else {
            clear()
            return
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.contentsScale = scale
        layer.bounds = CGRect(x:0,y:0,width:Double(image.width)/scale,height:Double(image.height)/scale)
        layer.contents = image
        if layer.superlayer !== host { host.addSublayer(layer) }
        move(to:point,in:frame)
        CATransaction.commit()
    }

    func move(to point: CGPoint, in frame: CGRect) {
        guard let host = layer.superlayer else { return }
        let d = layer.contentsScale
        let x = point.x - frame.minX
        let y = host.isGeometryFlipped ? frame.maxY-point.y : point.y-frame.minY
        // Backing bitmap dimensions are odd. Match the web marker's
        // centre pixel, keeping both edges on integral device pixels.
        let center = CGPoint(x:((x*d).rounded()+0.5)/d,y:((y*d).rounded()+(host.isGeometryFlipped ? 0.5 : -0.5))/d)
        guard layer.position != center else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.position = center
        CATransaction.commit()
    }

    func clear() {
        layer.removeFromSuperlayer()
        layer.contents = nil
    }
}
