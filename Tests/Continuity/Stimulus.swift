// Use only the two temporary test applications for focus changes.
// No synthetic mouse or keyboard input is sent to other applications.
import AppKit
import QuartzCore

// Only the activation-only focus test can vary the request cadence.
// Do not send the next request before the expected process owns focus.
// The fixed timing of recorded pixel tests is independent of this code.
func focusSequence(now:@escaping ()->Double,
                   schedule:@escaping (Double,@escaping ()->Void)->Void,
                   request:@escaping (Bool)->Void,
                   frontmost:@escaping (Bool)->Bool,
                   confirmed:@escaping (Bool,Double)->Void,
                   finished:@escaping (Bool)->Void) {
    func send(_ index:Int) {
        let b = index.isMultiple(of:2)
        let sent = now()
        request(b)
        func observe() {
            let elapsed = now() - sent
            if elapsed > 4 { finished(false); return }
            guard frontmost(b) else { schedule(0.05,observe); return }
            confirmed(b,elapsed)
            // Retain at least the original cadence and dwell time.
            schedule(max(0.27, (index == 10 ? 1 : 0.72) - elapsed)) {
                if index == 10 { finished(true) } else { send(index+1) }
            }
        }
        schedule(0.45,observe)
    }
    send(0)
}

// Require a continuous interval on the active desktop before launching
// the pet or either capture stream. Never pause an in-progress measurement.
struct DesktopReadiness {
    let start:Double
    var since:Double?
    mutating func check(_ now:Double, active:Bool) -> Bool? {
        if now-start >= 6 { return false }
        guard active else { since=nil; return nil }
        if let t=since {
            if now-t >= 2 { return true }
        } else { since=now }
        return nil
    }
}

if CommandLine.arguments == [CommandLine.arguments[0],"--check-settle"] {
    var gate = DesktopReadiness(start:0)
    precondition(gate.check(0,active:true) == nil)
    precondition(gate.check(1.9,active:false) == nil)
    precondition(gate.check(2,active:true) == nil)
    precondition(gate.check(3.99,active:true) == nil)
    precondition(gate.check(4,active:true) == true)
    var busy = DesktopReadiness(start:10)
    precondition(busy.check(15,active:true) == nil)
    precondition(busy.check(16,active:true) == false)
    print("PASS continuous desktop readiness, focus loss and timeout")
    exit(0)
}

if CommandLine.arguments == [CommandLine.arguments[0],"--check-focus"] {
    // Simulate both a busy desktop and one that never grants focus.
    // No GUI, input, sleeps or real activation requests in this check.
    for blocked in [false,true] {
        var clock=0.0, requests=[Double](), observed=[Bool]()
        var success:Bool?
        focusSequence(now:{clock},schedule:{dt,run in clock+=dt; run()},
                      request:{ b in
                          precondition(requests.count == observed.count)
                          precondition(b == requests.count.isMultiple(of:2))
                          if let last=requests.last { precondition(clock-last >= 0.719) }
                          requests.append(clock)
                      },frontmost:{ b in
                          if blocked && observed.count == 7 { return false }
                          return clock-requests.last! >= (b ? 0.1 : 1.2)
                      },confirmed:{b,_ in observed.append(b)},finished:{success=$0})
        precondition(success == !blocked && observed.count == (blocked ? 7 : 11))
        precondition(requests.count == (blocked ? 8 : 11))
    }
    print("PASS delayed and missing focus handoff, serial requests and timeout")
    exit(0)
}

let app = NSApplication.shared
if CommandLine.arguments == [CommandLine.arguments[0],"--wait-desktop"] {
    // A clean desktop avoids resuming every unrelated window at the
    // same instant. Observe only the OS notification. No input events,
    // desktop identifiers, window enumeration or automation privileges.
    app.setActivationPolicy(.accessory)
    var settling = false
    let token = NSWorkspace.shared.notificationCenter.addObserver(
        forName:NSWorkspace.activeSpaceDidChangeNotification, object:nil, queue:.main
    ) { _ in
        if settling { print("STOP multiple desktop changes"); exit(2) }
        settling = true
        DispatchQueue.main.asyncAfter(deadline:.now()+2) {
            print("Desktop switch settled before capture")
            exit(0)
        }
    }
    print("Ready for a single switch to an empty desktop")
    fflush(stdout)
    DispatchQueue.main.asyncAfter(deadline:.now()+120) { print("STOP no desktop change");exit(2) }
    withExtendedLifetime(token) { app.run() }
    exit(2)
}
app.setActivationPolicy(.regular)
let testActivity = ProcessInfo.processInfo.beginActivity(
    options:[.userInitiatedAllowingIdleSystemSleep,.latencyCritical],
    reason:"Measure scheduled test-window activations")
