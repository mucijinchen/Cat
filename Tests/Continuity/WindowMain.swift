// ScreenCaptureKit observer for the disposable Cat test process only.
// In discovery mode return a window ID only. No recording is started.
import AppKit
import ScreenCaptureKit
import QuartzCore
import CoreMedia

let args = CommandLine.arguments
if args.dropFirst().elementsEqual(["--check-reader"]) {
    checkReader()
    exit(0)
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
// Capture must keep running when its test app loses foreground status.
let activity = ProcessInfo.processInfo.beginActivity(options:[.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason:"Measure Cat window continuity")
let discover = args.count == 6 && args[5] == "--discover" && args[1] == "window"
let solo = args.count == 6 && args[5] == "--solo"
let checkAlpha = args.count == 6 && (args[5] == "--check-alpha" || solo) && args[1] == "window" && args[4] != "reference"
guard (args.count == 5 || checkAlpha || discover), ["spin","run","reference"].contains(args[4]), ["live", "window"].contains(args[1]), let pid = Int32(args[2]), let duration = Double(args[3]),
      (1...60).contains(duration) else {exit(2)}
let expectedBundle = args[4] == "reference" ? "local.march.CatReference" : "local.march.MuciCat"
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
        // Discovery alone must not create a recording session.
        if discover { print(window.windowID); exit(0) }
        let screen = NSScreen.screens.first {
            ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display.displayID
        }
        try await observeWindow(window,display:display,screen:screen,mode:args[4],duration:duration,
                                independent:args[1]=="window",checkAlpha:checkAlpha,solo:solo)
        ProcessInfo.processInfo.endActivity(activity)
        exit(0)
    } catch {report("STOP "+error.localizedDescription);exit(2)}
}
DispatchQueue.main.asyncAfter(deadline:.now()+duration+10){report("timeout");exit(3)}
app.run()
