// Opt-in macOS measurement only. This executable is never shipped with Cat.
// This path samples a physical region rather than filtering by window.
// Require a single display, our opaque panel, and the scripted Cat window.
// Drop invalid pixels immediately. Store no images, audio or input events.
import AppKit
import AVFoundation
import CoreGraphics
import QuartzCore
import CoreMedia

let args=CommandLine.arguments
let test=args.count==2 && args[1]=="--check"
let name=args.count>1 ? args[1] : ""
let demo=name=="control"
let designated=CGMainDisplayID()
let start=CACurrentMediaTime()
let wall=Date.timeIntervalSinceReferenceDate+Date.timeIntervalBetween1970AndReferenceDate
func ms()->Double{(CACurrentMediaTime()-start)*1000}
func log(_ info:String){ print(ms(),info);fflush(stdout) }

struct Record {
    let t: Double
    let arrived: Double
    let finished: Double
    let pixels: Int
    let serial: Int
    let reference: Int
}

// Only non-image aggregate timing and a changing sequence number leave this process.
final class PlateReader:NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    let queue=DispatchQueue(label:"plate.video",qos:.userInteractive)
    let session=AVCaptureSession()
    let out=AVCaptureVideoDataOutput()
    let rect:CGRect
    private var serial=0,signature: UInt64=0
    private var lastReference = -1, reference = 0
    private var rows=[Record]()
    private var requestedStop=false
    private var dropped=0
    var stop:((String)->Void)?
    init(_ r:CGRect) {rect=r;super.init()}
    func startInput(hz:Int32,backing:CGFloat)->Bool {
        guard CGPreflightScreenCaptureAccess(),let input=AVCaptureScreenInput(displayID:designated) else { return false }
        input.cropRect=rect
        input.capturesMouseClicks=false
        input.capturesCursor=false
        input.minFrameDuration=CMTime(value:1,timescale:hz)
        // Crop before resampling. Half a pixel per point is sufficient
        // for the 4 pt sweep and leaves the sampled area unchanged.
        guard backing==1 || backing==2 else {return false}
        input.scaleFactor=0.5/backing
        guard input.cropRect==rect,!input.capturesCursor,!input.capturesMouseClicks,session.canAddInput(input) else {return false}
        session.addInput(input)
        out.alwaysDiscardsLateVideoFrames=false
        out.videoSettings=[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA]
        out.setSampleBufferDelegate(self,queue:queue)
        guard session.canAddOutput(out) else {return false}
        session.addOutput(out)
        guard session.inputs.count==1 && session.outputs.count==1 && input.cropRect==rect else {return false}
        rows.reserveCapacity(4200)
        return true
    }
    func fail(_ msg:String) {
        guard !requestedStop else {return}
        requestedStop=true
        DispatchQueue.main.async { [weak self] in self?.stop?(msg) }
    }
    func captureOutput(_ output:AVCaptureOutput, didDrop sampleBuffer:CMSampleBuffer, from connection:AVCaptureConnection){
        dropped+=1
    }
    func captureOutput(_ output:AVCaptureOutput, didOutput sampleBuffer:CMSampleBuffer, from connection:AVCaptureConnection) {
        guard !requestedStop else {return}
        let arrival=ms()
        guard let b=sampleBuffer.imageBuffer,sampleBuffer.isValid,sampleBuffer.presentationTimeStamp.isNumeric,
              CVPixelBufferGetPixelFormatType(b)==kCVPixelFormatType_32BGRA,
              let clock=session.synchronizationClock else {fail("invalid timing or format");return}
        let stamp=CMSyncConvertTime(sampleBuffer.presentationTimeStamp,from:clock,to:CMClockGetHostTimeClock())
        let t=(stamp.seconds-start)*1000
        guard stamp.isNumeric,t.isFinite,t>0,t>=(rows.last?.t ?? 0),abs(arrival-t)<250 else {
            fail("non-monotonic or stale time");return
        }
        let w=CVPixelBufferGetWidth(b),h=CVPixelBufferGetHeight(b)
        let factor=Double(w)/rect.width
        guard Int(rect.height*factor)==h,[0.5,1.0,2.0].contains(factor) else {
            fail("unexpected output size "+String(w)+"x"+String(h));return
        }
        guard CVPixelBufferLockBaseAddress(b,.readOnly)==kCVReturnSuccess else {fail("lock");return}
        defer {CVPixelBufferUnlockBaseAddress(b,.readOnly)}
        guard let src=CVPixelBufferGetBaseAddress(b) else {fail("format");return}
        let stride=CVPixelBufferGetBytesPerRow(b)
        guard let value=readImage(src:src,w:w,h:h,stride:stride,scale:factor,check:demo) else {
            fail("plate coverage or foreground invalid");return
        }
        if value.1 != signature || serial==0 {serial+=1;signature=value.1}
        if value.2 != lastReference {reference+=1;lastReference=value.2}
        rows.append(Record(t:t,arrived:arrival,finished:ms(),pixels:value.0,serial:serial,reference:reference))
        if rows.count==1 {log("format \(w)x\(h)")}
        if rows.count>=3 && serial==3 && rows[rows.count-2].serial<3 {log("pixels ready")}
    }
    func end() {
        queue.sync {
            requestedStop=true
            for r in rows {
                print(r.arrived,"reference",r.t,r.reference)
                print(r.arrived,"frame",r.t,r.pixels,r.serial,r.arrived,r.finished)
            }
            log("total \(rows.count) different \(serial) dropped \(dropped)")
        }
    }
}

