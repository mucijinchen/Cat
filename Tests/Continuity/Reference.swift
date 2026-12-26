import AppKit
import QuartzCore

// A transparent panel using the same Space placement as the pet.
// Core Animation owns all motion. No pet, WebKit, event monitors,
// synthetic inputs or per-frame application work are involved.
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
guard let screen = NSScreen.main else {exit(2)}
let panel = NSPanel(contentRect:screen.frame,styleMask:[.borderless,.nonactivatingPanel],
                    backing:.buffered,defer:false)
panel.backgroundColor = .clear
panel.isOpaque = false
panel.hasShadow = false
panel.hidesOnDeactivate = false
panel.ignoresMouseEvents = true
panel.collectionBehavior = [.canJoinAllSpaces,.canJoinAllApplications,.fullScreenAuxiliary,.stationary,.ignoresCycle]
panel.level = .init(rawValue:Int(CGWindowLevelForKey(.cursorWindow))-1)
panel.animationBehavior = .none
panel.isReleasedWhenClosed = false
panel.canHide = false
panel.isExcludedFromWindowsMenu = true
let placement = OverlaySpace()
let view = NSView(frame:NSRect(origin:.zero,size:screen.frame.size))
view.wantsLayer = true
panel.contentView = view
guard let host = view.layer else {exit(2)}
let rotor = CALayer()
rotor.bounds = CGRect(x:0,y:0,width:144,height:144)
rotor.position = CGPoint(x:view.bounds.midX,y:view.bounds.midY)
host.addSublayer(rotor)
for (rect,color) in [(CGRect(x:32,y:63,width:91,height:18),NSColor.systemBlue),
                     (CGRect(x:104,y:55,width:34,height:34),NSColor.systemOrange),
                     (CGRect(x:20,y:47,width:21,height:21),NSColor.systemGreen)] {
    let shape = CALayer()
    shape.frame = rect
    shape.backgroundColor = color.cgColor
    shape.cornerRadius = rect.height/2
    rotor.addSublayer(shape)
}
let animation = CABasicAnimation(keyPath:"transform.rotation.z")
animation.fromValue = 0.0
animation.toValue = 2.0*Double.pi
animation.duration = 0.70
animation.repeatCount = .infinity
animation.timingFunction = CAMediaTimingFunction(name:.linear)
let hz = Float(max(1,screen.maximumFramesPerSecond))
animation.preferredFrameRateRange = CAFrameRateRange(minimum:min(hz,60),maximum:hz,preferred:hz)
panel.orderFrontRegardless()
placement?.include(panel)
rotor.add(animation,forKey:"rotate")
CATransaction.flush()
print("reference sample continuity active reference",placement == nil ? "AppKit" : "overlay")
fflush(stdout)
DispatchQueue.main.asyncAfter(deadline:.now()+35){exit(0)}
app.run()
