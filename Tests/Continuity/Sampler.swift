// ScreenCaptureKit observer for the disposable Cat test process only.
// A different process owns the test windows and changes Spaces. No UI
// work, file I/O or logging on the sample queue. No images are saved.
import AppKit
import ScreenCaptureKit
import QuartzCore
import CoreMedia

let clock = CACurrentMediaTime()
let wall = Date().timeIntervalSince1970*1000
func ms() -> Double { (CACurrentMediaTime() - clock) * 1000 }
func report(_ text:String) {
    print(String(format:"%.2f ",ms())+text)
    fflush(stdout)
}

// Keep the display link separate from the stream. It observes refresh
// opportunities, not image evidence. Never use its ticks to fill a gap.
final class RefreshLog: NSObject {
    private var ticks = [(Double, Double, Double)]()
    @objc func tick(_ link: CADisplayLink) {
        ticks.append((ms(), (link.timestamp-clock)*1000, (link.targetTimestamp-clock)*1000))
    }
    func write() {
        for (arrival, t, target) in ticks { print(arrival,"refresh",t,target) }
    }
}

// During solo measurements the pet's last native keyframe may be the
// last animation on the display. Keep the same independent compositor
// workload as the plate rim during the switch back to WebKit. This
// separate non-activating window is never in the SCWindow filter.
@MainActor
func soloReference(on screen: NSScreen) -> NSPanel {
    let rect = CGRect(x:screen.frame.maxX-242, y:screen.frame.maxY-354, width:64, height:4)
    let strip = NSPanel(contentRect:rect,styleMask:[.borderless,.nonactivatingPanel],
                        backing:.buffered,defer:false)
    strip.ignoresMouseEvents = true
    strip.hasShadow = false
    strip.hidesOnDeactivate = false
    strip.isReleasedWhenClosed = false
    strip.animationBehavior = .none
    strip.level = .floating
    strip.collectionBehavior = [.stationary,.ignoresCycle]
    strip.backgroundColor = NSColor(srgbRed:0.46,green:0.19,blue:0.64,alpha:1)
    let view = NSView(frame:CGRect(origin:.zero,size:rect.size))
    strip.contentView = view
    view.wantsLayer = true
    let mark = CALayer()
    mark.frame = CGRect(x:0,y:0,width:8,height:4)
    mark.backgroundColor = NSColor.white.cgColor
    view.layer!.addSublayer(mark)
    let move = CABasicAnimation(keyPath:"position.x")
    move.fromValue = 4
    move.toValue = 60
    move.duration = 0.4
    move.autoreverses = true
    move.repeatCount = .infinity
    move.timingFunction = CAMediaTimingFunction(name:.linear)
    let maximum = Float(max(1,screen.maximumFramesPerSecond))
    move.preferredFrameRateRange = CAFrameRateRange(minimum:maximum,maximum:maximum,preferred:maximum)
    mark.add(move,forKey:"solo.reference")
    strip.orderFrontRegardless()
    return strip
}

private let ticksToMS: Double = {
    var info = mach_timebase_info_data_t()
    mach_timebase_info(&info)
    return Double(info.numer)/Double(info.denom)/1e6
}()

struct Reading {
    let entry: Double
    let pts: Double
    let status: Int
    var display: Double?
    var begin = 0.0, locked = 0.0, end = 0.0
    var opacity = 0, count = 0, hash:UInt32 = 0, alpha:UInt32 = 0
    var left = Int.max, right = 0
    func write() {
        if let display { print(entry,"display",pts,display,status) }
        if end == 0 {
            print(entry,"status",pts,status)
        } else {
            print(entry,"read",pts,begin,locked,end)
            print(entry,"frame",pts,opacity,count,hash,alpha,left,right,entry,end)
        }
    }
}

