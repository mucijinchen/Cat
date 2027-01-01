// CatCursor main.swift (MIT, 2026 CatCursor contributors). See Vendor/CatCursor.
// Cat hosts the upstream desktop controller, leaving its status menu to App.swift.
// Default to a visible system arrow. Explicit replacement requires a live marker.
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
    static func spinRate(peak: Int, lowPower: Bool) -> Int {
        lowPower || peak < 90 ? 60 : min(120,peak)
    }

    static func viewport(for frame: CGRect, backingScale: CGFloat) -> String {
        guard frame.width.isFinite, frame.width > 0, frame.height.isFinite, frame.height > 0,
              backingScale.isFinite, backingScale > 0 else { return "null" }
        return "{width:\(frame.width),height:\(frame.height),dpr:\(backingScale)}"
    }
}

// A foreground process can disappear without closing its last window.
// App activation and Space notifications are different edges: only the
// latter must immediately rearm an already protected sleeping surface.
struct DesktopHandoff {
    private(set) var until = -Double.infinity
    private var lastRequest = -Double.infinity

    mutating func begin(at now: Double, space: Bool, activation: Bool,
                        nativeSleep: Bool) -> (request: Bool, extended: Bool) {
        let covered = now < until && activation && !space && nativeSleep
        let request = !covered && now - lastRequest >= 0.1
        if request { lastRequest = now }
        return (request,extend(to:now + (space ? 2.5 : 0.85)))
    }

    mutating func extend(to deadline: Double) -> Bool {
        guard deadline > until else { return false }
        until = deadline
        return true
    }
}

// One claim per pose. While the native marks are rising, the body only
// needs a replacement if WebKit misses its ordinary 60 Hz callback.
// Keep the faster deadline for the entrance, exit and first wake.
struct RestPulse {
    enum Phase { case transition, asleep }
    private(set) var ticket: UInt64?
    private(set) var paint = 0.0
    private var phase = Phase.transition
    // Do not start another JavaScript update during a healthy body
    // frame. The breathing cycle and the compositor marks have distinct
    // cadences. Replacing the next RAF at 12 ms contends with its paint.
    var minimum: Double { phase == .asleep ? 1.0/60 : 0.006 }
    var deadline: Double { phase == .asleep ? 0.018 : 0.008 }

    mutating func arm(_ value: UInt64?, at time: Double, phase: Phase) {
        ticket = value
        paint = time
        self.phase = phase
    }
    mutating func take(at time: Double) -> UInt64? {
        guard let ticket, time - paint >= minimum else { return nil }
        self.ticket = nil
        return ticket
    }
    mutating func cancel() { ticket = nil }
}

// Smooth only the measured descent between two consecutive poses. Keep
// most of the pose change on the rig so the paws stay planted. The small
// correction returns to zero and cannot alter the model or cursor target.
struct BodyDescent {
    private var previous: (height:Double, time:Double)?

    // The live canvas is centred on the projected feet before the
    // desktop translation. Pin that point even for a non-centred
    // NSView layer anchor. Use the canvas half-extent as a conservative
    // bound for the displacement of its top edge.
    static func from(_ target:CATransform3D, pivot:Double, delta:Double) -> CATransform3D {
        var result = target
        result.m22 += delta
        result.m42 -= delta*pivot
        return result
    }

    mutating func correction(height:Double?, time:Double, pixel:Double) -> Double? {
        guard let height, height.isFinite, (0...1000).contains(height) else {
            previous = nil
            return nil
        }
        defer { previous = (height,time) }
        guard let last = previous, time >= last.time, time-last.time < 0.060,
              height < last.height, last.height-height < 12 else { return nil }
        return min(pixel,(last.height-height)*0.45)
    }
}

// Only a real down starts a gesture. Display-link samples may advance or end
// that gesture, never adopt a button already held when the overlay reappears.
struct DesktopGesture {
  enum Target { case pointer, ball, tail }
  init() {}
  private var origin: CGPoint?
  private var started: TimeInterval = 0
  private var target: Target = .pointer
  private var active = false
  var onToy: Bool { origin != nil && target != .pointer }
  var dragging: Bool { onToy && active }
  var carryingBall: Bool { active && target == .ball }
  var pressed: Bool { origin != nil }
  var holding: Bool { active && !onToy }
  private var temporaryOnMove = false

  mutating func cancel() -> String {
    defer { self = DesktopGesture() }
    return active ? (onToy ? "cancel" : "release") : ""
  }

  mutating func sample(_ action: String, at p: CGPoint, down: Bool, now: TimeInterval,
                       hit: Target = .pointer, allowDrag: Bool = true, temporary: Bool = false) -> String {
    if action == "cancel" { return cancel() }
    if action == "auxiliary" {
      self = DesktopGesture()
      return "right"
    }
    if action == "left" && down {
      // A press begun with grabbing disabled remains a tap. Re-enabling
      // dragging midway through that press must not manufacture a hold.
      if hit == .pointer && !allowDrag {
        self = DesktopGesture()
        return "left"
      }
      origin = p
      started = now
      target = hit
      temporaryOnMove = temporary && hit == .pointer
      active = false
      return onToy ? "" : "left"
    }
    guard let origin else { return action }
    if !onToy && !allowDrag { return cancel() }
    let moved = hypot(p.x - origin.x, p.y - origin.y) > 4
    if !down {
      defer { self = DesktopGesture() }
      if active { return onToy ? "drop" : "release" }
      return onToy && !moved ? "tap" : action
    }
    if !active && (moved || (!onToy && now >= started + 0.22)) {
      // Legacy profiles can still drag out a temporary ball. A hold
      // first, or a press outside an existing toy, never steals it.
      if moved && temporaryOnMove { target = .ball }
      active = true
      switch target {
      case .pointer: return "hold"
      case .ball: return "drag"
      case .tail: return "dragTail"
      }
    }
    return action
  }

  // A button-up missed by the monitor or a long hold can first be observed
  // in a wheel or secondary-button packet. Forward both parts in order.
  mutating func commands(_ action: String, at p: CGPoint, down: Bool, now: TimeInterval,
                         hit: Target, allowDrag: Bool, temporary: Bool = false) -> [String] {
    let event = sample(action,at:p,down:down,now:now,hit:hit,allowDrag:allowDrag,temporary:temporary)
    var result = event.isEmpty ? [] : [event]
    if action != event && (action == "scroll" || action == "right" || action == "both") {
      result.append(action)
    }
    return result
  }
}

// Screen sleep and system sleep can nest. The first wake notification
// must not restore a click target while the other reason is still active.
struct DesktopPowerState {
  var systemAsleep = false
  var screensAsleep = false
  var sleeping: Bool { systemAsleep || screensAsleep }
}

// The renderer sends "drawn" on its first frame and "fps" about every 3.5 s,
// including during sleep. Two full reporting periods plus startup headroom
// distinguish a stalled page from ordinary idle throttling.
struct DesktopFrameWatch {
  private var deadline: TimeInterval?
  mutating func observe(at time: TimeInterval) { deadline = time + 10 }
  mutating func suspend() { deadline = nil }
  func expired(at time: TimeInterval) -> Bool {
    guard let deadline else { return false }
    return time >= deadline
  }
}

