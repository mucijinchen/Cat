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
    var end = 0.0
    var opacity = 0, count = 0, hash:UInt32 = 0, alpha:UInt32 = 0
    var left = Int.max, right = 0
    func write() {
        if let display { print(entry,"display",pts,display,status) }
        if end == 0 {
            print(entry,"status",pts,status)
        } else {
            print(entry,"frame",pts,opacity,count,hash,alpha,left,right,entry,end)
        }
    }
}

final class Sampler: NSObject, SCStreamOutput, SCStreamDelegate {
    let queue = DispatchQueue(label:"cat.test.samples",qos:.userInteractive)
    private var samples = [Reading]()
    private var primed = false
    override init() { super.init(); samples.reserveCapacity(2400) }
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
        defer {samples.append(reading)}
        guard status == SCFrameStatus.complete.rawValue || status == SCFrameStatus.started.rawValue,
              let b = buffer.imageBuffer, CVPixelBufferLockBaseAddress(b,.readOnly)==kCVReturnSuccess else {return}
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
        if !primed && reading.opacity > 0 {
            primed = true
            DispatchQueue.main.async { report("pixels ready") }
        }
    }
    func write() {
        let readings = queue.sync { samples }
        for r in readings {r.write()}
        report("end")
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let listener = NSWorkspace.shared.notificationCenter.addObserver(
    forName:NSWorkspace.activeSpaceDidChangeNotification,object:nil,queue:.main){_ in report("SPACE")}
// Capture must keep running when its test app loses foreground status.
let activity = ProcessInfo.processInfo.beginActivity(options:[.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason:"Measure Cat window continuity")
let sampler = Sampler()
let args = CommandLine.arguments
guard args.count == 4, ["live", "window"].contains(args[1]), let pid = Int32(args[2]), let duration = Double(args[3]),
      (1...60).contains(duration) else {exit(2)}
var capture: SCStream?
Task { @MainActor in
    do {
        func locate() async throws -> (SCWindow, SCDisplay)? {
            let content = try await SCShareableContent.excludingDesktopWindows(false,onScreenWindowsOnly:true)
            guard let window = content.windows.first(where:{
                $0.owningApplication?.processID==pid && $0.owningApplication?.bundleIdentifier=="local.march.MuciCat"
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
        let independent = args[1] == "window"
        let filter = independent ? SCContentFilter(desktopIndependentWindow:window)
                                 : SCContentFilter(display:display,including:[window])
        let screen = NSScreen.screens.first {
            ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display.displayID
        }
        let cadence = RefreshLog()
        // A second ProMotion display link and a second 60/120 Hz
        // capture contend with the compositor during full-screen exit.
        // Keep the refresh diagnostic solely on the display stream.
        let link = independent ? nil : screen?.displayLink(target:cadence,selector:#selector(RefreshLog.tick(_:)))
        let hz = Float(max(1,screen?.maximumFramesPerSecond ?? 60))
        link?.preferredFrameRateRange = CAFrameRateRange(minimum:min(hz,60),maximum:hz,preferred:hz)
        link?.add(to:.main,forMode:.common)
        defer { link?.invalidate() }
        let config = SCStreamConfiguration()
        // Downsample at the source. The transparent overlay covers a
        // Retina display but the test only needs motion and alpha, not
        // a full-resolution bitmap. Keep the complete field of view.
        config.captureResolution = .nominal
        config.ignoreShadowsSingleWindow = true
        config.ignoreShadowsDisplay = true
        let divisor = independent ? 5 : 4
        config.width = display.width/divisor
        config.height = display.height/divisor
        config.showsCursor = false
        config.shouldBeOpaque = false
        config.pixelFormat = kCVPixelFormatType_32BGRA
        // Leave the display's native cadence intact. A 30 Hz witness on
        // a 60 Hz monitor can miss both sides of a two-frame interruption.
        // On high refresh displays use the cheaper independent stream.
        config.minimumFrameInterval = independent && hz > 60 ? CMTime(value:1,timescale:30) : .zero
        config.backgroundColor = CGColor.clear
        config.queueDepth = independent ? 5 : 6
        let stream = SCStream(filter:filter,configuration:config,delegate:sampler)
        capture = stream
        try stream.addStreamOutput(sampler,type:.screen,sampleHandlerQueue:sampler.queue)
        try await stream.startCapture()
        report("mode \(args[1]) base="+String(format:"%.6f",clock*1000))
        report("wall "+String(format:"%.1f",wall))
        report("display-rate \(Int(hz)) Hz, minimum interval \(config.minimumFrameInterval.seconds)")
        report("started \(window.windowID) \(config.width)x\(config.height)")
        try await Task.sleep(nanoseconds:UInt64(duration*1e9))
        try await stream.stopCapture()
        sampler.write()
        cadence.write()
        ProcessInfo.processInfo.endActivity(activity)
        exit(0)
    } catch {report("STOP "+error.localizedDescription);exit(2)}
}
DispatchQueue.main.asyncAfter(deadline:.now()+duration+10){report("timeout");exit(3)}
app.run()
