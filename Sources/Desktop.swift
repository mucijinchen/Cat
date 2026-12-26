// CatCursor main.swift (MIT, 2026 CatCursor contributors). See Vendor/CatCursor.
// Cat hosts the upstream desktop controller, leaving its status menu to App.swift.
// System pointer remains in place. No cursor-hide calls or private frame-rate switches.
import Cocoa
import WebKit

func overlay(_ rect: NSRect, level: Int) -> NSPanel {
  let panel = NSPanel(
    contentRect: rect, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered,
    defer: false)
  panel.backgroundColor = .clear
  panel.isOpaque = false
  panel.hasShadow = false
  panel.hidesOnDeactivate = false
  panel.ignoresMouseEvents = true
  panel.collectionBehavior = [.canJoinAllSpaces, .canJoinAllApplications, .fullScreenAuxiliary, .stationary, .ignoresCycle]
  panel.level = .init(rawValue: Int(CGWindowLevelForKey(.cursorWindow)) + level)
  panel.animationBehavior = .none
  panel.isReleasedWhenClosed = false
  panel.canHide = false
  panel.isExcludedFromWindowsMenu = true
  return panel
}

enum ScreenMap {
    static func contains(_ point: CGPoint, in rect: CGRect) -> Bool {
        valid(rect) && point.x >= rect.minX && point.x < rect.maxX &&
            point.y > rect.minY && point.y <= rect.maxY
    }
    private static func valid(_ rect: CGRect) -> Bool {
        rect.size.width > 0 && rect.size.height > 0 &&
            rect.minX.isFinite && rect.maxX.isFinite && rect.minY.isFinite && rect.maxY.isFinite
    }
    static func frame(for p: CGPoint, in screens: [CGRect]) -> CGRect? {
        guard p.x.isFinite, p.y.isFinite else { return nil }
        if let actual = screens.first(where: { contains(p, in:$0) }) { return actual }
        return screens.lazy.filter(valid).min {
            p.kept(in:$0,margin:0).distanceTo(p) < p.kept(in:$1,margin:0).distanceTo(p)
        }
    }
    static func cocoaPoint(_ global: CGPoint, primary: CGRect) -> CGPoint {
        CGPoint(x:global.x,y:primary.maxY-global.y)
    }
}

// Keep the first wheel event immediate. Send bursts at a fixed pointer
// position together, preserving per-event clamping, axis and reversals.
struct ScrollBatch {
  private var sentFirst = false
  private var waiting: [String] = []

  mutating func append(_ script: String) -> String? {
    guard sentFirst else { sentFirst = true; return script }
    waiting.append(script)
    return waiting.count == 32 ? drain() : nil
  }

  mutating func drain() -> String? {
    sentFirst = false
    guard !waiting.isEmpty else { return nil }
    defer { waiting.removeAll(keepingCapacity:true) }
    return waiting.joined(separator:";")
  }
}

private final class ToyHandle: NSView {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func draw(_ dirtyRect: NSRect) {
    NSColor(white: 0, alpha: 0.012).setFill()
    NSBezierPath(ovalIn: bounds).fill()
  }
}

final class DesktopController: NSObject {
  private unowned let model: AppModel
  private let onReading: (String) -> Void
  let panel = overlay(.zero, level: -1)
  let web = CursorWeb(frame:.zero,extra:"desktopUI")
  private let handles = [overlay(.zero,level:0),overlay(.zero,level:0)]
  private(set) var toyVisible = false
  private(set) var drawn = false
  private(set) var fps: String?
  private var screen: NSRect?
  private var previous: NSPoint?
  private var wheel = ScrollBatch()
  private var pressOrigin: NSPoint?
  private var pressedAt = 0.0
  private var longPress = false
  private(set) var dragging = false
  private var timer: CADisplayLink?
  private var overlaySpace: OverlaySpace?
  private var visibilityCheck: DispatchWorkItem?
  private var loginCheck: DispatchWorkItem?
  private let spin = SpinPlayback()
  private var lastFrameGuard = -Double.infinity
  var usesOverlaySpace: Bool { overlaySpace != nil }
  private var monitors = [Any]()
  private var observers: [(NotificationCenter,NSObjectProtocol)] = []
  private var sleeping = false, locked = false, excluded = false, running = false
  private var confirmed = false
  private var paused: Bool { !running || model.paused || sleeping || locked || excluded || model.insideLab }
  private var coat: String { model.config.choice }
  private var scale: Double { model.config.cursorScale }
  private let testing = CommandLine.arguments.contains("--self-check")
  var status: String { fps ?? "" }
  private(set) var displayUpdates = 0
  private(set) var installedMonitors = 0

