// Use only the two temporary test applications for focus changes.
// No synthetic mouse or keyboard input is sent to other applications.
import AppKit
import QuartzCore

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let testActivity = ProcessInfo.processInfo.beginActivity(
    options:[.userInitiatedAllowingIdleSystemSleep,.latencyCritical],
    reason:"Measure scheduled test-window activations")
let args = CommandLine.arguments
// Reopening a known, running helper is a normal Launch Services
// activation. Never run extra copies if a helper has already exited.
if args.contains("--no-relaunch") { exit(2) }
var armingSignal: DispatchSourceSignal?
let stationary = args.count == 1
let window = NSWindow(contentRect:NSRect(x:64,y:120,width:420,height:220),
    styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
window.title = stationary ? "Cat · Desktop A" : "Cat · Desktop B"
// A dark, opaque background avoids a white flash, while preserving
// the standard AppKit window and native full-screen transition.
window.appearance = NSAppearance(named:.darkAqua)
window.backgroundColor = NSColor(white:0.09,alpha:1)
window.isOpaque = true
window.isReleasedWhenClosed = false
window.collectionBehavior = [.fullScreenPrimary]
if !stationary { window.center() }
func later(_ t:Double, _ action:@escaping ()->Void) {
    DispatchQueue.main.asyncAfter(deadline:.now()+t,execute:action)
}
func log(_ event:String) {
    print(Int(CACurrentMediaTime()*1000),event)
    fflush(stdout)
}
// Restrict process handoff to the paired, disposable helper bundle.
func isPeer(_ target:NSRunningApplication, _ side:String) -> Bool {
    let folder = Bundle.main.bundleURL.deletingLastPathComponent()
    let expected = folder.appendingPathComponent("Desktop"+side+".app")
    return target.bundleIdentifier == "local.march.CatDesktop"+side &&
        target.bundleURL?.resolvingSymlinksInPath().path == expected.resolvingSymlinksInPath().path
}
func focus(_ target:NSRunningApplication, _ side:String) {
    guard !target.isTerminated && isPeer(target,side), let url = target.bundleURL else { exit(2) }
    if target != .current { app.yieldActivation(to:target) }
    let config = NSWorkspace.OpenConfiguration()
    config.activates = true
    config.addsToRecentItems = false
    config.promptsUserIfNeeded = false
    config.createsNewApplicationInstance = false
    config.allowsRunningApplicationSubstitution = false
    config.arguments = ["--no-relaunch"]
    NSWorkspace.shared.openApplication(at:url,configuration:config) { result,error in
        if result?.processIdentifier != target.processIdentifier || error != nil {
            log("activation-failed "+side)
        }
    }
}
if stationary {
    window.makeKeyAndOrderFront(nil)
    later(0.1) { focus(.current,"A") }
    later(60) {exit(0)}
} else {
    guard args.count == 3 || (args.count == 4 && args[3] == "--armed"), let pid = Int32(args[2]),
          let other = NSRunningApplication(processIdentifier:pid), isPeer(other,"A") else {exit(2)}
    func activate(_ b:Bool) {
        let target = b ? NSRunningApplication.current : other
        if b { window.makeKeyAndOrderFront(nil) }
        focus(target,b ? "B" : "A")
        // Observe activation, not just the return value of the request.
        later(0.45) {
            let active = NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processIdentifier
            log((b ? "B " : "A ") + String(active))
        }
    }
    func start() {
        let hasDock = !NSRunningApplication.runningApplications(withBundleIdentifier:"com.apple.dock").isEmpty
        log("has-dock "+String(hasDock))
        // Bracket the actual requests using the same monotonic clock as Sampler.
        later(0.6) {log("begin"); activate(true)}
        let extra: Double = args[1] == "hold" ? 2.35 : 0
        let full = args[1] == "full" || args[1] == "hold"
        if full {
            for (name,event) in [(NSWindow.willEnterFullScreenNotification,"entering"),
                                 (NSWindow.didEnterFullScreenNotification,"entered"),
                                 (NSWindow.didExitFullScreenNotification,"exited")] {
                _ = NotificationCenter.default.addObserver(forName:name,object:window,queue:.main) { _ in log(event) }
            }
            later(1.45) {log("enter"); window.toggleFullScreen(nil)}
            for (i,t) in [3.15,4.85].enumerated() {
                later(t) {activate(i==1)}
                later(t+1) {log("full-active "+String(window.isOnActiveSpace))}
            }
            later(6.55 + extra) {
                log("exit")
                if window.styleMask.contains(.fullScreen) {window.toggleFullScreen(nil)}
            }
        } else {
            for i in 1...10 {later(0.6+Double(i)*0.72) {activate(i%2==0)}}
        }
        later(8.8 + extra) {
            window.orderOut(nil)
            later(0.25) {log("end"); exit(0)}
        }
    }
    if args.count == 4 {
        // Start the process and prepare the hidden window before capture.
        // No launch or executable validation is needed during the sample.
        signal(SIGUSR1,SIG_IGN)
        let trigger = DispatchSource.makeSignalSource(signal:SIGUSR1,queue:.main)
        trigger.setEventHandler {
            armingSignal?.cancel()
            armingSignal = nil
            start()
        }
        armingSignal = trigger
        trigger.resume()
        log("armed")
        later(55) { exit(3) }
    } else {
        start()
    }
}
app.run()