final class Sampler: NSObject, SCStreamOutput, SCStreamDelegate {
    let queue = DispatchQueue(label:"cat.test.samples",qos:.userInteractive)
    private struct Pending: @unchecked Sendable {
        // The capture queue transfers a retained, read-only image to
        // exactly one serial reader. No mutations of the buffer are made.
        let row: Reading
        let image: CVPixelBuffer?
    }
    private let reader = DispatchQueue(label:"cat.test.read",qos:.userInteractive)
    private let slots = DispatchSemaphore(value:2)
    private var previous: Pending?
    private let pipeline: Bool
    private var samples = [Reading]()
    private var primed = false
    var checkSubjectBounds = false
    private var clipped = false
    private let alphaCheck: Bool
    init(pipeline: Bool, alphaCheck: Bool = false) {
        self.pipeline = pipeline
        self.alphaCheck = alphaCheck
        super.init()
        samples.reserveCapacity(alphaCheck ? 4 : 2400)
    }
    private func enqueue(_ job: Pending) {
        // With one prior frame and two reader slots, the stream always
        // has free surfaces. Backpressure must never drop recorded data.
        slots.wait()
        reader.async { [self] in
            defer { slots.signal() }
            read(job)
        }
    }
    func stream(_ stream:SCStream, didStopWithError error:Error) {
        report("STOP "+error.localizedDescription)
        exit(3)
    }
    func stream(_ stream:SCStream, didOutputSampleBuffer buffer:CMSampleBuffer, of type:SCStreamOutputType) {
        let entry = ms()
        guard type == .screen, buffer.isValid, buffer.presentationTimeStamp.isNumeric else {return}
        let pts = (buffer.presentationTimeStamp.seconds-clock)*1000
        let info = (CMSampleBufferGetSampleAttachmentsArray(buffer,createIfNecessary:false) as? [[SCStreamFrameInfo:Any]])?.first
        let status = info?[.status] as? Int ?? -1
        var reading = Reading(entry:entry,pts:pts,status:status)
        if let absolute = info?[.displayTime] as? NSNumber {
            reading.display = absolute.doubleValue * ticksToMS - clock * 1000
        }
        ingest(reading, image:buffer.imageBuffer)
    }
    func ingest(_ reading: Reading, image: CVPixelBuffer?) {
        let pending = Pending(row:reading,image:image)
        // The callback can precede GPU completion by almost a full
        // refresh, even at 120 Hz. Locking the IOSurface immediately
        // stalls capture. Let the next callback advance the producer
        // before reading this frame. Preserve its *original* PTS.
        if pipeline {
            if let previous { enqueue(previous) }
            // A packet delayed by more than a 120 Hz refresh is
            // usually already complete. Drain bursts in arrival order
            // instead of holding the last surface until the next frame.
            if reading.entry-reading.pts >= 10 {
                previous = nil
                enqueue(pending)
            } else {
                previous = pending
            }
        } else {
            read(pending)
        }
    }
    private func read(_ job: Pending) {
        var reading = job.row
        defer {samples.append(reading)}
        guard reading.status == SCFrameStatus.complete.rawValue || reading.status == SCFrameStatus.started.rawValue,
              let b = job.image else {return}
        if alphaCheck && (CVPixelBufferGetWidth(b) != 16 || CVPixelBufferGetHeight(b) != 16
                || CVPixelBufferGetPixelFormatType(b) != kCVPixelFormatType_32BGRA) { return }
        reading.begin = ms()
        guard CVPixelBufferLockBaseAddress(b,.readOnly)==kCVReturnSuccess else {return}
        reading.locked = ms()
        defer { CVPixelBufferUnlockBaseAddress(b,.readOnly) }
        guard let address = CVPixelBufferGetBaseAddress(b) else {return}
        let w = CVPixelBufferGetWidth(b), h = CVPixelBufferGetHeight(b), stride = CVPixelBufferGetBytesPerRow(b)
        for y in 0..<h {
            let row = address.advanced(by:y*stride).assumingMemoryBound(to:UInt32.self)
            for x in 0..<w {
                let v = row[x], a = v >> 24
                if a == 0 {continue}
                reading.alpha = max(a,reading.alpha)
                if a > 32 {
                    if checkSubjectBounds && (x==0 || x==w-1 || y==0 || y==h-1) { clipped = true }
                    reading.opacity += 1
                    reading.left = min(x,reading.left)
                    reading.right = max(x,reading.right)
                }
                reading.count += 1
                reading.hash = (reading.hash &* 31) &+ v &+ UInt32(y*w+x)
            }
        }
        reading.end = ms()
        // A process can be running long before the capture service has
        // delivered a pixel. Keep all warm-up data, including any blanks.
        // Emit this one-shot notification off the sample queue.
        if !alphaCheck && !primed && reading.opacity > 0 {
            primed = true
            DispatchQueue.main.async { report("pixels ready") }
        }
    }
    func hasCornerResult() -> Bool {
        precondition(alphaCheck && !pipeline)
        return queue.sync { samples.contains { $0.status != SCFrameStatus.idle.rawValue } }
    }
    func finish() -> [Reading] {
        queue.sync {
            if let previous { enqueue(previous) }
            previous = nil
            reader.sync {}
            return samples
        }
    }
    func write() {
        for r in finish() {r.write()}
        if clipped { report("STOP clipped subject in window capture"); exit(3) }
        report("end")
    }
}