  init(model:AppModel, onReading:@escaping (String)->Void) {
    self.model = model
    self.onReading = onReading
    super.init()
    for handle in handles { handle.contentView = ToyHandle() }
    web.onReady = { [weak self] in
      self?.syncOptions()
      self?.refresh()
    }
    web.onMessage = { [weak self] message in self?.received(message) }
    web.onFailure = { [weak self] error in
      self?.restore()
      self?.model.inputStatus = error
      self?.onReading(error)
    }
    // During Mission Control, macOS can snapshot even a stationary panel
    // while WebKit continues drawing. A behind-window material keeps this
    // window in live composition. Mask out its single point completely so
    // it adds no tint or blur. It needs no polling or transition callbacks.
    let host = NSView(frame:panel.contentView?.bounds ?? .zero)
    host.wantsLayer = true
    let material = NSVisualEffectView(frame:NSRect(x:0,y:0,width:1,height:1))
    material.blendingMode = .behindWindow
    material.material = .hudWindow
    material.state = .active
    material.maskImage = NSImage(size:material.bounds.size,flipped:false) { rect in
      NSColor.clear.setFill()
      rect.fill(using:.copy)
      return true
    }
    host.addSubview(material)
    web.frame = host.bounds
    web.autoresizingMask = [.width, .height]
    host.addSubview(web)
    panel.contentView = host
  }