// All four sides have an indigo guard band. The inner matte is blue-green.
// Reject foreign borders and unexpected foreground; never log pixel values.
func readImage(src:UnsafeMutableRawPointer,w:Int,h:Int,stride:Int,scale:Double,check:Bool)->(Int,UInt64,Int)? {
    @inline(__always) func rgb(_ val:UInt32)->(Int,Int,Int) {
        (Int((val>>16)&255),Int((val>>8)&255),Int(val&255))
    }
    @inline(__always) func difference(_ p:UInt32,_ q:UInt32)->Int {
        let a=rgb(p),b=rgb(q)
        return abs(a.0-b.0)+abs(a.1-b.1)+abs(a.2-b.2)
    }
    let border=Int(20*scale),gap=Int(4*scale)
    guard w>border*4 && h>border*4, gap>=2 else {return nil}
    @inline(__always) func line(_ y:Int)->UnsafeMutablePointer<UInt32> {
        src.advanced(by:y*stride).assumingMemoryBound(to:UInt32.self)
    }
    let outside=line(gap)[gap],inside=line(border+gap*2)[border+gap*2]
    let a=rgb(outside),b=rgb(inside)
    guard a.2>a.1+40 && a.0>a.1+18 && b.2>b.0+50 && b.1>b.0+30 && difference(outside,inside)>110 else {return nil}
    let step=max(1,Int(scale))
    for x in Swift.stride(from:gap,to:w-gap,by:step){
        if difference(line(gap)[x],outside)>40 || difference(line(h-gap-1)[x],outside)>40 {return nil}
    }
    for y in Swift.stride(from:gap,to:h-gap,by:step){
        let row=line(y)
        if difference(row[gap],outside)>40 || difference(row[w-gap-1],outside)>40 {return nil}
    }
    // The independent sweep is entirely inside the 20 pt guard band.
    // Detect its motion separately, outside the pet's hash and bounds.
    // A moving sweep must never make a blank or stalled pet pass.
    let offset=Int(13*scale)
    var lo=w, hi=0, lit=0
    for y in [offset,h-1-offset] {
        let row=line(y)
        for x in gap*3..<(w-gap*3) {
            let c=rgb(row[x])
            if min(c.0,c.1,c.2)>195 {
                lo=min(lo,x);hi=max(hi,x);lit+=1
            }
        }
    }
    guard lit>=Int(9*scale),lit<=Int(16*scale),hi-lo+1==lit else {return nil}
    var hash:UInt64=0, count=0, minX=w, minY=h, maxX=0, maxY=0
    let m=border+gap
    for y in Swift.stride(from:m,to:h-m,by:step){
        let row=line(y)
        for x in Swift.stride(from:m,to:w-m,by:step) {
            let px=row[x]
            if difference(px,inside)<54 {continue}
            count+=1
            minX=min(x,minX);maxX=max(x,maxX);minY=min(y,minY);maxY=max(y,maxY)
            hash=hash &* 31 &+ UInt64(px) &+ UInt64(y*w+x)
        }
    }
    let area=Double(count*step*step)/(scale*scale)
    guard minX>m+gap && minY>m+gap && maxX<w-m-gap && maxY<h-m-gap,
          area>=30 && area < (check ? 1800 : 9000),
          Double(maxX-minX)<180*scale,Double(maxY-minY)<180*scale else {return nil}
    return (count,hash,lo+hi)
}