// The scripted overlay reserves the top left corner. Check that the
// window filter preserves transparency before requesting any Cat pixels.
// This one-shot test has separate records and cannot signal "pixels ready"
// or contribute images to the continuity measurement.
func validCorner(_ rows: [Reading]) -> Bool {
    rows.contains { $0.end > 0 } && rows.allSatisfy {
        if $0.status == SCFrameStatus.idle.rawValue { return $0.end == 0 }
        return ($0.status == SCFrameStatus.complete.rawValue || $0.status == SCFrameStatus.started.rawValue)
            && $0.end > 0 && $0.count == 0 && $0.alpha == 0
    }
}

@MainActor func checkCorner(_ window: SCWindow) async throws {
    let config = SCStreamConfiguration()
    config.width = 16
    config.height = 16
    config.sourceRect = CGRect(x:0, y:0, width:16, height:16)
    config.captureResolution = .nominal
    config.showsCursor = false
    config.capturesAudio = false
    config.shouldBeOpaque = false
    config.backgroundColor = CGColor.clear
    config.ignoreShadowsSingleWindow = true
    config.minimumFrameInterval = .zero
    config.pixelFormat = kCVPixelFormatType_32BGRA
    let probe = Sampler(pipeline:false, alphaCheck:true)
    let stream = SCStream(filter:SCContentFilter(desktopIndependentWindow:window),
                          configuration:config, delegate:probe)
    try stream.addStreamOutput(probe, type:.screen, sampleHandlerQueue:probe.queue)
    let begin = ms()
    try await stream.startCapture()
    // startCapture may finish before the first callback. Wait only for
    // delivery, never for a subsequent frame to replace a failed read.
    for _ in 0..<100 {
        if probe.hasCornerResult() { break }
        try await Task.sleep(nanoseconds:2_000_000)
    }
    try await stream.stopCapture()
    let rows = probe.finish()
    for row in rows {
        print(row.entry,"corner",row.pts,row.status,row.count,row.end)
    }
    guard validCorner(rows) else { report("STOP invalid transparent corner"); exit(3) }
    report("corner-verified "+String(window.windowID)+" "+String(ms()-begin))
}

