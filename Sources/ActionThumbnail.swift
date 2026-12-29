import AppKit

/// Reuse the selected action's exact rendered surface and display transaction.
/// WebKit owns the button, background, focus, scrolling and accessibility.
final class ActionThumbnail: NSView {
    private let picture = CALayer()
    private var target = -1
    private var scale: CGFloat = 0
    private var foot: CGFloat = 0
    private(set) var presented = 0
    private(set) var active = -1

    override init(frame:NSRect) {
        super.init(frame:frame)
        isHidden=true
        wantsLayer=true
        layer?.masksToBounds=true
        layer?.zPosition=5
        picture.minificationFilter = .trilinear
        layer?.addSublayer(picture)
        setAccessibilityElement(false)
    }
    required init?(coder:NSCoder) { nil }
    override func hitTest(_ point:NSPoint)->NSView? { nil }
    func install(in web:CursorWeb) {
        if superview !== web {
            clear()
            web.addSubview(self,positioned:.above,relativeTo:nil)
        }
    }
    func clear(fallback:Bool=false) {
        target = -1
        active = -1
        isHidden=true
        picture.contents=nil
        if fallback { (superview as? CursorWeb)?.send("muciClassic.shareStage(false)") }
    }
    func layoutTile(_ geometry:String) {
        let values=geometry.split(separator:" ").compactMap {Double($0)}.map{CGFloat($0)}
        guard let host=superview,values.count==7,
              values.allSatisfy({$0.isFinite && abs($0)<32768}),
              CatAction(rawValue:Int(values[0])) != nil,
              (8...400).contains(values[3]), (8...400).contains(values[4]),
              (0...values[4]*1.5).contains(values[5]), (0.01...4).contains(values[6])
        else { clear();return }
        let index=Int(values[0])
        if target != index {clear()}
        target=index
        foot=values[5]
        scale=values[6]
        let top=host.isFlipped ? values[2] : host.bounds.height-values[2]-values[4]
        frame=CGRect(x:values[1],y:top,width:values[3],height:values[4])
    }
    func present(_ image:CGImage,density:CGFloat,anchor:[CGFloat]) {
        guard target>=0, anchor.count==4, anchor[0]==CGFloat(target),
              anchor.allSatisfy({$0.isFinite && abs($0)<4096}),
              (0.01...20).contains(anchor[3]), density.isFinite && density>0 else{return}
        let k=scale/anchor[3]
        let w=CGFloat(image.width)*k/density, h=CGFloat(image.height)*k/density
        picture.frame=CGRect(x:bounds.width/2-anchor[1]*k,y:bounds.height-foot+anchor[2]*k-h,width:w,height:h)
        picture.contents=image
        presented+=1
        if active != target {
            active=target
            isHidden=false
            (superview as? CursorWeb)?.send("muciClassic.usingStage(\(active))")
        }
    }
}
