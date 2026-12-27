// Opt-in macOS measurement only. This executable is never shipped with Cat.
// This path samples a physical region rather than filtering by window.
// Require a single display, our opaque panel, and the scripted Cat window.
// Drop invalid pixels immediately. Store no images, audio or input events.
import AppKit
import ScreenCaptureKit
import CoreGraphics
import QuartzCore
import CoreMedia

let args=CommandLine.arguments
let test=args.count==2 && args[1]=="--check"
let name=args.count>1 ? args[1] : ""
let demo=name=="control"
let corner = !demo && args.count==6 && args.last=="--corner"
let exerciseReader=demo && args.count==4 && args.last=="--stall-reader"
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

// AppKit uses a bottom-left origin. A display sourceRect is in logical
// screen points from the top left. Reject any implicit full-screen crop,
// flipped bounds outside the screen, or a plate without an opaque margin.
func crop(_ rect:CGRect, display:CGRect, cover:CGRect)->CGRect? {
    guard display.origin == .zero, display.contains(cover), rect.integral == rect,
          rect.width>=128, rect.height>=128, rect.width<=896, rect.height<=512,
          cover.insetBy(dx:15,dy:15).contains(rect) else {return nil}
    let output=CGRect(x:rect.minX,y:display.height-rect.maxY,width:rect.width,height:rect.height)
    guard output != display, display.contains(output) else {return nil}
    return output
}

private let ticksToMS:Double = {
    var info=mach_timebase_info_data_t()
    mach_timebase_info(&info)
    return Double(info.numer)/Double(info.denom)/1e6
}()

// A callback may be delivered while the compositor is still writing
// its IOSurface. Never ask it to synchronise with an early CPU read.
// Only the pixel reader waits, for at most one 120 Hz refresh. A late
// packet proceeds immediately. Neither timestamp is adjusted.
func readDelayUS(presentation:Double, now:Double) -> UInt32 {
    let delay = presentation + 1 - now
    guard delay.isFinite, delay > 0 else { return 0 }
    return UInt32(min(delay * 1000, 8_000).rounded(.up))
}