// Exercise the real pixel reader without a window, capture access or a
// display. Include idle packets, blank images and a final non-empty frame.
if CommandLine.arguments.dropFirst().elementsEqual(["--check-reader"]) {
    let complete = SCFrameStatus.complete.rawValue, idle = SCFrameStatus.idle.rawValue
    for pipeline in [false,true] {
        let probe = Sampler(pipeline:pipeline)
        probe.queue.sync {
            for i in 1...2048 {
                let status = i % 7 == 0 ? idle : complete
                let pts = Double(i)*16.5
                // Exercise delayed bursts, their boundary and the held tail.
                let lag = [0.0, 9.5, 10, 116, 61, 27, 3, 1][(i-1)%8]
                let sample = Reading(entry:pts+lag,pts:pts,status:status)
                var buffer: CVPixelBuffer?
                precondition(CVPixelBufferCreate(nil,4,4,kCVPixelFormatType_32BGRA,nil,&buffer) == kCVReturnSuccess)
                let image = buffer!
                precondition(CVPixelBufferLockBaseAddress(image,[]) == kCVReturnSuccess)
                let bytes = CVPixelBufferGetBaseAddress(image)!
                memset(bytes,0,CVPixelBufferGetBytesPerRow(image)*4)
                if i % 11 != 0 {
                    bytes.storeBytes(of:UInt32(0xff000000)+UInt32(i),as:UInt32.self)
                }
                CVPixelBufferUnlockBaseAddress(image,[])
                probe.ingest(sample,image:image)
            }
        }
        let rows = probe.finish()
        precondition(rows.count == 2048)
        for (index,r) in rows.enumerated() {
            let i = index+1
            precondition(r.pts == Double(i)*16.5)
            if i % 7 == 0 { precondition(r.status == idle && r.end == 0) }
            else {
                precondition(r.status == complete && r.end >= r.locked && r.locked >= r.begin)
                precondition(r.opacity == (i % 11 == 0 ? 0 : 1))
                precondition(r.hash == (i % 11 == 0 ? 0 : UInt32(0xff000000)+UInt32(i)))
            }
        }
    }
    // The preflight uses a distinct size and must reject even alpha 1.
    func cornerRead(_ size: Int, _ alpha: UInt32) -> Reading {
        let probe = Sampler(pipeline:false, alphaCheck:true)
        var image: CVPixelBuffer?
        precondition(CVPixelBufferCreate(nil,size,size,kCVPixelFormatType_32BGRA,nil,&image)==kCVReturnSuccess)
        let b = image!
        precondition(CVPixelBufferLockBaseAddress(b,[]) == kCVReturnSuccess)
        memset(CVPixelBufferGetBaseAddress(b)!,0,CVPixelBufferGetBytesPerRow(b)*size)
        CVPixelBufferGetBaseAddress(b)!.storeBytes(of:alpha << 24,as:UInt32.self)
        CVPixelBufferUnlockBaseAddress(b,[])
        let now = ms()
        probe.queue.sync { probe.ingest(Reading(entry:now,pts:now,status:complete),image:b) }
        precondition(probe.hasCornerResult())
        return probe.finish()[0]
    }
    let clear = cornerRead(16,0)
    let packet = Reading(entry:2,pts:2,status:idle)
    precondition(validCorner([clear,packet]))
    precondition(!validCorner([]) && !validCorner([packet]))
    for invalid in [Reading(entry:1,pts:1,status:complete),
                    Reading(entry:1,pts:1,status:SCFrameStatus.blank.rawValue),
                    cornerRead(16,1),cornerRead(16,255),cornerRead(32,0)] {
        precondition(!validCorner([invalid,clear]))
    }
    print("PASS 4096 direct and pipelined pixel records, including timestamps, idle packets, blanks and tail")
    exit(0)
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let listener = NSWorkspace.shared.notificationCenter.addObserver(
    forName:NSWorkspace.activeSpaceDidChangeNotification,object:nil,queue:.main){_ in report("SPACE")}
// Capture must keep running when its test app loses foreground status.
let activity = ProcessInfo.processInfo.beginActivity(options:[.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason:"Measure Cat window continuity")
let args = CommandLine.arguments
let solo = args.count == 6 && args[5] == "--solo"
let checkAlpha = args.count == 6 && (args[5] == "--check-alpha" || solo) && args[1] == "window" && args[4] != "reference"
guard (args.count == 5 || checkAlpha), ["spin","run","reference"].contains(args[4]), ["live", "window"].contains(args[1]), let pid = Int32(args[2]), let duration = Double(args[3]),
      (1...60).contains(duration) else {exit(2)}
let expectedBundle = args[4] == "reference" ? "local.march.CatReference" : "local.march.MuciCat"
var capture: SCStream?
Task { @MainActor in
    do {
        func locate() async throws -> (SCWindow, SCDisplay)? {
            let content = try await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true)
            guard let window = content.windows.first(where:{
                $0.owningApplication?.processID==pid && $0.owningApplication?.bundleIdentifier==expectedBundle
                    && $0.frame.width>500 && $0.windowLayer>1200
            }), let display = content.displays.max(by:{
                $0.frame.intersection(window.frame).width < $1.frame.intersection(window.frame).width
            }) else { return nil }
            return (window,display)
        }
        // Registration with ScreenCaptureKit can lag behind the first draw.
        // Only retry discovery, never retry or discard a measured interval.
        var target = try await locate()
        for _ in 0..<8 where target == nil {
            try await Task.sleep(nanoseconds:100_000_000)
            target = try await locate()
        }
        guard let (window,display) = target else {report("STOP Cat overlay unavailable");exit(2)}
        let screen = NSScreen.screens.first {
            ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display.displayID
        }
        let strip = solo ? screen.map { soloReference(on:$0) } : nil
        let independent = args[1] == "window"
        let paired = independent && ProcessInfo.processInfo.environment["CONTINUITY_PLATE"] == "1"
        if checkAlpha {
            // Panel registration can reconfigure the compositor. Finish
            // both setup operations before the first full-window request.
            var waiting = paired
            let ready = DispatchSource.makeSignalSource(signal:SIGUSR2, queue:.main)
            signal(SIGUSR2,SIG_IGN)
            ready.setEventHandler { MainActor.assumeIsolated { waiting = false } }
            ready.resume()
            report("target "+String(window.windowID))
            try await checkCorner(window)
            while waiting { try await Task.sleep(nanoseconds:5_000_000) }
            ready.cancel()
            if paired { report("plate registered") }
        }
        let filter = independent ? SCContentFilter(desktopIndependentWindow:window)
                                 : SCContentFilter(display:display,including:[window])
        let cadence = RefreshLog()
        // The plate has a passive rim, no display link. Maintain one
        // refresh request during cold start. Yield to the plate once it
        // is producing images. Solo checks keep the link throughout.
        let drive = solo || paired
        let link = independent && !drive ? nil : screen?.displayLink(target:cadence,selector:#selector(RefreshLog.tick(_:)))
        let hz = Float(max(1,screen?.maximumFramesPerSecond ?? 60))
        link?.preferredFrameRateRange = CAFrameRateRange(minimum:drive ? hz : min(hz,60),maximum:hz,preferred:hz)
        link?.add(to:.main,forMode:.common)
        defer { link?.invalidate() }
        let config = SCStreamConfiguration()
        // Preserve the whole field of view with a reduced output buffer.
        // Full-resolution CPU readback on a software display can be slower
        // than the frame period, even if the foreground is very small.
        config.captureResolution = .nominal
        config.ignoreShadowsSingleWindow = true
        config.ignoreShadowsDisplay = true
        // Capture the whole desktop-independent window without a plate.
        // In paired tests keep the complete scripted path (including
        // transparent padding) and fail on any contact with the crop.
        // Use less bandwidth on large, high-refresh desktops, without
        // further reducing resolution on small or 60 Hz displays.
        let highRefresh = hz > 60
        let compact = highRefresh && display.width >= 1440 && display.height >= 900
        let divisor = independent ? 5 : (compact ? 6 : 4)
        config.width = display.width/divisor
        config.height = display.height/divisor
        let boundedPath = paired && checkAlpha
        if boundedPath {
            // Window-local points, top left. Scope remains a single test
            // window. The separate display crop keeps its visibility check.
            let corner = ProcessInfo.processInfo.environment["CONTINUITY_CORNER"] == "1"
            let rect = CGRect(origin:.zero,size:window.frame.size)
            let box = corner ? CGSize(width:320,height:288) :
                args[4]=="run" ? CGSize(width:896,height:512) : CGSize(width:288,height:288)
            let x = corner ? rect.maxX-210 : rect.midX
            let y = corner ? 210 : rect.midY
            let crop = CGRect(x:floor(x-box.width/2),y:floor(y-box.height/2),width:box.width,height:box.height)
            guard rect.contains(crop) else {report("STOP subject outside window");exit(3)}
            config.sourceRect = crop
            config.ignoreGlobalClipSingleWindow = true
            config.width = Int(box.width)/4
            config.height = Int(box.height)/4
            report("subject \(config.width)x\(config.height)")
        }
        config.showsCursor = false
        config.shouldBeOpaque = false
        config.pixelFormat = kCVPixelFormatType_32BGRA
        // Avoid the 12 ms floor before both streams are active.
        // Reconfigure the same window stream after the real handoff.
        config.minimumFrameInterval = .zero
        config.capturesAudio = false
        config.backgroundColor = CGColor.clear
        config.queueDepth = independent ? 8 : (highRefresh ? 6 : 7)
        let sampler = Sampler(pipeline:true)
        sampler.checkSubjectBounds = boundedPath
        let stream = SCStream(filter:filter,configuration:config,delegate:sampler)
        capture = stream
        try stream.addStreamOutput(sampler,type:.screen,sampleHandlerQueue:sampler.queue)
        var handoff: DispatchSourceSignal?
        var bounded = false
        if paired {
            // Both channels now see a moving surface. Only the app and
            // the reference strip should request display refreshes. Stop
            // driving the entire desktop from a measurement process.
            signal(SIGUSR1, SIG_IGN)
            let ready = DispatchSource.makeSignalSource(signal:SIGUSR1, queue:.main)
            ready.setEventHandler {
                Task { @MainActor in
                    guard config.minimumFrameInterval == .zero else {
                        report("STOP duplicate plate handoff"); exit(3)
                    }
                    config.minimumFrameInterval = CMTime(value:12,timescale:1000)
                    do {
                        try await stream.updateConfiguration(config)
                        link?.isPaused = true
                        bounded = true
                        report("paired interval-ms=12")
                    } catch { report("STOP cannot pace paired capture"); exit(3) }
                }
            }
            ready.resume()
            handoff = ready
        }
        try await stream.startCapture()
        report("mode \(args[1]) base="+String(format:"%.6f",clock*1000))
        report("wall "+String(format:"%.1f",wall))
        report("display-rate \(Int(hz)) Hz, minimum interval \(config.minimumFrameInterval.seconds)")
        report("started \(window.windowID) \(config.width)x\(config.height)")
        try await Task.sleep(nanoseconds:UInt64(duration*1e9))
        try await stream.stopCapture()
        handoff?.cancel()
        sampler.write()
        if paired && !bounded { report("STOP missing plate handoff"); exit(3) }
        cadence.write()
        strip?.orderOut(nil)
        ProcessInfo.processInfo.endActivity(activity)
        exit(0)
    } catch {report("STOP "+error.localizedDescription);exit(2)}
}
DispatchQueue.main.asyncAfter(deadline:.now()+duration+10){report("timeout");exit(3)}
app.run()
