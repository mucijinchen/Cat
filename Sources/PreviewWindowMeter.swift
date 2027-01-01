import AppKit
import CoreMedia
import ScreenCaptureKit
import zlib

/// Opt-in check of this one trial window. Never capture a display, other
/// windows, cursor, audio, or input. Only counts/timestamps leave the queue.
@available(macOS 14.4, *)
final class PreviewWindowMeter: NSObject, SCStreamOutput, SCStreamDelegate {
    private let queue=DispatchQueue(label:"Cat.selfcheck.frames",qos:.userInitiated)
    private var stream:SCStream?
    private var region=CGRect.zero, stage=CGRect.zero
    private var samples=[Double]()
    private var changed=[Double]()
    private var digest:uLong?
    private var running=false
    private var failed=false

    @MainActor func start(_ window:NSWindow, view:NSView, crop:CGRect?=nil) async throws {
        let own=try await SCShareableContent.currentProcess
        guard window.occlusionState.contains(.visible), view.window===window,
              let win=own.windows.first(where:{$0.windowID==CGWindowID(window.windowNumber)}) else {
            throw CocoaError(.fileReadUnknown)
        }
        let box=view.convert(view.bounds,to:nil)
        // Exclude the right inspector, action rail, transport and volume row.
        region=CGRect(x:box.minX+8,y:window.frame.height-box.maxY+8,
                      width:box.width-16,height:box.height-136).integral
        stage=CGRect(x:box.minX,y:window.frame.height-box.maxY,width:box.width,height:box.height)
        let cfg=SCStreamConfiguration()
        cfg.width=Int(window.frame.width)
        cfg.height=Int(window.frame.height)
        cfg.minimumFrameInterval = .zero
        if let crop {
            let clip=crop.integral.intersection(stage)
            guard clip.width>10 && clip.height>10 else { throw CocoaError(.fileReadUnknown) }
            cfg.sourceRect=clip
            cfg.width=Int(clip.width);cfg.height=Int(clip.height)
            stage=stage.offsetBy(dx:-clip.minX,dy:-clip.minY)
            region=CGRect(origin:.zero,size:clip.size)
        }
        cfg.showsCursor=false
        cfg.capturesAudio=false
        cfg.ignoreShadowsSingleWindow=true
        cfg.queueDepth=5
        cfg.pixelFormat=kCVPixelFormatType_32BGRA
        let filter=SCContentFilter(desktopIndependentWindow:win)
        let s=SCStream(filter:filter,configuration:cfg,delegate:self)
        try s.addStreamOutput(self,type:.screen,sampleHandlerQueue:queue)
        try await s.startCapture()
        stream=s
    }
    // Limit the second interval to the top of the rising marks, clear of the
    // ears and the breathing body. No pixel data is retained between calls.
    func useGlyphRegion(_ rect:CGRect) -> Bool {
        queue.sync {
            let clipped=rect.offsetBy(dx:stage.minX,dy:stage.minY).integral.intersection(stage)
            guard !running,clipped.width>10,clipped.height>10 else{return false}
            region=clipped
            return true
        }
    }
    @MainActor func selectView(_ view:NSView,window:NSWindow)->Bool {
        guard view.window===window,!view.isHidden else{return false}
        let box=view.convert(view.bounds,to:nil)
        let target=CGRect(x:box.minX+2,y:window.frame.height-box.maxY+2,width:box.width-4,height:box.height-4).integral
        guard target.width>8,target.height>8 else{return false}
        return queue.sync { if running {return false};region=target;return true }
    }
    func begin() {
        queue.sync {
            samples.removeAll(keepingCapacity:true)
            changed.removeAll(keepingCapacity:true)
            digest=nil
            running=true
        }
    }
    func finish(_ name:String, minimumHz:Double=0) -> Bool {
        queue.sync {
            running=false
            func hz(_ v:[Double]) -> Double {
                guard let a=v.first,let b=v.last,b>a else {return 0}
                return Double(v.count-1)/(b-a)
            }
            let gaps=zip(changed.dropFirst(),changed).map{1000*($0-$1)}.sorted()
            let p95=gaps.isEmpty ? 0:gaps[gaps.count*95/100]
            let packetGap=zip(samples.dropFirst(),samples).map{1000*($0-$1)}.max() ?? 0
            print("window",name,"packets",samples.count,"changed",changed.count,
                  "captureHz",String(format:"%.2f",hz(samples)),"distinctHz",String(format:"%.2f",hz(changed)),
                  "p95Ms",String(format:"%.2f",p95),"maxMs",String(format:"%.2f",gaps.last ?? 0),
                  "packetGapMs",String(format:"%.2f",packetGap))
            return !failed && samples.count>1 && changed.count>1 && hz(changed)>=minimumHz
                && (minimumHz==0 || p95<=1800/minimumHz)
        }
    }
    func end() async {
        try? await stream?.stopCapture()
        stream=nil
    }
    func stream(_ stream:SCStream,didStopWithError error:Error) {
        queue.async { self.failed=true }
    }
    func stream(_ stream:SCStream,didOutputSampleBuffer sample:CMSampleBuffer,of type:SCStreamOutputType) {
        guard running, type == .screen, sample.isValid,
              let attrs=(CMSampleBufferGetSampleAttachmentsArray(sample,createIfNecessary:false) as? [[SCStreamFrameInfo:Any]])?.first,
              let status=attrs[.status] as? Int, status==SCFrameStatus.complete.rawValue || status==SCFrameStatus.started.rawValue,
              sample.presentationTimeStamp.isNumeric, let buf=sample.imageBuffer,
              CVPixelBufferGetPixelFormatType(buf)==kCVPixelFormatType_32BGRA else { return }
        let t=sample.presentationTimeStamp.seconds
        guard t>(samples.last ?? -.infinity) else {return}
        guard region.width>0,region.height>0,region.minX>=0,region.minY>=0,
              Int(region.maxX)<=CVPixelBufferGetWidth(buf),Int(region.maxY)<=CVPixelBufferGetHeight(buf),
              CVPixelBufferLockBaseAddress(buf,.readOnly)==kCVReturnSuccess else {failed=true;return}
        defer { CVPixelBufferUnlockBaseAddress(buf,.readOnly) }
        guard let p=CVPixelBufferGetBaseAddress(buf)?.assumingMemoryBound(to:UInt8.self) else {return}
        let pitch=CVPixelBufferGetBytesPerRow(buf)
        var crc:uLong=0
        for row in Int(region.minY)..<Int(region.maxY) {
            crc=crc32(crc,p.advanced(by:row*pitch+Int(region.minX)*4),uInt(region.width)*4)
        }
        samples.append(t)
        if digest != crc { changed.append(t) }
        digest=crc
    }
}