// Use the same oval for the native event gate and for lock-on at mouse-down.
// Leave a distant handle armed for the first click after a fast movement.
enum ToyHitArea {
  static func contains(_ p: CGPoint, in rect: CGRect) -> Bool {
    guard !rect.isEmpty, rect.contains(p) else { return false }
    let x = 2 * (p.x - rect.midX) / rect.width
    let y = 2 * (p.y - rect.midY) / rect.height
    return x*x + y*y <= 1
  }
  static func passesThrough(_ p: CGPoint, in rect: CGRect, pressed: Bool) -> Bool {
    pressed || (rect.contains(p) && !contains(p, in:rect))
  }
}

// A late WebKit pose need not stop ordinary close-follow or a ball
// carry. Only translate an eligible gait or the held pair, never predict,
// retarget physics or count position updates as freshly drawn bitmaps.
struct CarryMotion {
  struct Sample {
    let point: CGPoint
    let time: Double
    var carryingBall = true
  }
  private var source: Sample?
  private var shown: Sample?
  private var arrival = -Double.infinity
  private var direction:CGPoint?
  private var lastPointer:CGPoint?
  private var deadline = -Double.infinity

  func rejoining(at now:Double)->Bool { direction != nil && now<=deadline }

  // A freshly rendered walking pose can still trail the position shown
  // during the stall. Cancel only its backward projection, for a short
  // handoff. Reversal or a new mode cancels it immediately. A stationary
  // pointer lets the body settle as soon as the 55 ms window expires.
  mutating func rejoin(from old:CGPoint,to next:CGPoint,pointer:CGPoint,at now:Double) -> CGPoint? {
    guard rejoining(at:now),let axis=direction,let last=lastPointer else {return nil}
    let dx=pointer.x-last.x,dy=pointer.y-last.y
    let moved=dx*axis.x+dy*axis.y
    let back=(old.x-next.x)*axis.x+(old.y-next.y)*axis.y
    guard moved>=0,abs(back)<32 else {direction=nil;return nil}
    lastPointer=pointer
    // The first returning image may still be shifted by accept(). The
    // next, unshifted frame is the actual handoff in that case.
    guard back>0 else {return nil}
    return CGPoint(x:back*axis.x,y:back*axis.y)
  }

  // A late packet may contain an older input than the last position
  // already displayed. Rebase its *new* images in the same transaction.
  mutating func accept(_ sample: Sample?, at time:Double) -> CGPoint? {
    arrival=time
    source=sample
    if sample?.carryingBall != false {direction=nil}
    guard let sample, let shown, shown.carryingBall == sample.carryingBall,
          shown.time > sample.time else {
      shown=nil
      return nil
    }
    return CGPoint(x:shown.point.x-sample.point.x,y:shown.point.y-sample.point.y)
  }

  mutating func advance(_ sample: Sample, hz:Int) -> CGPoint? {
    // The anchor predates rasterization. A busy renderer can still be
    // producing a new frame every refresh. Wait a whole display period
    // plus scheduling tolerance since the last actual delivery.
    guard let source, source.carryingBall==sample.carryingBall,
          hz>60, sample.time-arrival >= 1.2/Double(hz),
          sample.time-source.time <= 0.15 else {return nil}
    let last=shown ?? source
    guard sample.time>last.time, sample.point != last.point else {return nil}
    if !sample.carryingBall {
      let dx=sample.point.x-last.point.x,dy=sample.point.y-last.point.y
      let n=hypot(dx,dy)
      if n>0 {
        direction=CGPoint(x:dx/n,y:dy/n)
        lastPointer=sample.point
        deadline=sample.time+0.055
      }
    }
    shown=sample
    return CGPoint(x:sample.point.x-source.point.x,y:sample.point.y-source.point.y)
  }
}

// Send high-rate drag points with the next drawing request. Keep the
// input path, order and relative timing, without forcing WebKit to process
// a separate cross-process evaluation for each hardware report.
struct DragFrameInput {
  private var points: [(args:String,time:Double)] = []
  private var epoch = ""
  private static let limit = 32

  mutating func append(_ args:String, epoch:String, at time:Double) -> String? {
    if self.epoch == epoch && points.last?.args == args {return nil}
    let prior = points.count == Self.limit || self.epoch != epoch ? take(at:time) : nil
    self.epoch=epoch
    points.append((args,time))
    return prior
  }

  mutating func take(at time:Double = CACurrentMediaTime()) -> String? {
    guard !points.isEmpty else {return nil}
    var packet=epoch
    for point in points {
      let age=max(0,(time-point.time)*1000)
      packet += "input(\(point.args),\(age));"
    }
    cancel()
    return packet
  }

  mutating func cancel() { points.removeAll(keepingCapacity:true); epoch="" }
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
  let handles = [overlay(.zero,level:0),overlay(.zero,level:0)]
  private(set) var toyVisible = false
  private(set) var drawn = false
  private(set) var fps: String?
  private var screen: NSRect?
  private var previous: NSPoint?
  private var gesture = DesktopGesture()
  private var frames = DesktopFrameWatch()
  private var toyEpoch: UInt64 = 0
  private var configuredCoat: String?
  private var configuredScale: Double?
  private(set) var rendererError: String?
  private var wheel = ScrollBatch()
  private var backingScale: CGFloat?
  private var displayHz = 60
  // A dedicated plane submits real rig bitmaps. Interpolating the window's
  // position alone cannot animate a paw between two WebKit callbacks.
  private let body = PlaygroundSprites(frame:.zero)
  private var bodyBudget = MotionBudget()
  private var bodyActive = false, bodyBusy = false
  private var bodyEpoch = 0
  private var bodyRequested = false
  private var dragPacing = DragPacing()
  private var dragDelivery: DispatchWorkItem?
  private var pendingDrag: (frame:Any, anchor:CarryMotion.Sample?)?
  private var carry=CarryMotion()
  private func carryPoint(_ now:Double) -> CarryMotion.Sample? {
    guard !model.config.chase, let previous,
          gesture.carryingBall || (!gesture.pressed && !toyVisible) else {return nil}
    return CarryMotion.Sample(point:previous,time:now,carryingBall:gesture.carryingBall)
  }
  // Pass the final ordinary drag coordinate with its paint. In particular
  // the frame clock can sample the same coordinate as the event monitor.
  // Never queue a press, release, wheel event or a pose across a handoff.
  private var dragInput=DragFrameInput()
  private var bodyStarted = -Double.infinity
  private var bodyIdleSince = -Double.infinity, bodyObserveFrom = 0.0
  var bodyCeiling:Int { bodyBudget.limit }
  var bodyFrames: Int { body.presented }
  var shownBody:CGImage? { body.visibleBody }
  var bodyDensity: CGFloat? { body.displayScale }
  var bodyTarget: Int { bodyBudget.rate }
  private func configureBody(_ target: NSScreen?) {
    let ceiling=FrameClock.target(FrameClock.motion,peak:target?.maximumFramesPerSecond ?? 60,
                                  lowPower:ProcessInfo.processInfo.isLowPowerModeEnabled)
    guard bodyBudget.limit != ceiling else { return }
    setBodyActive(false)
    bodyBudget.reset(ceiling)
    updateClockRate()
    web.send("window.muciBodyHz=\(ceiling)")
  }
  private var bodyReturn: DispatchWorkItem?
  private func revealWebBody() {
    bodyReturn?.cancel()
    bodyReturn=nil
    carry=CarryMotion()
    guard body.ready else { return }
    CATransaction.begin();CATransaction.setDisableActions(true)
    body.clear()
    if !spin.ownsSurface { web.layer?.opacity=1 }
    CATransaction.commit()
  }