if test {
    for scale in [0.5,1.0,2.0] {
        func px(_ points:Int)->Int {Int(Double(points)*scale)}
        let w=px(128),h=w,border=px(20),gap=px(4)
        var buf=[UInt32](repeating:0xff593a95,count:w*h)
        for y in border..<h-border{for x in border..<w-border{buf[y*w+x]=0xff227f92}}
        func read()->(Int,UInt64,Int)?{
            buf.withUnsafeMutableBytes{ bytes in readImage(src:bytes.baseAddress!,w:w,h:h,stride:w*4,scale:scale,check:true)}
        }
        let marker=w*px(13)
        for x in px(28)..<px(42) {buf[marker+x]=0xffffffff}
        precondition(read()==nil)
        for y in px(36)..<px(56){for x in px(58)..<px(68){buf[y*w+x]=0xff111111}}
        let first=read()!
        precondition(first.0==(scale==0.5 ? 50 : 200))
        for x in px(28)..<px(42) {buf[marker+x]=0xff593a95}
        precondition(read()==nil)
        for x in px(60)..<px(74) {buf[marker+x]=0xffffffff}
        let next=read()!
        precondition(next.0==first.0 && next.1==first.1 && next.2 != first.2)
        buf[marker+px(65)]=0xff593a95
        precondition(read()==nil)
        buf[marker+px(65)]=0xffffffff
        for index in [gap*w+px(62),px(76)*w+gap,(h-1-gap)*w+px(52),px(42)*w+w-1-gap,px(26)*w+px(26)] {
            let old=buf[index];buf[index]=0xffffffff
            precondition(read()==nil)
            buf[index]=old
        }
    }
    print("PASS plate bounds, uncovered, blank, independent sweep and occlusion tests")
    exit(0)
}
guard ProcessInfo.processInfo.environment["CONTINUITY_PLATE"] == "1" else {log("STOP opt in required");exit(2)}
let app=NSApplication.shared
guard (demo ? args.count==3 : args.count==5), ["control","spin","run"].contains(name),
      let duration=Double(args[2]), (2...30).contains(duration),
      CGPreflightScreenCaptureAccess(), NSScreen.screens.count==1,
      let screen=NSScreen.main,screen.frame.origin == .zero,
      screen.frame.size==CGDisplayBounds(designated).size,
      CGDisplayIsActive(designated) != 0,CGDisplayIsAsleep(designated)==0 else {log("STOP initial state");exit(2)}
let screenFrame=screen.frame
let size = demo ? CGSize(width:128,height:128) :
      (name=="run" ? CGSize(width:896,height:512) : CGSize(width:256,height:288))
let rect=CGRect(x:demo ? floor(screenFrame.width-size.width-64) : floor((screenFrame.width-size.width)/2),
                y:floor((screenFrame.height-size.height)/2),width:size.width,height:size.height)