let args = CommandLine.arguments
// Reopening a known, running helper is a normal Launch Services
// activation. Never run extra copies if a helper has already exited.
if args.contains("--no-relaunch") { exit(2) }
var armingSignal: DispatchSourceSignal?
let settle = args == [args[0],"--settle-current"]
let stationary = args.count == 1 || settle
// Keep the disposable surface opaque and independent of tab restoration
// and split view. Use the real native transition (including Dock effects).
NSWindow.allowsAutomaticWindowTabbing = false
let window = NSWindow(contentRect:NSRect(x:64,y:120,width:420,height:220),
    styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
window.title = stationary ? "Cat · Desktop A" : "Cat · Desktop B"
// A dark, opaque background avoids a white flash, while preserving
// the standard AppKit window and native full-screen transition.
window.appearance = NSAppearance(named:.darkAqua)
window.backgroundColor = NSColor(white:0.09,alpha:1)
window.isOpaque = true
window.isReleasedWhenClosed = false
window.isRestorable = false
window.tabbingMode = .disallowed
window.hasShadow = false
window.collectionBehavior = [.fullScreenPrimary,.fullScreenDisallowsTiling]
window.contentView?.wantsLayer = true
window.contentView?.layer?.isOpaque = true
window.contentView?.layer?.backgroundColor = window.backgroundColor.cgColor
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
    if settle {
        let workspace = NSWorkspace.shared.notificationCenter
        let local = NotificationCenter.default
        var gate = DesktopReadiness(start:CACurrentMediaTime())
        let space = workspace.addObserver(forName:NSWorkspace.activeSpaceDidChangeNotification,
                                          object:nil,queue:.main) { _ in gate.since=nil }
        let screen = local.addObserver(forName:NSApplication.didChangeScreenParametersNotification,
                                       object:nil,queue:.main) { _ in gate.since=nil }
        let focusLost = local.addObserver(forName:NSApplication.didResignActiveNotification,
                                          object:app,queue:.main) { _ in gate.since=nil }
        func inspect() {
            let active = app.isActive && window.isOnActiveSpace && window.isVisible && window.screen != nil
            guard let ready = gate.check(CACurrentMediaTime(),active:active) else {
                later(0.05,inspect)
                return
            }
            workspace.removeObserver(space)
            local.removeObserver(screen)
            local.removeObserver(focusLost)
            if !ready { log("STOP desktop did not settle"); exit(2) }
            log("Desktop A settled before capture")
        }
        later(0.1,inspect)
    }
    later(60) {exit(0)}
} else {
    guard args.count == 3 || (args.count == 4 && args[3] == "--armed"), let pid = Int32(args[2]),
          let other = NSRunningApplication(processIdentifier:pid), isPeer(other,"A") else {exit(2)}
    func activate(_ b:Bool) {
        let target = b ? NSRunningApplication.current : other
        if b { window.makeKeyAndOrderFront(nil) }
        let crossSpace = window.styleMask.contains(.fullScreen)
        if crossSpace { log(b ? "to-full" : "to-desktop") }
        if crossSpace && !b && app.isActive && isPeer(target,"A") {
            // B already owns the foreground. Pass it to the existing A,
            // avoiding a Launch Services reopen during the Space change.
            app.yieldActivation(to:target)
            if target.activate(from:.current,options:[]) {
                log("direct-handoff")
                later(0.22) {
                    if !target.isActive && app.isActive { focus(target,"A") }
                }
            } else { focus(target,"A") }
        } else { focus(target,b ? "B" : "A") }
        // Observe activation, not just the return value of the request.
        later(0.45) {
            let active = NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processIdentifier
            log((b ? "B " : "A ") + String(active))
        }
    }
    // Let AppKit release the window and transfer focus normally. A raw
    // exit while this helper owns the Space stalls other display clients.
    // Preserve the end cue before teardown and all trailing samples.
    // Opt-in regression mode reproduces the original foreground helper's
    // exit(0), without asking AppKit to release its window in advance.
    let abrupt = ProcessInfo.processInfo.environment["CONTINUITY_ABRUPT_EXIT"] == "1"
    func finish() {
        log("end")
        if abrupt { exit(0) }
        window.close()
        app.terminate(nil)
    }
    func start() {
        let hasDock = !NSRunningApplication.runningApplications(withBundleIdentifier:"com.apple.dock").isEmpty
        log("has-dock "+String(hasDock))
        if args.count == 3 && args[1] == "focus" {
            later(0.6) {
                log("begin")
                focusSequence(now:CACurrentMediaTime,schedule:later,
                    request:{ b in
                        if b { window.makeKeyAndOrderFront(nil) }
                        focus(b ? .current : other,b ? "B" : "A")
                    },frontmost:{ b in
                        let target = b ? NSRunningApplication.current : other
                        return !target.isTerminated &&
                            NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processIdentifier
                    },confirmed:{b,elapsed in
                        log((b ? "B" : "A")+" true")
                        log("focus-latency-ms "+String(Int(elapsed*1000)))
                    },finished:{ok in
                        if !ok { log("focus-timeout"); exit(3) }
                        window.orderOut(nil)
                        later(0.25) {finish()}
                    })
            }
            return
        }
        // Bracket the actual requests using the same monotonic clock as Sampler.
        if args[1]=="horizontal" {
            window.makeKeyAndOrderFront(nil)
            later(0.15) {focus(.current,"B")}
            later(0.75) {log("begin")}
            for i in 0..<8 {
                let t = 1.1 + 1.42*Double(i)
                later(t) {
                    log(i%2 == 0 ? "toward-A" : "toward-B")
                    activate(i%2 != 0)
                }
            }
            later(12.65) {finish()}
            return
        }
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
            later(0.25) {finish()}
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