  // The JS release message precedes the WebKit compositing transaction.
  // Hold just the last complete bitmap until the canvas has had a paint
  // opportunity. A new native frame, explicit stop or monitor change
  // invalidates the pending handoff. Never retain it across a suspension.
  private func returnBodyAfterPaint() {
    guard body.ready else {return}
    let epoch=bodyEpoch
    let timeout=DispatchWorkItem { [weak self] in
      guard let self, !self.bodyActive, self.bodyEpoch==epoch else {return}
      self.revealWebBody()
    }
    bodyReturn=timeout
    DispatchQueue.main.asyncAfter(deadline:.now()+0.08,execute:timeout)
    web.callAsyncJavaScript("""
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
      """,arguments:[:],in:nil,in:.page) { [weak self] _ in
      guard let self, !self.bodyActive, self.bodyEpoch==epoch, self.bodyReturn != nil else {return}
      self.revealWebBody()
    }
  }

  private func setBodyActive(_ on: Bool, afterPaint:Bool=false) {
    let requested=on && !overText && bodyBudget.limit>60
    guard requested != bodyActive else {
      if !requested && !afterPaint && bodyReturn != nil {revealWebBody()}
      return
    }
    bodyReturn?.cancel()
    bodyReturn=nil
    if !requested { dragInput.cancel() }
    bodyActive=requested
    if requested {
      // Do not attribute an idle interval or WebKit cold start to GPU
      // overload. Later, sustained misses use the same budget as the home view.
      let now=CACurrentMediaTime()
      if now-bodyIdleSince>0.35 {
        bodyBudget.reset(bodyBudget.limit)
        bodyObserveFrom=now+0.35
      }
    } else {
      bodyIdleSince=CACurrentMediaTime()
      bodyEpoch &+= 1
      bodyBusy=false
      // The WebKit watchdog may briefly report off and on around one
      // slow paint. Retain only the current paired positions until the
      // displayed sprites are actually removed. Drop any pending packet.
      cancelDragDelivery(keepAnchor:afterPaint && gesture.carryingBall)
      bodyRequested=false
      if afterPaint && !overText && !spin.ownsSurface && awaitingFrames {returnBodyAfterPaint()}
      else {revealWebBody()}
    }
    updateClockRate()
  }
  private func drawBody() {
    guard bodyActive else {return}
    guard awaitingFrames, !overText, !spin.ownsSurface else { setBodyActive(false);return }
    let now=CACurrentMediaTime()
    if now>=bodyObserveFrom && bodyBudget.desktopTick(now:now,drawing:bodyBusy,
        pending:bodyRequested,started:bodyStarted,dragging:gesture.dragging) {
      cancelDragDelivery()
      updateClockRate()
    }
    if let point=carryPoint(now),
       let delta=carry.advance(point,hz:bodyBudget.rate) {
      body.placeCarry(delta)
    }
    guard !bodyBusy else {bodyRequested=true;return}
    requestBody()
  }
  private func requestBody() {
    let epoch=bodyEpoch, toy=toyEpoch, now=CACurrentMediaTime()
    bodyBusy=true
    bodyRequested=false
    bodyStarted=now
    let anchor=carryPoint(now)
    let input = dragInput.take(at:now) ?? ""
    web.evaluateJavaScript(input + "window.muciBodyFrame?.(\(bodyBudget.rate))") { [weak self] value,error in
      guard let self, self.bodyEpoch==epoch else {return}
      self.bodyBusy=false
      guard error==nil, self.awaitingFrames, !self.overText, !self.spin.ownsSurface else {
        self.setBodyActive(false); return
      }
      if let active = value as? Bool, !active {
        self.setBodyActive(false,afterPaint:true)
        return
      }
      if toy == self.toyEpoch && !(value is NSNull) {
        guard let value else {self.setBodyActive(false);return}
        if self.gesture.dragging {
          // If WebKit has finished a late draw, start its one outstanding
          // successor before decoding the body and toy on the main thread.
          // Do not enqueue a second request while WebKit is still drawing.
          let late = self.bodyRequested
          if late && self.bodyActive { self.requestBody() }
          self.deliverDrag((value,anchor),late:late)
        }
        else {self.presentBody(value,anchor:anchor)}
      }
      // One outstanding draw plus at most one coalesced request. Resolve
      // the latest input without a second display interval in the queue.
      if self.bodyRequested && self.bodyActive { self.requestBody() }
    }
  }
  private func cancelDragDelivery(keepAnchor:Bool=false) {
    dragDelivery?.cancel()
    dragDelivery=nil
    pendingDrag=nil
    dragPacing=DragPacing()
    if !keepAnchor { carry=CarryMotion() }
  }
  private func deliverDrag(_ value:(frame:Any,anchor:CarryMotion.Sample?), late:Bool) {
    // One retained packet at most. It contains both the body and yarn.
    // Replace a superseded packet without adding another period of delay.
    if dragDelivery != nil {pendingDrag=value;return}
    let delay=dragPacing.delay(at:CACurrentMediaTime(),hz:bodyBudget.rate,late:late)
    guard delay>0 else {presentBody(value.frame,anchor:value.anchor);return}
    pendingDrag=value
    let epoch=bodyEpoch, toy=toyEpoch
    let item=DispatchWorkItem { [weak self] in
      guard let self, self.bodyEpoch==epoch, self.toyEpoch==toy else {return}
      self.dragDelivery=nil
      let packet=self.pendingDrag
      self.pendingDrag=nil
      guard let packet, self.bodyActive, self.gesture.dragging, self.awaitingFrames,
            !self.overText, !self.spin.ownsSurface else {return}
      self.presentBody(packet.frame,anchor:packet.anchor)
    }
    dragDelivery=item
    DispatchQueue.main.asyncAfter(deadline:.now()+delay,execute:item)
  }
  private func presentBody(_ frame: Any?,anchor:CarryMotion.Sample?=nil) {
    CATransaction.begin();CATransaction.setDisableActions(true)
    let now=CACurrentMediaTime()
    let prior=carry.rejoining(at:now) ? body.followCenter : nil
    if body.update(frame) {
      let eligible = gesture.carryingBall ? anchor?.carryingBall == true :
        body.canFollow && !gesture.pressed && !toyVisible && anchor?.carryingBall == false
      let offset=carry.accept(eligible ? anchor : nil,at:CACurrentMediaTime())
      if let offset {body.placeCarry(offset)}
      if let prior,let previous,let next=body.followCenter,
         let correction=carry.rejoin(from:prior,to:next,pointer:previous,at:now) {
        body.placeCarry(CGPoint(x:(offset?.x ?? 0)+correction.x,y:(offset?.y ?? 0)+correction.y))
      }
      if web.layer?.opacity != 0 {web.layer?.opacity=0}
    } else {setBodyActive(false)}
    CATransaction.commit()
  }
  var dragging: Bool { gesture.dragging }
  private var longPress: Bool { gesture.holding }
  let mark = CursorMarker()
  private let arrow = PointerLease()
  private var overText = false, cursorBusy = false
  private var nextShapeCheck = 0.0
  private var shape = PointerShape.other
  private let probe = CommandLine.arguments.contains("--measure")