// Only non-image aggregate timing and a changing sequence number leave this process.
final class PlateReader:NSObject, SCStreamOutput, SCStreamDelegate {
    // Only delivery is display-critical. Scanning already submitted
    // pixels should not displace the app or the next presentation.
    let queue=DispatchQueue(label:"plate.video",qos:.userInitiated)
    // The ScreenCaptureKit delivery queue must stay free while the GPU
    // finishes writing the cropped IOSurface. Read it in order on video.
    let delivery=DispatchQueue(label:"plate.delivery",qos:.userInteractive)
    // Leave room in the eight-surface pool for capture while validating
    // pixels. A consumer falling behind must fail the entire trial.
    private let slots=DispatchSemaphore(value:4)
    // A display callback can arrive before its display timestamp. Reading
    // that IOSurface immediately forces a CPU/GPU sync while the paired
    // window is still being composited. Defer just this lock by one
    // callback, keeping the real timestamps, order and four-slot bound.
    // Only the serial delivery queue owns this pending sample.
    private var pending: (CMSampleBuffer,SCStreamOutputType,Double)?
    private func submitPending() {
        guard let (buffer,type,arrival)=pending else {return}
        pending=nil
        queue.async { [self] in
            defer {slots.signal()}
            receive(buffer,type,arrival)
        }
    }
    let rect:CGRect
    private var serial=0,signature: UInt64=0
    private var lastReference = -1, reference = 0
    // The analysis queue consumes scalars, never an IOSurface or image.
    // Bound pending work even if a consumer stalls for many refreshes.
    private let analysis=DispatchQueue(label:"plate.analysis",qos:.userInitiated)
    private let available=DispatchSemaphore(value:32)
    private var lastStamp=0.0
    private var received=0
    private var rows=[Record]()
    private var requestedStop=false
    private var idle=[(Double,Double)]()
    private var dropped=0
    private let delays:[UInt32]=[44,56,67,85,116]
    private var delayed=0
    private var failure:String?
    var stop:((String)->Void)?
    init(_ r:CGRect) {
        rect=r
        rows.reserveCapacity(4200)
        super.init()
    }
    func fail(_ msg:String) {
        guard !requestedStop else {return}
        requestedStop=true
        failure=msg
        DispatchQueue.main.async { [weak self] in self?.stop?(msg) }
    }
    func stream(_ stream:SCStream,didStopWithError error:Error) {
        queue.async { [weak self] in self?.fail("display capture interrupted") }
    }
    func stream(_ stream:SCStream, didOutputSampleBuffer sampleBuffer:CMSampleBuffer, of type:SCStreamOutputType) {
        let arrival=ms()
        submitPending()
        guard slots.wait(timeout:.now()) == .success else {
            queue.async { [self] in fail("plate surface backlog") }
            return
        }
        pending=(sampleBuffer,type,arrival)
        let timestamp=(sampleBuffer.presentationTimeStamp.seconds-start)*1000
        if !timestamp.isFinite || arrival>=timestamp { submitPending() }
    }
    private func receive(_ sampleBuffer:CMSampleBuffer,_ type:SCStreamOutputType,_ arrival:Double) {
        guard !requestedStop else {return}
        guard type == .screen, sampleBuffer.isValid,
              let info=(CMSampleBufferGetSampleAttachmentsArray(sampleBuffer,createIfNecessary:false) as? [[SCStreamFrameInfo:Any]])?.first,
              let status=info[.status] as? Int else {fail("invalid screen packet");return}
        if status==SCFrameStatus.idle.rawValue {
            let pts=(sampleBuffer.presentationTimeStamp.seconds-start)*1000
            guard pts.isFinite else {fail("invalid idle packet");return}
            idle.append((arrival,pts))
            return
        }
        guard status==SCFrameStatus.complete.rawValue || status==SCFrameStatus.started.rawValue,
              let b=sampleBuffer.imageBuffer,sampleBuffer.presentationTimeStamp.isNumeric,
              CVPixelBufferGetPixelFormatType(b)==kCVPixelFormatType_32BGRA,
              let stamp=info[.displayTime] as? NSNumber else {
            dropped+=1
            fail("blank or incomplete display packet");return
        }
        // Use the actual compositor timestamp, not an AV session clock
        // or callback arrival. Reject a mismatch with the packet's PTS.
        let t=stamp.doubleValue*ticksToMS-start*1000
        let pts=(sampleBuffer.presentationTimeStamp.seconds-start)*1000
        guard t.isFinite,abs(pts-t)<0.01,t>lastStamp,abs(arrival-t)<250 else {
            fail("non-monotonic, mismatched or stale time");return
        }
        let w=CVPixelBufferGetWidth(b),h=CVPixelBufferGetHeight(b)
        let factor=Double(w)/rect.width
        guard factor==0.5, Int(rect.height*factor)==h else {
            fail("unexpected output size "+String(w)+"x"+String(h));return
        }
        let wait = readDelayUS(presentation:t, now:ms())
        if wait > 0 {usleep(wait)}
        guard CVPixelBufferLockBaseAddress(b,.readOnly)==kCVReturnSuccess else {fail("lock");return}
        defer {CVPixelBufferUnlockBaseAddress(b,.readOnly)}
        guard let src=CVPixelBufferGetBaseAddress(b) else {fail("format");return}
        let stride=CVPixelBufferGetBytesPerRow(b)
        guard let value=readImage(src:src,w:w,h:h,stride:stride,scale:factor,check:demo) else {
            fail("plate coverage or foreground invalid");return
        }
        lastStamp=t
        received+=1
        let finished=ms()
        guard available.wait(timeout:.now()) == .success else {
            fail("analysis backlog");return
        }
        analysis.async { [self] in
            defer { available.signal() }
            record(value,t,arrival,finished,w,h)
        }
    }
    private func record(_ value:(Int,UInt64,Int),_ t:Double,_ arrival:Double,
                        _ finished:Double,_ w:Int,_ h:Int) {
        if value.1 != signature || serial==0 {serial+=1;signature=value.1}
        if value.2 != lastReference {reference+=1;lastReference=value.2}
        rows.append(Record(t:t,arrived:arrival,finished:finished,pixels:value.0,serial:serial,reference:reference))
        // Optional synthetic control only. Do not perturb Cat or the
        // actual full-screen test. Block the consumer, not the producer.
        if exerciseReader, delayed<delays.count,
           t-rows[0].t >= 550+800*Double(delayed) {
            let delay=delays[delayed]
            delayed+=1
            log("reader stalled "+String(delay))
            usleep(delay*1000)
        }
        if rows.count==1 {log("format \(w)x\(h)")}
        if rows.count>=3 && serial==3 && rows[rows.count-2].serial<3 {log("pixels ready")}
    }
    func end()->String? {
        // stopCapture has completed. A last frame has no successor.
        delivery.sync {submitPending()}
        return queue.sync {
            requestedStop=true
            analysis.sync {}
            guard received==rows.count else {return "undrained observations"}
            for r in rows {
                print(r.arrived,"reference",r.t,r.reference)
                print(r.arrived,"frame",r.t,r.pixels,r.serial,r.arrived,r.finished)
            }
            for (entry,pts) in idle {print(entry,"status",pts,SCFrameStatus.idle.rawValue)}
            log("total \(rows.count) different \(serial) dropped \(dropped)")
            if exerciseReader && failure==nil {
                let gap=zip(rows,rows.dropFirst()).map { $1.t-$0.t }.max()
                guard delayed==delays.count, let gap, gap<=40 else {return "incomplete control or image gap above 40 ms"}
                log("control max-gap-ms "+String(gap))
            }
            return failure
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
    precondition(readDelayUS(presentation:10,now:7.5)==3500)
    precondition(readDelayUS(presentation:10,now:11)==0)
    precondition(readDelayUS(presentation:10,now:70)==0)
    precondition(readDelayUS(presentation:10,now:0)==8000)
    precondition(readDelayUS(presentation:.nan,now:0)==0)
    let frame=CGRect(x:0,y:0,width:1512,height:982)
    let source=CGRect(x:1320,y:321,width:128,height:128)
    let plate=source.insetBy(dx:-16,dy:-16)
    precondition(crop(source,display:frame,cover:plate)==CGRect(x:1320,y:533,width:128,height:128))
    precondition(crop(source,display:frame,cover:source)==nil)
    precondition(crop(source,display:frame,cover:plate.offsetBy(dx:0,dy:4))==nil)
    precondition(crop(frame,display:frame,cover:plate)==nil)
    precondition(crop(source,display:frame.offsetBy(dx:1,dy:0),cover:plate)==nil)
    precondition(crop(source.offsetBy(dx:0.5,dy:0),display:frame,cover:plate)==nil)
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
guard (demo ? args.count==3 || exerciseReader : args.count==5 || corner), ["control","spin","run"].contains(name),
      let duration=Double(args[2]), (2...30).contains(duration),
      (!exerciseReader || duration>=5),
      CGPreflightScreenCaptureAccess(), NSScreen.screens.count==1,
      let screen=NSScreen.main,screen.frame.origin == .zero,
      screen.frame.size==CGDisplayBounds(designated).size,
      CGDisplayIsActive(designated) != 0,CGDisplayIsAsleep(designated)==0 else {log("STOP initial state");exit(2)}
let screenFrame=screen.frame
let size = corner ? CGSize(width:320,height:288) : demo ? CGSize(width:128,height:128) :
      (name=="run" ? CGSize(width:896,height:512) : CGSize(width:256,height:288))
let center = corner ? CGPoint(x:screenFrame.maxX-210,y:screenFrame.maxY-210)
                    : CGPoint(x:demo ? screenFrame.maxX-64-size.width/2 : screenFrame.midX,y:screenFrame.midY)
let rect=CGRect(x:floor(center.x-size.width/2),y:floor(center.y-size.height/2),width:size.width,height:size.height)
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
          code.contains("window.continuityCorner = true;") == corner,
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
progress.preferredFrameRateRange=CAFrameRateRange(minimum:maximum,maximum:maximum,preferred:maximum)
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
var capture:SCStream?
var stopping=false
// Keep the guard visible until both observers drain. Removing it
// while the independent window is still sampling can induce a surface
// reconfiguration in the middle of the last measured second.
let coordinated = !demo
if coordinated && (ProcessInfo.processInfo.environment["CONTINUITY_ARM_PLATE"] != "1" ||
                    fcntl(3,F_GETFD) == -1) {
    log("STOP missing paired observer");exit(2)
}
var released = !coordinated
@MainActor func aligned()->Bool {
    guard panel.isVisible && panel.isOpaque && panel.alphaValue==1 && panel.frame == cover &&
        NSScreen.screens.count==1 && NSScreen.main?.frame==screenFrame &&
        CGMainDisplayID()==designated && CGDisplayIsActive(designated) != 0 &&
        CGDisplayIsAsleep(designated)==0 else {return false}
    return panel.frame.insetBy(dx:15,dy:15).contains(rect)
}
@MainActor func finish(_ reason:String="") {
    if stopping {return}
    stopping=true
    Task { @MainActor in
        var result=reason
        if let stream=capture {
            do { try await stream.stopCapture() }
            catch { if result.isEmpty {result="cannot stop display stream"} }
        }
        if let failure=inputReader.end() {result=failure}
        if coordinated && result.isEmpty {
            log("plate drained")
            let until = CACurrentMediaTime()+4
            while !released && CACurrentMediaTime()<until {
                try? await Task.sleep(nanoseconds:20_000_000)
            }
            if !released {result="missing window drain"}
        }
        if !result.isEmpty {log("STOP "+result)}
        panel.orderOut(nil)
        log("end")
        exit(result.isEmpty ? 0 : 2)
    }
}
let stopSignal=DispatchSource.makeSignalSource(signal:SIGTERM,queue:.main)
signal(SIGTERM,SIG_IGN)
stopSignal.setEventHandler{ MainActor.assumeIsolated {released=true;finish("terminated")} }
stopSignal.resume()
inputReader.stop={s in MainActor.assumeIsolated {finish(s)} }
panel.orderFrontRegardless()
placement?.include(panel)
panel.displayIfNeeded()
CATransaction.flush()
let observers=[NSApplication.didChangeScreenParametersNotification,NSWindow.didMoveNotification,NSWindow.didResizeNotification].map { n in
    NotificationCenter.default.addObserver(forName:n, object:n == NSApplication.didChangeScreenParametersNotification ? nil : panel, queue:.main){_ in
        MainActor.assumeIsolated { if !aligned(){finish("geometry changed")} }
    }
}
// Build the panel before the window reader starts measuring. The
// parent releases the display filter only once the same Cat window has
// delivered real pixels. Revalidate the geometry after waiting.
var waitingForWindow = coordinated
let windowSignal=DispatchSource.makeSignalSource(signal:SIGUSR1,queue:.main)
signal(SIGUSR1,SIG_IGN)
windowSignal.setEventHandler { MainActor.assumeIsolated {waitingForWindow=false} }
windowSignal.resume()
let activity=ProcessInfo.processInfo.beginActivity(options:[.userInitiatedAllowingIdleSystemSleep,.latencyCritical],reason:"Check test plate timing")
let settled = CACurrentMediaTime()+0.45
DispatchQueue.main.async {
    Task { @MainActor in
        do {
            guard aligned(), !stopping, CGPreflightScreenCaptureAccess() else {finish("not ready");return}
            let content=try await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true)
            guard !stopping, aligned(), content.displays.count==1, let display=content.displays.first,
                  display.displayID==designated,display.frame==screenFrame,
                  let region=crop(rect,display:display.frame,cover:panel.frame),
                  demo || pairedWindow()==target else {finish("setup or visible area");return}
            // The direct route measures the actual display composition inside
            // the matte. It must not use a window filter or the pet's ID as
            // an image source. Set and verify the crop before starting.
            let filter=SCContentFilter(display:display,excludingWindows:[])
            let config=SCStreamConfiguration()
            config.sourceRect=region
            config.captureResolution = .nominal
            config.width=Int(region.width)/2
            config.height=Int(region.height)/2
            config.queueDepth=8
            // The plate never waits for result processing to release
            // a captured surface. Accept every display update, including
            // the last refresh just before a native transition.
            config.minimumFrameInterval = .zero
            config.capturesAudio=false
            config.showsCursor=false
            config.pixelFormat=kCVPixelFormatType_32BGRA
            guard config.sourceRect==region, !config.capturesAudio, !config.showsCursor,
                  config.width*2==Int(rect.width),config.height*2==Int(rect.height) else {
                finish("invalid display crop");return
            }
            let stream=SCStream(filter:filter,configuration:config,delegate:inputReader)
            try stream.addStreamOutput(inputReader,type:.screen,sampleHandlerQueue:inputReader.delivery)
            // Finish display discovery and register the output while
            // the window reader is still preparing. Do not start capture
            // until the panel has settled and the same pet is delivering
            // images. Recheck the entire crop after the handshake.
            if waitingForWindow {
                // The peer is a separate SCStream, not a crop of the display
                // recording. Validate the identity again on this client's
                // shareable-content snapshot. Never fall back to another ID.
                guard let win = content.windows.first(where:{ $0.windowID==target }),
                      win.owningApplication?.processID==Int32(args[3]),
                      win.owningApplication?.bundleIdentifier=="local.march.MuciCat",
                      win.isOnScreen, win.windowLayer>1200, win.frame.width>500,
                      let peer=fdopen(3,"w") else {finish("missing paired test window or log");return}
                WindowLog.output=peer
                log("plate armed")
                Task { @MainActor in
                    do {
                        try await observeWindow(win,display:display,screen:screen,mode:name,duration:duration+2,
                                                independent:true,checkAlpha:true,paired:true,corner:corner)
                        fflush(peer)
                        released=true
                    } catch {
                        report("STOP window capture")
                        finish("window capture failed")
                    }
                }
            }
            while !stopping && (waitingForWindow || CACurrentMediaTime()<settled) {
                try await Task.sleep(nanoseconds:5_000_000)
            }
            guard aligned(), !stopping, CGPreflightScreenCaptureAccess(),
                  crop(rect,display:screenFrame,cover:panel.frame)==region,
                  demo || pairedWindow()==target else {finish("geometry or target changed");return}
            capture=stream
            log("mode plate base="+String(format:"%.6f",start*1000)+" sweep=1 clock=display interval-ms=0")
            log("wall "+String(format:"%.4f",wall*1000))
            let id=target.map(String.init) ?? "control"
            log("started "+id+" "+String(Int(size.width))+"x"+String(Int(size.height))+" plate")
            try await stream.startCapture()
            guard aligned(), !stopping else {finish("geometry changed");return}
            DispatchQueue.main.asyncAfter(deadline:.now()+duration){
                finish(!demo && pairedWindow() != target ? "target changed" : "")
            }
        } catch { finish("cannot start cropped display stream") }
    }
}
DispatchQueue.main.asyncAfter(deadline:.now()+duration+4){finish("timeout")}
app.run()
