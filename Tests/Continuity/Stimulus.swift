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
var armingSignal, handoffSignal: DispatchSourceSignal?
let stationary = args.count == 1
let window = NSWindow(contentRect:NSRect(x:64,y:120,width:420,height:220),
    styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
window.title = stationary ? "Cat · Desktop A" : "Cat · Desktop B"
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
func offerFocus(to target:NSRunningApplication) {
    app.yieldActivation(to:target)
    _ = target.activate(from:.current,options:[])
}
if stationary {
    signal(SIGUSR2,SIG_IGN)
    let grant = DispatchSource.makeSignalSource(signal:SIGUSR2,queue:.main)
    grant.setEventHandler {
        let helpers = NSRunningApplication.runningApplications(withBundleIdentifier:"local.march.CatDesktopB")
        if let target = helpers.first(where:{isPeer($0,"B")}) { offerFocus(to:target) }
    }
    handoffSignal = grant
    grant.resume()
    window.makeKeyAndOrderFront(nil)
    app.activate()
    later(60) {exit(0)}
} else {
    guard args.count == 3 || (args.count == 4 && args[3] == "--armed"), let pid = Int32(args[2]),
          let other = NSRunningApplication(processIdentifier:pid), isPeer(other,"A") else {exit(2)}
    func activate(_ b:Bool) {
        let target = b ? NSRunningApplication.current : other
        if b {
            window.makeKeyAndOrderFront(nil)
            if !other.isTerminated && isPeer(other,"A") { kill(pid,SIGUSR2) }
            app.activate()
        } else {
            offerFocus(to:other)
        }
        // Observe activation, not just the return value of the request.
        later(0.45) {log((b ? "B " : "A ") + String(target.isActive))}
    }
    func start() {
        // Bracket the actual requests using the same monotonic clock as Sampler.
        later(0.6) {log("begin"); activate(true)}
        let extra: Double = args[1] == "hold" ? 2.35 : 0
        let full = args[1] == "full" || args[1] == "hold"
        if full {
            for (name,event) in [(NSWindow.didEnterFullScreenNotification,"entered"),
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