  func start() {
    guard !running else { return }
    running = true
    overlaySpace = OverlaySpace()
    let mask: NSEvent.EventTypeMask = [
      .leftMouseDown, .leftMouseDragged, .leftMouseUp, .rightMouseDown, .otherMouseDown,
      .scrollWheel,
    ]
    if let global = NSEvent.addGlobalMonitorForEvents(
      matching: mask, handler: { [weak self] e in self?.event(e, global:true) })
    {
      monitors.append(global)
    }
    if let local = NSEvent.addLocalMonitorForEvents(
      matching: mask,
      handler: { [weak self] e in
        self?.event(e)
        return e
      })
    {
      monitors.append(local)
    }
    installedMonitors = monitors.count
    if monitors.count < 2 { model.inputStatus = "鼠标事件观察不可用，仍会跟随系统指针。" }
    let clock = panel.displayLink(target: self, selector: #selector(refresh(_:)))
    clock.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    timer = clock
    clock.isPaused = true
    clock.add(to: .main, forMode: .common)
    let ws = NSWorkspace.shared.notificationCenter
    func watch(_ name: Notification.Name, _ center: NotificationCenter = .default,
               _ apply: @escaping (DesktopController, Notification) -> Void) {
        let token = center.addObserver(forName:name,object:nil,queue:.main) { [weak self] note in
            if let self { apply(self,note) }
        }
        observers.append((center,token))
    }
    watch(NSApplication.didChangeScreenParametersNotification) { d,_ in d.updateDisplay() }
    watch(NSWorkspace.activeSpaceDidChangeNotification,ws) { d,_ in
      d.reconnect()
      d.protectFrames()
    }
    watch(NSWorkspace.didActivateApplicationNotification,ws) { d,_ in
      d.evaluateFocus(activation:true)
      d.protectFrames()
    }
    watch(NSWorkspace.didLaunchApplicationNotification,ws) { d,note in
        guard d.model.config.launchReaction && !d.paused,
              let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.activationPolicy == .regular, app != .current else { return }
        d.web.send("if(cat) cat.trigger('loading')")
    }
    watch(NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,ws) { d,_ in d.applySettings() }
    for name in [NSWorkspace.screensDidSleepNotification,NSWorkspace.willSleepNotification] {
        watch(name,ws) { d,_ in d.sleeping = true; d.refresh() }
    }
    for name in [NSWorkspace.screensDidWakeNotification,NSWorkspace.didWakeNotification] {
        watch(name,ws) { d,_ in d.sleeping = false; d.reconnect() }
    }
    watch(NSWorkspace.sessionDidResignActiveNotification,ws) { d,_ in d.locked = true; d.refresh() }
    watch(NSWorkspace.sessionDidBecomeActiveNotification,ws) { d,_ in d.locked = false; d.reconnect() }
    evaluateFocus()
    refresh()
  }

  func applySettings() {
    evaluateFocus()
    syncOptions()
    previous = nil
    if !paused && !testing { move() }
  }

  private func syncOptions() {
    flushWheel()
    web.send("window.muciScale=\(scale); desktopOptions(\(model.config.cursorOptions))")
  }

  private func evaluateFocus(activation: Bool = false) {
      focusChanged(to:NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "", activation:activation)
  }
  func focusChanged(to app:String, activation:Bool) {
      let explicit = model.config.excluded[app] != nil
      let login = app == "com.apple.loginwindow"
      // Quitting the foreground app briefly hands focus to loginwindow
      // (observed for 2–9 ms). Block input now, but do not tear down a
      // live desktop layer during that handoff. A session lock, sleep,
      // authentication UI or user exclusion never waits for this check.
      if login && activation && !explicit && !paused && panel.isVisible &&
          !toyVisible && pressOrigin == nil {
          guard loginCheck == nil else { return }
          wheel = ScrollBatch()
          let check = DispatchWorkItem { [weak self] in
              guard let self, self.loginCheck != nil else { return }
              self.evaluateFocus()
          }
          loginCheck = check
          DispatchQueue.main.asyncAfter(deadline:.now() + .milliseconds(20),execute:check)
          return
      }
      applyExclusion(explicit || login ||
          ["com.apple.SecurityAgent","com.apple.LocalAuthentication.UIAgent",
           "com.apple.authorizationhost","com.apple.ScreenSaver.Engine"].contains(app))
  }
  private func cancelLoginCheck() {
      loginCheck?.cancel()
      loginCheck = nil
  }
  func applyExclusion(_ shouldPause: Bool) {
      cancelLoginCheck()
      if excluded != shouldPause {
          excluded = shouldPause
          model.autoPaused = shouldPause
          refresh()
      }
  }
  // Opening the app launcher can send hundreds of display notifications
  // without changing any screen bounds. Never order the panel out, clear
  // the WebKit canvas, or restart the current gesture in that case.
  private func updateDisplay() {
    guard !paused, web.isReady else { return }
    if let screen, panel.frame == screen, panel.isVisible,
       NSScreen.screens.contains(where: { $0.frame == screen }) { return }
    // Re-evaluate even a stationary pointer after a resolution change or
    // unplug. Bypass the cached bounds, which may refer to a removed screen.
    let point = testing ? previous ?? NSEvent.mouseLocation : NSEvent.mouseLocation
    previous = nil
    move(at:point, leftPressed:testing ? pressOrigin != nil : nil, remap:true)
  }

  // App activation can lead the actual Space change by several frames.
  // A stationary pointer and an always-visible page produce no input or
  // visibility event. Cover both edges without flooding the WebKit queue.
  private func protectFrames() {
    guard !paused, web.isReady, panel.isVisible else { return }
    let now = CACurrentMediaTime()
    guard now - lastFrameGuard >= 0.1 else { return }
    lastFrameGuard = now
    web.send("window.muciSpaceChanged()")
  }

  private func reconnect() {
    evaluateFocus()
    refresh()
    verifyVisibility()
  }

  func refresh() {
    guard !paused, web.isReady else {
      if screen != nil || panel.isVisible { restore() }
      return
    }
    if timer?.isPaused == true { timer?.isPaused = false }
    if screen != nil {
      updateDisplay()
      return
    }
    if testing {
      let bounds = NSScreen.main?.frame ?? .zero
      move(at:NSPoint(x:bounds.midX,y:bounds.midY),leftPressed:false)
    } else { move() }
  }

  func restore() {
    cancelLoginCheck()
    stopMotion()
    lastFrameGuard = -Double.infinity
    visibilityCheck?.cancel()
    visibilityCheck = nil
    timer?.isPaused = true
    wheel = ScrollBatch()
    panel.orderOut(nil)
    handles.forEach { $0.orderOut(nil) }
    previous = nil
    pressOrigin = nil
    longPress = false
    dragging = false
    screen = nil
    drawn = false
    fps = nil

    onReading(paused ? "Cat · 桌面互动已暂停" : "Cat")
    if web.isReady {
      let transient = running && excluded && !model.paused && !model.insideLab && !locked && !sleeping
      web.send(transient ? "muciStop(true)" : "muciStop()")
    }
  }

  func stop() {
    running = false
    timer?.invalidate()
    timer = nil
    monitors.forEach(NSEvent.removeMonitor)
    monitors.removeAll()
    for (center,token) in observers { center.removeObserver(token) }
    observers.removeAll()
    restore()
    overlaySpace = nil
  }

  @objc private func refresh(_ clock: CADisplayLink) {
    spin.observe()
    spin.display(web,now:CACurrentMediaTime())
    flushWheel()
    if testing { displayUpdates += 1 } else { move() }
  }
  private func flushWheel() {
    if let script = wheel.drain() { web.send(script) }
  }
  func previewSound(_ happy:Bool) {
    web.send("CatRig.coat='\(coat)'; " + (happy ? "sound.preview()" : "sound.meow(1)"))
  }
  func meow(_ loud: Bool = true) {
    guard running, !model.paused, !sleeping, !locked, !excluded, loginCheck == nil else { return }
    if model.insideLab { model.lab?.volumeChanged(loud) }
    else { web.send("if(cat) cat.meow(\(loud ? 1 : 0))") }
  }
  private func event(_ e:NSEvent, global:Bool = false) {
    guard !testing, !paused, loginCheck == nil else { return }
    if global && !confirmed {
      confirmed = true
      model.inputStatus = "已收到来自其他应用的鼠标事件。"
    }
    if toyVisible && e.type == .leftMouseDown && handles.contains(where: { $0 === e.window }) {
      web.send("tapBall()")
    }
    // The mouse can already be elsewhere by the time a global monitor runs.
    // Use the actual event hotspot for a strike, then resume upstream polling.
    let point: NSPoint
    if let window = e.window {
      point = window.convertPoint(toScreen:e.locationInWindow)
    } else if let q = e.cgEvent?.location, let main = NSScreen.screens.first {
      point = ScreenMap.cocoaPoint(q,primary:main.frame)
    } else { point = NSEvent.mouseLocation }
    switch e.type {
    case .scrollWheel: move("scroll", e.scrollingDeltaX, -e.scrollingDeltaY, at:point)
    case .leftMouseUp: move(at:point, leftPressed:false)
    case .leftMouseDragged: move(at:point, leftPressed:true)
    case .leftMouseDown: move(e.modifierFlags.contains(.control) ? "right" : "left", at:point, leftPressed:true)
    case .rightMouseDown: move("right", at:point)
    default: move("both", at:point)
    }
  }
  func move(
    _ action: String = "", _ dx: CGFloat = 0, _ dy: CGFloat = 0, at eventPoint: NSPoint? = nil,
    leftPressed: Bool? = nil, remap: Bool = false
  ) {
    guard web.isReady, !paused, loginCheck == nil else { return }
    let p = eventPoint ?? NSEvent.mouseLocation
    let left = leftPressed ?? (NSEvent.pressedMouseButtons & 1 != 0)
    let wasDragging = dragging, wasHeld = longPress
    if left {
      if let start = pressOrigin {
        if hypot(p.x - start.x, p.y - start.y) > 4 { dragging = true }
        else if !dragging && CACurrentMediaTime()-pressedAt >= 0.22 { longPress = true }
      } else {
        pressOrigin = p
        pressedAt = CACurrentMediaTime()
      }
    } else {
      dragging = false
      longPress = false
      pressOrigin = nil
    }
    guard p != previous || !action.isEmpty || dragging != wasDragging || longPress != wasHeld || (toyVisible && !left && handles[0].ignoresMouseEvents) else { return }
    if toyVisible {
      for handle in handles where handle.ignoresMouseEvents != left { handle.ignoresMouseEvents = left }
    }
    let cached = remap ? nil : screen
    guard let frame = cached.flatMap({ ScreenMap.contains(p,in:$0) ? $0 : nil }) ??
      ScreenMap.frame(for:p,in:NSScreen.screens.map(\.frame)) else { return }
    let switched = screen != frame || remap
    let batchScroll = !switched && p == previous && action == "scroll" &&
        !dragging && !wasDragging && longPress == wasHeld
    if !batchScroll { flushWheel() }
    previous = p
    if switched {
      stopMotion()
      let movingAcrossDisplays = screen != nil && screen != frame
      screen = frame
      if panel.frame != frame {
        panel.setFrame(frame, display:true)
        if panel.isVisible { overlaySpace?.keepLive(panel) }
      }
      show(panel)
      handles.forEach { $0.orderOut(nil) }
      if movingAcrossDisplays { web.send("muciStop()") }
    }
    // Preserve the exact event coordinate in the local WebKit viewport.
    let command: String
    if dragging { command = "drag" }
    else if wasDragging { command = "drop" }
    else if longPress != wasHeld { command = longPress ? "hold" : "release" }
    else { command = action }
    let packet = "input(\(p.x-frame.minX),\(frame.maxY-p.y),'\(coat)',\(scale),'\(command)',\(dx),\(dy))"
    if batchScroll {
      if let script = wheel.append(packet) { web.send(script) }
    } else {
      web.send(packet)
    }
    if switched && toyVisible { web.send("pinBall(true)") }
  }

  private func show(_ window: NSPanel) {
    guard !window.isVisible else { return }
    window.orderFrontRegardless()
    overlaySpace?.include(window)
    if window === panel { verifyVisibility() }
  }

  // An ordered-in window can still be absent from the compositor. Check
  // only our panel, outside the animation, and tolerate a transient miss.
  var onScreen: Bool? {
    guard panel.windowNumber > 0,
          let info = CGWindowListCopyWindowInfo(.optionIncludingWindow,
              CGWindowID(panel.windowNumber)) as? [[String:Any]] else { return nil }
    return info.first?[kCGWindowIsOnscreen as String] as? Bool ?? false
  }

  private func verifyVisibility(retry: Bool = true) {
    guard overlaySpace != nil, !paused, panel.isVisible, visibilityCheck == nil else { return }
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.visibilityCheck = nil
      guard self.overlaySpace != nil, !self.paused, self.panel.isVisible,
            self.onScreen == false else { return }
      if retry { self.verifyVisibility(retry:false); return }
      // Leave the model, WebView, animation and gesture state intact.
      let visible = ([self.panel] + self.handles).filter { $0.isVisible }
      visible.forEach { $0.orderOut(nil) }
      self.overlaySpace = nil
      visible.forEach { $0.orderFrontRegardless() }
    }
    visibilityCheck = work
    DispatchQueue.main.asyncAfter(deadline:.now() + 0.65,execute:work)
  }