  private func updatePointer(force: Bool = false) {
    let c = model.config, now = CACurrentMediaTime()
    guard !paused, web.isReady, loginCheck == nil else {
        arrow.release()
        mark.present(false)
        return
    }
    if testing || probe {
        // Synthetic input has its own position and must never hide the user's pointer.
        if mark.ready { mark.present(drawn && panel.isVisible) }
        return
    }
    let replace = c.replaceArrow
    if force || now >= nextShapeCheck {
        nextShapeCheck = now + ((c.avoidText || replace) ? 1.0/30 : 0.1)
        shape = (c.busyCursor || c.avoidText || replace) ? PointerShape.classify(.currentSystem) : .other
        let text = c.avoidText && shape == .text && !gesture.pressed && !toyVisible
        if text != overText {
            overText = text
            if text { setBodyActive(false); arrow.release(); mark.clear(); sleepMarks.stop() }
            web.send("muciText(\(text))")
        }
        let busy = c.busyCursor && shape == .busy
        if busy != cursorBusy {
            cursorBusy = busy
            web.send("muciBusy(\(busy))")
        }
    }
    // The overlay belongs to its own all-desktops space. AppKit reports
    // isOnActiveSpace == false even while its panel is on screen. Keep
    // the active-space check for regular AppKit panels only.
    arrow.update(now, eligible: replace && drawn && shape == .arrow && !overText &&
        mark.ready && panel.isVisible && panel.occlusionState.contains(.visible) &&
        (usesOverlaySpace || panel.isOnActiveSpace))
    if mark.ready { mark.present(arrow.hidden) }
  }
  private var timer: CADisplayLink?
  private var overlaySpace: OverlaySpace?
  private var visibilityCheck: DispatchWorkItem?
  private var loginCheck: DispatchWorkItem?
  private let spin = SpinPlayback()
  private let sleepMarks = SleepMarks(desktop: true)
  private var cadence = DesktopHandoff()
  // WebKit can defer both the animation callback and the JS timer.
  // Keep one reschedulable native deadline, armed only by active draws.
  // A stuck page cannot accumulate more requests without drawing again.
  private let frameCheck = DispatchSource.makeTimerSource(flags:.strict,queue:.main)
  // A single display pulse can be outstanding. Never queue a burst of
  // catch-up frames while the renderer or the window is unavailable.
  private var pulse = RestPulse()
  private var descent = BodyDescent()
  private var smoothDescent = false
  private static let descentKey = "Cat.lieDown"
  // Only keep the native deadline on the low-latency path while WebKit
  // is handing off between Spaces. One lease covers overlapping notices.
  private let endHandoff = DispatchSource.makeTimerSource(queue:.main)
  private var handoff: NSObjectProtocol?
  var protectingHandoff: Bool { handoff != nil }
  var usesOverlaySpace: Bool { overlaySpace != nil }
  private var watchdog: Timer?
  private var monitors = [Any]()
  private var observers: [(NotificationCenter,NSObjectProtocol)] = []
  private var power = DesktopPowerState()
  private var sleeping: Bool { power.sleeping }
  private var locked = false, excluded = false, running = false
  private var confirmed = false
  private var paused: Bool { !running || model.paused || sleeping || locked || excluded || model.insideStudio }
  private var coat: String { model.config.choice }
  private var scale: Double { model.config.cursorScale }
  private let testing = CommandLine.arguments.contains("--self-check")
  var status: String { fps ?? "" }
  private(set) var displayUpdates = 0
  var onSelfCheckFrame: (() -> Void)?
  private(set) var installedMonitors = 0