let cover=rect.insetBy(dx:-16,dy:-16)
guard screenFrame.insetBy(dx:20,dy:40).contains(cover),cover.contains(rect) else {log("STOP bounds");exit(2)}
// A display region and a filtered stream have different acquisition
// paths. Bind the plate to the exact disposable app in this test folder,
// using the foreground window ID already located by the independent stream.
func pairedWindow() -> CGWindowID? {
    guard !demo, let pid=Int32(args[3]), pid>0, let window=CGWindowID(args[4]), window>0,
          let process=NSRunningApplication(processIdentifier:pid), !process.isTerminated,
          process.bundleIdentifier=="local.march.MuciCat",
          let url=process.bundleURL?.resolvingSymlinksInPath(),
          url.path==URL(fileURLWithPath:FileManager.default.currentDirectoryPath)
            .appendingPathComponent("Cat.app").resolvingSymlinksInPath().path,
          let code=try? String(contentsOf:url.appendingPathComponent("Contents/Resources/measure.js"),encoding:.utf8),
          code.contains("window.continuityMode=\""+name+"\";"),
          let info=CGWindowListCopyWindowInfo(.optionIncludingWindow,window) as? [[String:Any]],
          info.count==1, let item=info.first,
          (item[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value==pid,
          (item[kCGWindowNumber as String] as? NSNumber)?.uint32Value==window,
          let level=item[kCGWindowLayer as String] as? Int, level>1200
    else {return nil}
    return window
}
let target=pairedWindow()
if !demo && target==nil {log("STOP not the paired test window");exit(2)}
app.setActivationPolicy(.accessory)
let spaces = NSWorkspace.shared.notificationCenter.addObserver(
    forName:NSWorkspace.activeSpaceDidChangeNotification,object:nil,queue:.main) { _ in log("SPACE") }
let panel=NSPanel(contentRect:cover,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
let rim=NSColor(srgbRed:0.46,green:0.19,blue:0.64,alpha:1)
let shade=NSColor(srgbRed:0.105,green:0.49,blue:0.56,alpha:1)
panel.hasShadow=false
panel.isOpaque=true
panel.backgroundColor=rim
panel.hidesOnDeactivate=false
panel.ignoresMouseEvents=true
panel.isReleasedWhenClosed=false
panel.canHide=false
panel.collectionBehavior=[.canJoinAllSpaces,.canJoinAllApplications,.stationary,.fullScreenAuxiliary,.ignoresCycle]
panel.animationBehavior = .none
panel.level = .init(rawValue:Int(CGWindowLevelForKey(.cursorWindow))-2)
let view=NSView(frame:CGRect(origin:.zero,size:cover.size))
view.wantsLayer=true
panel.contentView=view
let fill=CALayer()
fill.frame=view.bounds.insetBy(dx:36,dy:36)
fill.backgroundColor=shade.cgColor
view.layer!.backgroundColor=rim.cgColor
view.layer!.addSublayer(fill)
// A small linear reference in the rim keeps a known animation on
// screen even during a stationary pose. Only the capture can observe it.
// Do not put it in the pet window or use its changes as pet samples.
let sweep=CALayer()
sweep.bounds=CGRect(x:0,y:0,width:14,height:4)
sweep.position=CGPoint(x:40,y:29)
sweep.backgroundColor=NSColor.white.cgColor
view.layer!.addSublayer(sweep)
let progress=CABasicAnimation(keyPath:"position.x")
progress.fromValue=40
progress.toValue=cover.width-40
progress.duration=Double(cover.width-80)/210
progress.repeatCount = .infinity
progress.timingFunction=CAMediaTimingFunction(name:.linear)
let maximum=Float(max(1,screen.maximumFramesPerSecond))
progress.preferredFrameRateRange=CAFrameRateRange(minimum:min(60,maximum),maximum:maximum,preferred:maximum)
sweep.add(progress,forKey:"plate.reference")
if demo {
    let rotor=CALayer()
    rotor.bounds=CGRect(x:0,y:0,width:64,height:64)
    rotor.position=CGPoint(x:fill.bounds.midX,y:fill.bounds.midY)
    fill.addSublayer(rotor)
    let mark=CALayer()
    mark.frame=CGRect(x:11,y:27,width:49,height:10)
    mark.backgroundColor=NSColor.white.cgColor
    mark.cornerRadius=5
    rotor.addSublayer(mark)
    let a=CABasicAnimation(keyPath:"transform.rotation.z")
    a.fromValue=0;a.toValue=2*Double.pi;a.duration=0.93;a.repeatCount = .infinity
    a.preferredFrameRateRange=CAFrameRateRange(minimum:60, maximum:120, preferred:120)
    a.timingFunction=CAMediaTimingFunction(name:.linear)
    rotor.add(a,forKey:"plate.control")
}
let placement = demo ? nil : OverlaySpace(level:9)
if !demo && placement==nil {log("STOP no dedicated plane");exit(2)}
let inputReader=PlateReader(rect)
let av=DispatchQueue(label:"plate.session",qos:.userInitiated)
var stopping=false
@MainActor func aligned()->Bool {
    guard panel.isVisible && panel.isOpaque && panel.alphaValue==1 && panel.frame == cover &&
        NSScreen.screens.count==1 && NSScreen.main?.frame==screenFrame &&
        CGMainDisplayID()==designated && CGDisplayIsActive(designated) != 0 &&
        CGDisplayIsAsleep(designated)==0 else {return false}
    return panel.frame.insetBy(dx:15,dy:15).contains(rect)
}
func finish(_ reason:String="") {
    if stopping {return}
    stopping=true
    av.async {
        inputReader.session.stopRunning()
        inputReader.end()
        DispatchQueue.main.async {
            if !reason.isEmpty {log("STOP "+reason)}
            panel.orderOut(nil)
            log("end")
            exit(reason.isEmpty ? 0 : 2)
        }
    }
}
let stopSignal=DispatchSource.makeSignalSource(signal:SIGTERM,queue:.main)
signal(SIGTERM,SIG_IGN)
stopSignal.setEventHandler{finish("terminated")}
stopSignal.resume()
inputReader.stop={s in finish(s)}
panel.orderFrontRegardless()
placement?.include(panel)
panel.displayIfNeeded()
CATransaction.flush()
let observers=[NSApplication.didChangeScreenParametersNotification,NSWindow.didMoveNotification,NSWindow.didResizeNotification].map { n in
    NotificationCenter.default.addObserver(forName:n, object:n == NSApplication.didChangeScreenParametersNotification ? nil : panel, queue:.main){_ in
        MainActor.assumeIsolated { if !aligned(){finish("geometry changed")} }
    }
}
let activity=ProcessInfo.processInfo.beginActivity(options:[.userInitiatedAllowingIdleSystemSleep,.latencyCritical],reason:"Check test plate timing")
DispatchQueue.main.asyncAfter(deadline:.now()+0.45) {
    guard aligned(), !stopping, inputReader.startInput(hz:Int32(max(30,min(120,screen.maximumFramesPerSecond))),backing:screen.backingScaleFactor) else {finish("setup or visible area");return}
    log("mode plate base="+String(format:"%.6f",start*1000)+" sweep=1")
    log("wall "+String(format:"%.4f",wall*1000))
    if !demo && pairedWindow() != target {finish("pair changed");return}
    let id=target.map(String.init) ?? "control"
    log("started "+id+" "+String(Int(size.width))+"x"+String(Int(size.height))+" plate")
    av.async {
        inputReader.session.startRunning()
        DispatchQueue.main.async {
            guard inputReader.session.isRunning && aligned() else {finish("session");return}
            DispatchQueue.main.asyncAfter(deadline:.now()+duration){
                finish(!demo && pairedWindow() != target ? "target changed" : "")
            }
        }
    }
}
DispatchQueue.main.asyncAfter(deadline:.now()+duration+4){finish("timeout")}
app.run()