  func showToy() {
    guard !paused, loginCheck == nil else { return }
    toyVisible = true
    web.send("pinBall(true)")
  }
  func hideToy() {
    toyVisible = false
    handles.forEach { $0.orderOut(nil) }
    web.send("pinBall(false)")
  }

  private static let motionKey = "Cat.motion"
  private var motionTarget: CGPoint?

  private func stopMotion() {
    spin.stop(web)
    motionTarget = nil
    guard let layer = web.layer else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer.removeAnimation(forKey:Self.motionKey)
    layer.transform = CATransform3DIdentity
    CATransaction.commit()
  }

  // Move the displayed surface independently from WebKit's pose updates.
  // Start from the actual on-screen position, even when updates arrive
  // together after a Space transition. Never move the window or cursor.
  private func continueMotion(_ message: String) {
    let parts = message.split(separator:" ")
    guard parts.count == 6, let x = Double(parts[1]), let y = Double(parts[2]),
          let dx = Double(parts[3]), let dy = Double(parts[4]),
          panel.isVisible, let layer = web.layer,
          abs(x) <= panel.frame.width, abs(y) <= panel.frame.height,
          hypot(dx,dy) <= 20.001 else { return }
    let sign = web.superview?.isFlipped == true ? 1.0 : -1.0
    let target = CGPoint(x:x,y:sign*y)
    var start = target
    if parts[5] == "1", !toyVisible, !dragging, !longPress,
       let last = motionTarget, let live = layer.presentation() {
      let shown = CGPoint(x:live.transform.m41,y:live.transform.m42)
      if hypot(last.x-x,last.y-target.y) < 140 && hypot(shown.x-x,shown.y-target.y) < 140 {
        start = shown
      }
    }
    let offset = (toyVisible || dragging || longPress) ? target : CGPoint(x:x+dx,y:sign*(y+dy))
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    // Keep a real model position if a Space change discards animations.
    layer.transform = CATransform3DMakeTranslation(x,target.y,0)
    layer.removeAnimation(forKey:Self.motionKey)
    if start != target || offset != target {
      let step = CAKeyframeAnimation(keyPath:"transform")
      step.values = [start,target,offset].map { NSValue(caTransform3D:CATransform3DMakeTranslation($0.x,$0.y,0)) }
      let distance = hypot(start.x-x,start.y-target.y)
      // Blend small steps over one display frame and larger gaps over up to 42 ms.
      let delay = min(0.042,max(0.017,distance/1500))
      step.keyTimes = [0,NSNumber(value:delay/0.13),1]
      step.duration = 0.13
      step.fillMode = .forwards
      step.isRemovedOnCompletion = false
      layer.add(step,forKey:Self.motionKey)
    }
    CATransaction.commit()
    motionTarget = target
  }

  private func received(_ info:String) {
    guard !paused else { return }
    if info.hasPrefix("spin ") {
      // Only accept frames produced by the current renderer. The JS
      // side ends playback before showing or dragging the ball.
      spin.accept(info,in:web)
    } else if info.hasPrefix("motion ") {
      continueMotion(info)
    } else if info.hasPrefix("fps ") {
      fps = info
      onReading("Cat · " + info.replacingOccurrences(of:"worstMs",with:"最长帧间隔 (ms)"))
    } else if info == "drawn" {
      drawn = true
    } else if info.hasPrefix("ball "), let screen, toyVisible, !dragging {
      let data = info.split(separator:" ").dropFirst().compactMap { Double($0).map { CGFloat($0) } }
      guard data.count == 5 && data.allSatisfy(\.isFinite) else { return }
      for (i, r) in [min(31, max(6,data[2]*0.83)),5].enumerated() {
        let x = screen.minX + data[i*3], y = screen.maxY - data[i*3+1]
        let handle = handles[i]
        handle.setFrame(NSRect(x:x-r,y:y-r,width:2*r,height:2*r),display:true)
        handle.ignoresMouseEvents = NSEvent.pressedMouseButtons != 0
        show(handle)
      }
    }
  }
}