  init(model:AppModel, onReading:@escaping (String)->Void) {
    self.model = model
    self.onReading = onReading
    super.init()
    frameCheck.setEventHandler { [weak self] in
      guard let self, self.awaitingFrames else { return }
      // The display link itself can pause as a Space changes. Let this
      // same one-shot deadline claim the ticket, never send it twice.
      let age = CACurrentMediaTime() - self.pulse.paint
      if age < 0.020 {
        if age < self.pulse.deadline && self.pulse.ticket != nil {
          self.frameCheck.schedule(deadline:.now() + (self.pulse.deadline-age))
          return
        }
        self.sendRestPulse()
        // A display-link callback may already have consumed the ticket.
        // Keep the ordinary recovery deadline unless a new frame arrives.
        self.frameCheck.schedule(deadline:.now() + (0.021-age))
        return
      }
      self.pulse.cancel()
      self.web.send("window.muciRecoverFrame?.()")
    }
    frameCheck.activate()
    endHandoff.setEventHandler { [weak self] in
      guard let self, self.protectingHandoff else { return }
      // A previous deadline may have been enqueued before a new notice.
      let remaining = self.cadence.until - CACurrentMediaTime()
      if remaining > 0 { self.endHandoff.schedule(deadline:.now()+remaining) }
      else { self.finishHandoff() }
    }
    endHandoff.activate()
    for handle in handles { handle.contentView = ToyHandle() }
    web.onReady = { [weak self] in
      self?.bodyBudget.reset(0)
      guard let self, self.running else { return }
      self.syncOptions()
      self.model.desktopBecameReady()
      self.refresh()
    }
    web.onMessage = { [weak self] message in self?.received(message) }
    web.onFailure = { [weak self] error in
      guard let self, self.running else { return }
      self.rendererError = error
      self.restore()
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
    body.resolvedCanvas=true
    body.frame=host.bounds
    body.autoresizingMask=[.width,.height]
    host.addSubview(body)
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
    timer = clock
    updateClockRate()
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
    watch(.NSProcessInfoPowerStateDidChange) { d,_ in d.updateDisplay() }
    watch(NSWindow.didChangeOcclusionStateNotification) { d,note in
        guard let window = note.object as? NSWindow, window === d.panel else { return }
        d.updateFrameWatch()
        // The panel can return before WebKit reports visibility, without
        // a foreground app change (e.g. closing the launcher).
        if window.occlusionState.contains(.visible) {
            d.protectFrames()
            if d.mark.ready { d.updatePointer(force:true) }
        } else {
            // Restore the system pointer, but don't discard a recent frame.
            // A cached bitmap need not be sent again when the panel returns.
            d.arrow.update(CACurrentMediaTime(),eligible:false)
            d.mark.present(false)
        }
    }
    watch(NSWorkspace.activeSpaceDidChangeNotification,ws) { d,_ in
      d.reconnect()
      d.protectFrames(spaceChanged:true)
    }
    watch(NSWorkspace.didActivateApplicationNotification,ws) { d,note in
      // Resolve exclusions first. The notification already identifies
      // the new owner, even while the old process is being torn down.
      if let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
         !app.isTerminated, let id = app.bundleIdentifier, !id.isEmpty {
        d.focusChanged(to:id,activation:true)
      } else {
        d.evaluateFocus(activation:true)
      }
      d.protectFrames(activation:true)
    }
    watch(NSWorkspace.didLaunchApplicationNotification,ws) { d,note in
        guard !d.testing, d.model.config.launchReaction && !d.paused,
              let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.activationPolicy == .regular, app != .current else { return }
        d.web.send("if(cat) cat.trigger('loading')")
    }
    watch(NSWorkspace.accessibilityDisplayOptionsDidChangeNotification,ws) { d,_ in d.applySettings() }
    watch(NSWorkspace.screensDidSleepNotification,ws) { d,_ in d.power.screensAsleep = true; d.refresh() }
    watch(NSWorkspace.willSleepNotification,ws) { d,_ in d.power.systemAsleep = true; d.refresh() }
    watch(NSWorkspace.screensDidWakeNotification,ws) { d,_ in d.power.screensAsleep = false; d.resumeSession() }
    watch(NSWorkspace.didWakeNotification,ws) { d,_ in d.power.systemAsleep = false; d.resumeSession() }
    watch(NSWorkspace.sessionDidResignActiveNotification,ws) { d,_ in d.locked = true; d.refresh() }
    watch(NSWorkspace.sessionDidBecomeActiveNotification,ws) { d,_ in d.locked = false; d.resumeSession() }
    reconnect()
  }

  func applySettings() {
    evaluateFocus()
    syncOptions()
    previous = nil
    if !paused && !testing { move() }
  }

  private func syncOptions() {
    cancelDragDelivery()
    // As with followStep, Reduce Motion must never predict a new
    // position. Interpolate only the displacement already on screen.
    smoothDescent = !model.config.debug
    resetDescent()
    flushWheel()
    if model.config.mark == .system { arrow.release(); mark.clear() }
    nextShapeCheck = 0
    if !model.config.enabled(.drag) && gesture.pressed && !gesture.onToy { cancelGesture() }
    if configuredCoat != coat || configuredScale != scale {
      if configuredCoat != coat || gesture.onToy { cancelGesture() }
      invalidateHandles()
      configuredCoat = coat
      configuredScale = scale
    }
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
          !toyVisible && !gesture.pressed {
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
  private func spinRate(on target: NSScreen?) -> Int {
    ScreenMap.spinRate(peak:target?.maximumFramesPerSecond ?? 60,
                       lowPower:ProcessInfo.processInfo.isLowPowerModeEnabled)
  }

  // Opening the app launcher can send hundreds of display notifications
  // without changing any screen bounds. Never order the panel out, clear
  // the WebKit canvas, or restart the current gesture in that case.
  private func updateDisplay() {
    guard !paused, web.isReady else { return }
    if let screen, panel.frame == screen, panel.isVisible,
       let target = NSScreen.screens.first(where: { $0.frame == screen && $0.backingScaleFactor == backingScale }) {
      // A refresh-rate or power change affects the next clip only. Do
      // not reset pointer capture or change a clip that's already playing.
      configureBody(target)
      let rate = spinRate(on:target)
      if rate != displayHz {
        displayHz = rate
        updateClockRate()
        web.send("window.muciDisplayHz=\(rate);")
      }
      return
    }
    // Re-evaluate even a stationary pointer after a resolution change or
    // unplug. Bypass the cached bounds, which may refer to a removed screen.
    let point = testing ? previous ?? NSEvent.mouseLocation : NSEvent.mouseLocation
    previous = nil
    move(at:point, leftPressed:testing ? gesture.pressed : nil, remap:true)
  }

  private func updateClockRate() {
    let top = Float(bodyActive ? bodyBudget.rate : displayHz)
    timer?.preferredFrameRateRange = CAFrameRateRange(
        minimum:(bodyActive || protectingHandoff) ? top : 60, maximum:top, preferred:top)
  }

  private func finishHandoff() {
    guard let token = handoff else { return }
    endHandoff.schedule(deadline:.distantFuture)
    handoff = nil
    cadence = DesktopHandoff()
    ProcessInfo.processInfo.endActivity(token)
    updateClockRate()
  }

  // App activation can lead the actual Space change by several frames.
  // A stationary pointer and an always-visible page produce no input or
  // visibility event. Cover both edges without flooding the WebKit queue.
  private func protectFrames(spaceChanged: Bool = false, activation: Bool = false) {
    guard !paused, web.isReady, panel.isVisible else { return }
    let now = CACurrentMediaTime()
    // A Space notification may immediately follow activation. Coalesce
    // WebKit messages, but keep native pacing through the subsequent
    // window close and focus transfer. Never shorten a pending deadline.
    let plan = cadence.begin(at:now,space:spaceChanged,activation:activation,
                             nativeSleep:activation && sleepMarks.isAnimating)
    // Even when the page notification coalesces with activation, extend
    // the sleeping body's frame deadline through the native handoff.
    var request = plan.request ? "window.muciSpaceChanged();" : ""
    if spaceChanged && displayHz >= 90 {
      request += "window.muciProtectSleep?.(2500);"
    }
    // An activation within the same Space lease is already covered.
    // Reading the foreground process's cursor during its teardown can
    // require a synchronous trip to WindowServer. Defer only the next
    // idle busy-cursor poll, never pointer input or text/arrow checks.
    if activation && !plan.request && model.config.busyCursor &&
       !model.config.avoidText && !model.config.replaceArrow && !gesture.pressed {
      nextShapeCheck = max(nextShapeCheck,now+0.035)
    }
    if !request.isEmpty { web.send(request) }
    if plan.extended { scheduleHandoff(at:now) }
  }

  private func scheduleHandoff(at now:Double) {
    if handoff == nil {
      handoff = ProcessInfo.processInfo.beginActivity(
          options:[.userInitiatedAllowingIdleSystemSleep,.latencyCritical],
          reason:"Maintain frame pacing across desktop and sleep transitions")
      updateClockRate()
    }
    endHandoff.schedule(deadline:.now() + (cadence.until-now))
  }

  private func reconnect() {
    evaluateFocus()
    refresh()
    verifyVisibility()
  }

  private func resumeSession() {
    guard running, !locked, !sleeping else { return }
    let previouslyExcluded = excluded
    reconnect()
    // AppModel resets the audio baseline itself on an exclusion transition.
    if !previouslyExcluded && !excluded && !model.paused {
      model.sound.resumeReactions()
    }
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
    arrow.release()
    overText = false
    cursorBusy = false
    nextShapeCheck = 0
    cancelLoginCheck()
    stopMotion()
    finishHandoff()
    visibilityCheck?.cancel()
    visibilityCheck = nil
    timer?.isPaused = true
    wheel = ScrollBatch()
    mark.clear()
    backingScale = nil
    suspendFrameWatch()
    panel.orderOut(nil)
    invalidateHandles()
    previous = nil
    gesture = DesktopGesture()
    screen = nil
    drawn = false
    fps = nil

    onReading(rendererError ?? (paused ? "Cat · 桌面互动已暂停" : "Cat"))
    if web.isReady {
      let transient = running && excluded && !model.paused && !model.insideStudio && !locked && !sleeping
      web.send("window.muciEpoch=\(toyEpoch); muciStop(\(transient))")
    }
  }

  func retryRenderer() {
    guard running else { return }
    web.retryRenderer()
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
    web.stopRecovery()
    overlaySpace = nil
  }

  private func sendRestPulse() {
    guard let ticket = pulse.take(at:CACurrentMediaTime()) else { return }
    if awaitingFrames && displayHz >= 90 {
      web.send("window.muciRestPulse?.(\(ticket))")
    }
  }

  @objc private func refresh(_ clock: CADisplayLink) {
    if !bodyActive && pulse.ticket != nil { sendRestPulse() }
    spin.observe()
    spin.display(web,now:CACurrentMediaTime())
    flushWheel()
    if testing {
      displayUpdates += 1
      onSelfCheckFrame?()
    } else { move() }
    drawBody()
  }
  private func flushWheel() {
    if let script = wheel.drain() { web.send(script) }
  }
  private var awaitingFrames: Bool {
    !paused && web.isReady && screen != nil && panel.isVisible && panel.occlusionState.contains(.visible)
  }
  private func updateFrameWatch() {
    guard awaitingFrames else { suspendFrameWatch(); return }
    frames.observe(at:CACurrentMediaTime())
    guard watchdog == nil else { return }
    // Check independently of CADisplayLink. The display link can itself
    // stop at the same time as WebKit after a monitor change.
    let check = Timer(timeInterval:1,repeats:true) { [weak self] timer in
      guard let self, self.watchdog === timer else { timer.invalidate(); return }
      guard self.awaitingFrames else { self.suspendFrameWatch(); return }
      if self.frames.expired(at:CACurrentMediaTime()) { self.web.reportStall() }
    }
    check.tolerance = 0.1
    watchdog = check
    RunLoop.main.add(check,forMode:.common)
  }
  private func suspendFrameWatch() {
    frames.suspend()
    watchdog?.invalidate()
    watchdog = nil
  }
  func previewSound(_ happy:Bool) {
    web.send("CatRig.coat='\(coat)'; " + (happy ? "sound.preview()" : "sound.meow(1)"))
  }
  func meow(_ loud: Bool = true) { meow(loud ? 1 : 0, manual: true) }
  func meow(_ level: Int, manual: Bool = false) {
    guard running, loginCheck == nil, !testing || manual, !model.paused, !sleeping, !locked, !excluded else { return }
    if model.insideLab { model.lab?.volumeChanged(level, manual: manual) }
    else { web.send("window.muciMeow(\(level),\(manual))") }
  }
  private func event(_ e:NSEvent, global:Bool = false) {
    guard !testing, !paused, loginCheck == nil else { return }
    if global && !confirmed {
      confirmed = true
      model.inputStatus = "已收到来自其他应用的鼠标事件。"
    }
    // The mouse can already be elsewhere by the time a global monitor runs.
    // Use the actual event hotspot for a strike, then resume upstream polling.
    let point: NSPoint
    if !global, let window = e.window {
      point = window.convertPoint(toScreen:e.locationInWindow)
    } else if let q = e.cgEvent?.location, let main = NSScreen.screens.first {
      point = ScreenMap.cocoaPoint(q,primary:main.frame)
    } else { point = NSEvent.mouseLocation }
    switch e.type {
    case .scrollWheel: move("scroll", e.scrollingDeltaX, -e.scrollingDeltaY, at:point)
    case .leftMouseUp: move(at:point, leftPressed:false)
    case .leftMouseDragged:
      // A queued global drag may arrive after refresh() sampled a newer
      // location, or even after release. Never replay the stale point.
      if global { move() } else { move(at:point, leftPressed:true) }
    case .leftMouseDown:
      move(e.modifierFlags.contains(.control) ? "auxiliary" : "left", at:point,
           leftPressed:true, downWindow:global ? nil : e.window)
    case .rightMouseDown: move("right", at:point)
    case .otherMouseDown where e.buttonNumber == 2: move("both", at:point)
    default: break
    }
  }

  private func target(at p: CGPoint, window: NSWindow?) -> DesktopGesture.Target {
    guard toyVisible, let i = handles.firstIndex(where: { $0 === window && $0.isVisible }) else {
      return .pointer
    }
    guard ToyHitArea.contains(p, in:handles[i].frame) else { return .pointer }
    return i == 0 ? .ball : .tail
  }
  private func cancelGesture() {
    dragInput.cancel()
    cancelDragDelivery()
    flushWheel()
    let action = gesture.cancel()
    if !action.isEmpty {
      web.send("if(cat && lastMove) input(lastMove.x,lastMove.y,CatRig.coat,window.muciScale,'\(action)',0,0)")
    }
  }
  private func invalidateHandles() {
    dragInput.cancel()
    cancelDragDelivery()
    toyEpoch &+= 1
    for handle in handles {
      handle.ignoresMouseEvents = true
      handle.orderOut(nil)
    }
  }
  func move(
    _ action: String = "", _ dx: CGFloat = 0, _ dy: CGFloat = 0, at eventPoint: NSPoint? = nil,
    leftPressed: Bool? = nil, downWindow: NSWindow? = nil, remap: Bool = false
  ) {
    guard web.isReady, !paused, loginCheck == nil else { return }
    updatePointer(force: !action.isEmpty && model.config.avoidText)
    let p = eventPoint ?? NSEvent.mouseLocation
    // Reading button state may synchronize with the foreground window.
    // A stationary pet with no gesture or toy has no use for that read.
    let needsInput = remap || p != previous || !action.isEmpty || gesture.pressed
    guard needsInput || toyVisible else { return }
    // A known left-down event already makes both toy handles passive.
    // Keep the live button query for release, other buttons and display ticks.
    let buttons = leftPressed == nil || (toyVisible && leftPressed == false) ? NSEvent.pressedMouseButtons : 0
    let left = leftPressed ?? (buttons & 1 != 0)
    // Resume hit testing on button-up even if the pointer has not moved.
    if toyVisible {
      let pressing = left || buttons > 1
      for handle in handles where handle.isVisible {
        let pass = ToyHitArea.passesThrough(p, in:handle.frame, pressed:pressing)
        if handle.ignoresMouseEvents != pass { handle.ignoresMouseEvents = pass }
      }
    }
    guard needsInput else { return }
    let cached = remap ? nil : screen
    guard let frame = cached.flatMap({ ScreenMap.contains(p,in:$0) ? $0 : nil }) ??
      ScreenMap.frame(for:p,in:NSScreen.screens.map(\.frame)) else { return }
    let switched = screen != frame || remap
    var prepare = ""
    if switched {
      flushWheel()
      stopMotion()
      arrow.release()
      mark.clear()
      let movingAcrossDisplays = screen != nil && screen != frame
      screen = frame
      if panel.frame != frame {
        panel.setFrame(frame, display:true)
        if panel.isVisible { overlaySpace?.keepLive(panel) }
      }
      show(panel)
      updateFrameWatch()
      invalidateHandles()
      gesture = DesktopGesture()
      // WKWebView's first layout and its backing-scale notification are
      // asynchronous. Tell the renderer which physical viewport to await.
      let target = NSScreen.screens.first(where: { $0.frame == frame })
      displayHz = spinRate(on:target)
      configureBody(target)
      updateClockRate()
      let dpr = target?.backingScaleFactor ?? panel.backingScaleFactor
      backingScale = dpr
      if movingAcrossDisplays { prepare = "muciStop(); muciText(\(overText)); muciBusy(\(cursorBusy)); " }
      else if remap { prepare = "muciHideMark(); if(cat && lastMove) input(lastMove.x,lastMove.y,CatRig.coat,window.muciScale,'cancel',0,0); " }
      prepare += "window.muciDisplayHz=\(displayHz); window.muciExpectedViewport=" + ScreenMap.viewport(for:frame,backingScale:dpr) + "; "
    }
    if gesture.pressed && (action == "left" || action == "auxiliary") { cancelGesture() }
    let hit = action == "left" ? target(at:p,window:downWindow) : .pointer
    let wasDragging = gesture.dragging
    let commands = gesture.commands(overText ? "" : action, at:p, down:left, now:CACurrentMediaTime(),
                                    hit:hit, allowDrag:model.config.enabled(.drag),
                                    temporary:model.config.dragBall && !toyVisible)
    guard switched || p != previous || !commands.isEmpty else { return }
    let batchScroll = !switched && p == previous && commands == ["scroll"] &&
        !gesture.pressed && !wasDragging
    if !batchScroll { flushWheel() }
    if !commands.isEmpty && !gesture.carryingBall { carry=CarryMotion() }
    if !overText { setBodyActive(true) }
    previous = p
    mark.move(to:p,in:frame)
    if wasDragging != gesture.dragging {
      if let queued=dragInput.take() { web.send(queued) }
      invalidateHandles()
    }
    // Preserve the exact event coordinate in the local WebKit viewport.
    var input = prepare + "window.muciEpoch=\(toyEpoch); "
    let point="\(p.x-frame.minX),\(frame.maxY-p.y),'\(coat)',\(scale)"
    if bodyActive && gesture.dragging && wasDragging && commands.isEmpty &&
       !switched && action.isEmpty && !overText && !spin.ownsSurface {
      let args="\(point),'',\(dx),\(dy)"
      if let queued=dragInput.append(args,epoch:input,at:CACurrentMediaTime()) { web.send(queued) }
      return
    }
    for command in (commands.isEmpty ? [""] : commands) {
      input += "input(\(point),'\(command)',\(dx),\(dy));"
    }
    if switched && toyVisible { input += " pinBall(true)" }
    if let queued=dragInput.take() { web.send(queued) }
    if batchScroll {
      if let script = wheel.append(input) { web.send(script) }
    } else { web.send(input) }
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
    if gesture.onToy { cancelGesture() }
    invalidateHandles()
    toyVisible = true
    web.send("window.muciEpoch=\(toyEpoch); pinBall(true)")
  }
  func hideToy() {
    if gesture.onToy { cancelGesture() }
    toyVisible = false
    invalidateHandles()
    web.send("window.muciEpoch=\(toyEpoch); pinBall(false)")
  }

  private static let motionKey = "Cat.motion"
  private var motionTarget: CGPoint?

  private func resetDescent() {
    descent = BodyDescent()
    web.layer?.removeAnimation(forKey:Self.descentKey)
  }

  private func easeDescent(_ height:Double?, at now:Double) {
    guard let height, smoothDescent, displayHz >= 90,
          !toyVisible, !gesture.pressed, !overText, let layer = web.layer else {
      descent = BodyDescent()
      return
    }
    guard let backingScale else { return }
    let pixel = 1/max(1,backingScale)
    guard let diff = descent.correction(height:height,time:now,pixel:pixel) else { return }
    guard layer.animation(forKey:Self.motionKey) == nil else { return }
    let target = layer.transform
    let pivot = (0.5-layer.anchorPoint.y)*layer.bounds.height
    let extent = max(1,176*scale)
    let remaining = max(0,(layer.presentation()?.transform.m22 ?? target.m22)-target.m22)
    let delta = min(pixel/extent,remaining+diff/extent)
    // Interpolate the measured compression with planted feet. All
    // intermediate heights are bounded by the previous visible pose.
    let start = BodyDescent.from(target,pivot:pivot,delta:delta)
    let step = CABasicAnimation(keyPath:"transform")
    step.fromValue = NSValue(caTransform3D:start)
    step.toValue = NSValue(caTransform3D:target)
    step.duration = min(0.046,5/Double(displayHz))
    step.timingFunction = CAMediaTimingFunction(name:.linear)
    let hz = Float(displayHz)
    step.preferredFrameRateRange = CAFrameRateRange(minimum:hz,maximum:hz,preferred:hz)
    layer.add(step,forKey:Self.descentKey)
  }

  private func stopMotion() {
    setBodyActive(false)
    resetDescent()
    pulse.cancel()
    frameCheck.schedule(deadline:.distantFuture)
    spin.stop(web)
    sleepMarks.stop()
    motionTarget = nil
    guard let layer = web.layer else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer.removeAnimation(forKey:Self.motionKey)
    layer.transform = CATransform3DIdentity
    CATransaction.commit()
  }

  // With Reduce Motion, WebKit can deliver one walking pose per two
  // display refreshes. Join only confirmed positions, never project a
  // velocity. Replacing this animation always starts at the visible point.
  static func followStep(from shown: CGPoint, previous: CGPoint, to target: CGPoint,
                         hz: Int) -> CABasicAnimation? {
    let dx = target.x - previous.x, dy = target.y - previous.y
    let x = target.x - shown.x, y = target.y - shown.y
    guard hypot(dx,dy) <= 32, hypot(x,y) <= 48, dx*x + dy*y > 0 else { return nil }
    let step = CABasicAnimation(keyPath:"transform")
    step.fromValue = NSValue(caTransform3D:CATransform3DMakeTranslation(shown.x,shown.y,0))
    step.toValue = NSValue(caTransform3D:CATransform3DMakeTranslation(target.x,target.y,0))
    step.timingFunction = CAMediaTimingFunction(name:.linear)
    step.duration = 0.025
    if hz > 60 {
      let rate = Float(min(hz,120))
      step.preferredFrameRateRange = CAFrameRateRange(minimum:60,maximum:rate,preferred:rate)
    }
    return step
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
    resetDescent()
    let sign = web.superview?.isFlipped == true ? 1.0 : -1.0
    let target = CGPoint(x:x,y:sign*y)
    var start = target
    var follow: CABasicAnimation?
    let bounded = parts[5] == "2"
    guard !bounded || (dx == 0 && dy == 0) else { return }
    if (bounded || parts[5] == "1"), !toyVisible, !dragging, !longPress,
       let last = motionTarget, let live = layer.presentation() {
      let shown = CGPoint(x:live.transform.m41,y:live.transform.m42)
      if bounded {
        follow = Self.followStep(from:shown,previous:last,to:target,hz:displayHz)
      } else if hypot(last.x-x,last.y-target.y) < 140 && hypot(shown.x-x,shown.y-target.y) < 140 {
        start = shown
      }
    }
    let offset = (toyVisible || dragging || longPress) ? target : CGPoint(x:x+dx,y:sign*(y+dy))
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    // Keep a real model position if a Space change discards animations.
    layer.transform = CATransform3DMakeTranslation(x,target.y,0)
    layer.removeAnimation(forKey:Self.motionKey)
    if let follow {
      layer.add(follow,forKey:Self.motionKey)
    } else if start != target || offset != target {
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

  // Only the explicit measurement mode can drive this small reference.
  // The clock runs outside BOTH crops in the spare 16 pt of the matte.
  // WindowServer can send idle notifications while a pose is stationary.
  // A fresh buffer can still contain an identical or a missing pet, both
  // of which must remain visible to the independent pixel checks.
  static func testClockCentre(_ mode:String, size:CGSize, flipped:Bool) -> CGPoint? {
    let corner = mode == "corner"
    guard corner || mode == "spin" || mode == "run" else { return nil }
    let x = corner ? size.width - 210 : size.width / 2
    let y = (corner ? 210 : size.height / 2) + (mode == "run" ? 256 : 144) + 8
    guard x >= 90, x + 90 <= size.width, y >= 8, y + 8 <= size.height else { return nil }
    return CGPoint(x:x,y:flipped ? y : size.height-y)
  }
  private func installTestClock() {
    let args = CommandLine.arguments
    guard probe, args.contains("--measure-layer"),
          let i = args.firstIndex(of:"--measure-window-clock"), i+1 < args.count,
          let host = web.superview, let parent = host.layer,
          parent.sublayers?.contains(where:{ $0.name=="Cat.test.clock" }) != true,
          let point = Self.testClockCentre(args[i+1],size:host.bounds.size,flipped:host.isFlipped)
    else { return }
    let tick = CALayer()
    tick.name = "Cat.test.clock"
    tick.bounds = CGRect(x:0,y:0,width:10,height:4)
    tick.position = point
    tick.backgroundColor = NSColor.white.cgColor
    parent.addSublayer(tick)
    let motion = CABasicAnimation(keyPath:"position.x")
    motion.fromValue = point.x-80
    motion.toValue = point.x+80
    motion.duration = 0.8
    motion.repeatCount = .infinity
    motion.timingFunction = CAMediaTimingFunction(name:.linear)
    motion.preferredFrameRateRange = CAFrameRateRange(minimum:60,maximum:120,preferred:120)
    tick.add(motion,forKey:"test.tick")
    print("sample continuity window-clock",args[i+1])
    fflush(stdout)
  }

  private func received(_ info:String) {
    guard !paused, web.isReady else { return }
    if info == "body on" || info == "body off" {
      setBodyActive(info == "body on" && awaitingFrames,afterPaint:info == "body off")
    } else if info == "cursor live" {
      if !testing && !probe && model.config.replaceArrow && mark.ready {
        arrow.renew(CACurrentMediaTime())
        updatePointer()
      }
    } else if info == "cursor off" {
      arrow.release()
      if !testing && !probe { mark.present(false) }
    } else if info.hasPrefix("mark ") {
      if model.config.mark == .system || overText || info == "mark off" { arrow.release(); mark.clear() }
      else if let screen, let point = previous {
        mark.accept(info, at:point, in:screen, view:web.superview)
        if !mark.ready { arrow.release() }
        else {
          // The heartbeat renews the lease while the page is alive.
          if !testing && !probe { arrow.renew(CACurrentMediaTime()) }
          updatePointer(force:true)
        }
      }
    } else if info == "prepare-sleep" {
      // During lie-down WebKit is the only visible animation until the
      // marks fade in. A Space switch can precede the activation notice.
      // Protect this short interval once; never renew on every frame.
      guard displayHz >= 90, awaitingFrames else { return }
      let now = CACurrentMediaTime()
      if cadence.extend(to:now+2.1) { scheduleHandoff(at:now) }
    } else if info == "pace" || info.hasPrefix("rest-pace ") || info.hasPrefix("sleep-pace ") {
      let asleep = info.hasPrefix("sleep-pace ")
      let values = info.dropFirst(asleep ? 11 : 10).split(separator:" ",maxSplits:1)
      let ticket = values.first.flatMap { UInt64($0) }
      let now = CACurrentMediaTime()
      let height = !asleep && ticket != nil && values.count == 2 ? Double(values[1]) : nil
      easeDescent(height,at:now)
      pulse.arm(ticket,at:now,phase:asleep ? .asleep : .transition)
      // muciRecoverFrame rejects calls before 20 ms. Keep the first
      // eligible deadline close to that bound during a focus transition.
      let urgent = protectingHandoff && displayHz >= 90
      let deadline = urgent ? (ticket == nil ? 0.0205 : pulse.deadline) : 0.022
      frameCheck.schedule(deadline:.now() + deadline,
                          leeway:.microseconds(urgent ? 200 : 1000))
    } else if info.hasPrefix("sleep ") {
      sleepMarks.update(info,in:overText ? nil : web.superview,hz:displayHz)
    } else if info.hasPrefix("spin ") {
      spin.accept(info,in:web)
      if spin.ownsSurface && bodyReturn != nil {revealWebBody()}
    } else if info.hasPrefix("motion ") {
      continueMotion(info)
    } else if info.hasPrefix("fps ") {
      updateFrameWatch()
      fps = info
      onReading("Cat · " + info.replacingOccurrences(of:"worstMs",with:"最长帧间隔 (ms)"))
    } else if info == "drawn" {
      if probe { installTestClock() }
      updateFrameWatch()
      drawn = true
      // The bitmap arrives *before* the first drawn message. Apply it in
      // the same frame, including after a transient exclusion or resume.
      if mark.ready { updatePointer(force:true) }
      if rendererError != nil {
        rendererError = nil
        onReading("Cat")
      }
    } else if info.hasPrefix("ball "), let screen, toyVisible, !gesture.dragging {
      let parts = info.split(separator:" ")
      guard parts.count == 7, UInt64(parts[1]) == toyEpoch else { return }
      let data = parts.dropFirst(2).compactMap { Double($0).map { CGFloat($0) } }
      guard data.count == 5, data.allSatisfy(\.isFinite), data[2] > 0 else { return }
      for (i, r) in [min(31, max(6,data[2]*0.83)),5].enumerated() {
        let x = screen.minX + data[i*3], y = screen.maxY - data[i*3+1]
        let handle = handles[i]
        guard ScreenMap.contains(NSPoint(x:x,y:y),in:screen) else {
          handle.ignoresMouseEvents = true
          handle.orderOut(nil)
          continue
        }
        handle.setFrame(NSRect(x:x-r,y:y-r,width:2*r,height:2*r),display:true)
        handle.ignoresMouseEvents = ToyHitArea.passesThrough(previous ?? NSEvent.mouseLocation, in:handle.frame,
                                                            pressed:gesture.pressed || NSEvent.pressedMouseButtons != 0)
        show(handle)
      }
    }
  }
}
