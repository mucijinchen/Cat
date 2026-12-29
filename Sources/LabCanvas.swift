import AppKit
import WebKit

// A playground interaction belongs to its original button until the matching
// release or cancellation. Other buttons cannot take over a moving toy.
struct LabPointerCapture {
    private(set) var owner: Int?
    private var missingSince: TimeInterval?
    var active: Bool { owner != nil }
    mutating func begin(_ button: Int) -> Bool {
        guard !active, (0...2).contains(button) else { return false }
        owner = button
        missingSince = nil
        return true
    }
    mutating func end(_ button: Int) -> Bool {
        guard owner == button else { return false }
        cancel()
        return true
    }
    mutating func cancel() {
        owner = nil
        missingSince = nil
    }
    func held(in buttons: Int) -> Bool {
        guard let owner else { return false }
        return (buttons & (1 << owner)) != 0
    }
    // AppKit's physical button state can precede dispatch of mouseUp. Keep
    // ordinary fast throws intact while recovering a genuinely missing event.
    mutating func missedRelease(buttons: Int, at time: TimeInterval) -> Bool {
        guard active, !held(in: buttons) else { missingSince = nil; return false }
        guard let missingSince else { self.missingSince = time; return false }
        return time - missingSince >= 0.08
    }
}

/// All native input stays inside this surface. CatCursor owns the animated layers.
final class LabCanvas: LabDisplayView {
    private let model: AppModel
    private let session: LabSession
    private var layerConfiguration = ""
    private let web = CursorWeb(frame: .zero, extra: "play")
    private var configuration = ""
    private(set) var sceneRate = 0
    private var nativeRate = 0
    private var pulsesInFlight = 0
    private var pulseSerial: UInt64 = 0
    private var presentedSerial: UInt64 = 0
    private var pulseEpoch: UInt = 0
    private(set) var skippedPulses = 0
    let sprites=PlaygroundSprites(frame:.zero)
    private var useSprites=false
    var auditCallback:((Double)->Void)?
    private func requestNative(_ rate:Int) {
        guard nativeRate != rate else { return }
        nativeRate = rate
        setDisplayRate(max(nativeRate,sceneRate))
    }
    private func requestScene(_ rate:Int) {
        guard sceneRate != rate else { return }
        sceneRate = rate
        setDisplayRate(max(nativeRate,sceneRate))
    }
    private var previousPlayback: SheetPlayback?
    private var previousDirection: Int?
    private var previousJoints: Bool?
    private(set) var configuredPet: String?
    private var capture = LabPointerCapture()
    private var pendingDemo: LabDemo?
    private var demoPet: String?
    var hasActiveDemo: Bool { session.active != nil }
    var documentOpen: Bool { panelVisible && showContents && openingAt == nil }
    var player: SheetPlayer { session.player }
    private var failure: String?
    private var ballCenter = CGPoint.zero
    private var ballRadius: CGFloat = 0
    private var guides: LabGuides?
    private var immersive = false
    private var tracking: NSTrackingArea?
    private var inside = false
    private var lastSize = CGSize.zero
    private var initialized = false
    var displaysReadings: Bool { guides?.details == true && guides?.joints == true && session.contacts.lifts.count == 4 }
    var guideVisible: Bool { guides != nil }
    var displayedStatus: LabStatus {session.status}
    private var slowDemo = false
    private static let slowDuration = 5.5
    private var previewStart = 0.0, previewStep = 0
    private var openingAt: Double? {
        didSet {
            if openingAt != nil || oldValue != nil {
                web.send("muciPlay.loading(\(openingAt != nil))")
            }
        }
    }
    let volumeDemo: VolumeDemoControl?
    private var volume = VolumeDemoControl.defaultLevel
    private var previousVolume = VolumeDemoControl.defaultLevel

    private enum Grab {
        case yarn, panel(CGPoint)
    }
    private var grab: Grab?
    private var panelOrigin = CGPoint.zero
    private var panelVisible = false
    private var showContents = false
    private var fileCopy = false
    private var selected: Int?
    private var fileMenu: CGRect?
    private var menuHover: Int?
    private let clock: () -> Double
    private var now: Double { clock() }
    private var mid: CGPoint { CGPoint(x: bounds.midX, y: bounds.midY) }
    // Place the pointer a little below and left of centre. The magnified
    // resting pose extends upward and to the right from its hotspot.
    private var mechanismPoint: CGPoint { CGPoint(x: bounds.width * 0.43, y: bounds.height * 0.34) }
    private var playPoint: CGPoint { CGPoint(x: bounds.width * 0.5 - 49, y: bounds.height * 0.395 - 19) }
    private var panel: CGRect { CGRect(origin: panelOrigin, size: CGSize(width: 214, height: 136)) }
    private var closeBox: CGRect { CGRect(x: panel.minX + 8, y: panel.maxY - 25, width: 18, height: 18) }
    private var textFile: String { selected == 1 ? "meow 副本.txt" : "meow.txt" }
    private var displayedFile = "meow.txt"
    private let contents = "喵，今天也陪你工作。"
    private func file(_ index: Int) -> CGRect {
        CGRect(x: 26, y: bounds.maxY - 126 - 98 * CGFloat(index), width: 104, height: 84)
    }
    private func fileAt(_ point: CGPoint) -> Int? {
        if file(0).contains(point) { return 0 }
        if fileCopy && file(1).contains(point) { return 1 }
        return nil
    }

    init(model: AppModel, session: LabSession, clock: @escaping () -> Double = { ProcessInfo.processInfo.systemUptime }) {
        self.clock = clock
        self.model = model
        self.session = session
        volumeDemo = VolumeDemoControl()
        sprites.thumbnail=session.thumbnail
        super.init(frame: .zero)
        web.autoresizingMask = [.width, .height]
        useSprites = !CommandLine.arguments.contains("--web-only")
        if useSprites {
            sprites.autoresizingMask = [.width,.height]
            addSubview(sprites)
        }
        addSubview(web)
        if let volumeDemo {
            // A native control above the two canvases handles its own drag.
            // It never starts a synthetic paw press, a throw or a virtual file drag.
            addSubview(volumeDemo)
            volumeDemo.onExpand = { [weak session] in session?.volumeExpanded=$0 }
            volumeDemo.onChange = { [weak self] level in self?.setDemoVolume(level) }
        }
        web.onReady = { [weak self] in
            guard let self else { return }
            failure = nil
            sprites.clear()
            web.isHidden = false
            displayVisibilityChanged(isDisplaying)
            window?.invalidateCursorRects(for: self)
            if inside { applyCursor() }
            sync(force: true)
            updateAudio()
            if initialized {
                place(currentPoint ?? playPoint, resetToy: true)
                restoreOpening()
            }
            if initialized, isDisplaying, let demo = pendingDemo {
                pendingDemo = nil
                run(demo,slow:slowDemo)
            }
            needsDisplay = true
        }
        web.onMessage = { [weak self] in self?.receive($0) }
        web.onFailure = { [weak self] reason in
            guard let self else { return }
            failure = reason
            pulseEpoch &+= 1
            pulsesInFlight = 0
            requestScene(0)
            sprites.clear()
            web.isHidden = true
            capture.cancel()
            grab = nil
            ballRadius = 0
            if !session.contacts.lifts.isEmpty { session.contacts.lifts = [] }
            window?.invalidateCursorRects(for: self)
            session.active = nil
            updateAudio()
            if inside { NSCursor.arrow.set() }
            needsDisplay = true
        }
        requestNative(0)
        setAccessibilityLabel("移动指针与宠物互动")
    }
    required init?(coder: NSCoder) { nil }

    func configure(guides: LabGuides?, immersive: Bool) {
        self.guides = guides
        if guides?.joints != true || guides?.details != true {
            if !session.contacts.lifts.isEmpty { session.contacts.lifts = [] }
        }
        if self.immersive != immersive {
            self.immersive = immersive
            window?.invalidateCursorRects(for: self)
            if inside { applyCursor() }
        }
        sync()
    }

    private func sync(force: Bool = false) {
        let c = model.config
        let g = guides ?? LabGuides()
        let layers = guides != nil ? "{joints:\(g.joints),targets:\(g.targets),path:\(g.path),details:\(g.details)}" : "null"
        if force || previousPlayback != player.playback ||
                          previousDirection != player.direction || previousJoints != player.joints {
            previousPlayback = player.playback
            previousDirection = player.direction
            previousJoints = player.joints
            web.send("muciPlay.showPreview(\(player.frame))")
        }
        // Guide changes are independent of the controller, toy and transport.
        let options = "'\(c.choice)',\(c.cursorScale),\(c.cursorOptions)"
        if !force && configuration == options {
            if layerConfiguration != layers {
                layerConfiguration=layers
                web.send("muciPlay.setGuides(\(layers))")
            }
            return
        }
        configuration = options
        layerConfiguration=layers
        if configuredPet != c.pet.id {
            if demoPet != c.pet.id { pendingDemo = nil }
            configuredPet = c.pet.id
            // The new controller has no live grab and will publish its own
            // ball location. Do not use hit areas from the old controller.
            cancelCapture()
            ballRadius = 0
            if !session.contacts.lifts.isEmpty { session.contacts.lifts = [] }
        }
        web.send("muciPlay.configure('\(c.choice)',\(c.cursorScale),\(layers),\(c.cursorOptions),true)")
        needsDisplay = true
    }

    private func xy(_ p: CGPoint) -> String { "\(p.x),\(bounds.height - p.y)" }

    private func place(_ point: CGPoint, resetToy: Bool = false) {
        web.send("muciPlay.place(\(xy(point)),\(resetToy))")
    }

    // The JS messages describe the exact pose just drawn. Only the changing
    // labels and hit region cross the process boundary, never the animation data.
    private struct Report: Decodable {
        let action: String?
        let speed: Int?
        let ball: [CGFloat]?
        let lift: [Int]?
    }
    private static let states: [String: (CatAction, String)] = [
        "idle": (.idle, "等待移动"), "walk": (.walk, "跟随指针移动"), "run": (.run, "快速追赶指针"),
        "sit": (.sit, "指针静止，坐下休息"), "lieDown": (.lie, "静止后趴下"), "sleep": (.sleep, "进入睡眠"),
        "wake": (.wake, "移动唤醒"), "loading": (.loading, "正在打开文件"),
        "pawLeft": (.left, "左键点按"), "pawRight": (.right, "右键点按"), "pawBoth": (.both, "双爪拍击"),
        "spinFall": (.spin, "连续快速甩动"), "purr360": (.purr, "轻轻来回摇动"),
        "stretch": (.stretch, "按住拖动"), "meow": (.meow, "音量变化"), "roll": (.roll, "滚动输入")
    ]

    private func receive(_ message: String) {
        guard isDisplaying else { return }
        if message.hasPrefix("cadence ") {
            if message == "cadence motion" {
                requestScene(FrameClock.motion)
            } else if let rate = Int(message.dropFirst(8)), [15,30].contains(rate) {
                requestScene(rate)
            }
            return
        }
        guard message.hasPrefix("play "),
              let report = try? JSONDecoder().decode(Report.self, from: Data(message.dropFirst(5).utf8)) else { return }
        if let key = report.action, let (action, reason) = Self.states[key] {

            let status = LabStatus(action: action, speed: report.speed ?? 0, reason: reason)
            if session.status != status { session.status = status }
        }
        if let ball = report.ball, ball.count == 3, ball.allSatisfy(\.isFinite), ball[2] > 0 {
            ballCenter = CGPoint(x: ball[0], y: bounds.height - ball[1])
            ballRadius = ball[2]
        }
        if let lift = report.lift, lift.count == 4, guides?.joints == true, guides?.details == true {
            if lift != session.contacts.lifts { session.contacts.lifts=lift }
        }
    }

    func shutdown() {
        invalidate()
        if session.scene === self { session.scene = nil }
        pendingDemo = nil
        web.onReady = nil
        web.onMessage = nil
        web.onFailure = nil
        web.stopRecovery()
        web.removeFromSuperview()
    }

    override func displayVisibilityChanged(_ visible: Bool) {
        pulseEpoch &+= 1
        pulsesInFlight = 0
        if !visible { requestScene(0);sprites.stopSleep() }
        web.send("muciPlay.visible(\(visible),true)")
        if visible { restoreOpening() }
        else { ballRadius = 0 }
    }

    private func restoreOpening() {
        if isDisplaying, let start = openingAt, now - start < 1.28 {
            web.send("muciPlay.loading(true)")
        }
    }

    override func displayTick() {
        // Deliver the latest native demo/drag sample before the pose. A slow
        // renderer must never accumulate old frames in its IPC queue.
        if nativeRate > 0 { updateScene() }
        guard sceneRate > 0, isDisplaying, web.isReady else { return }
        auditCallback?(ProcessInfo.processInfo.systemUptime)
        // A complex pose may finish on time while its transfer back to AppKit
        // straddles the next display tick. Overlap just that one transfer at
        // high refresh rates. Never enqueue a third frame behind a slow page.
        let native = useSprites && !sprites.failed
        let capacity = native && effectiveRate > 60 ? 2 : 1
        let busy = pulsesInFlight >= capacity
        noteDisplayLoad(busy: busy)
        if busy { skippedPulses += 1; return }
        let epoch = pulseEpoch
        pulsesInFlight += 1
        if native {
            pulseSerial &+= 1
            let serial = pulseSerial
            web.evaluateJavaScript("muciPlay.nativeFrame(\(effectiveRate))") { [weak self] data,error in
                guard let self, self.pulseEpoch == epoch else {return}
                self.pulsesInFlight -= 1
                guard serial > self.presentedSerial, !self.sprites.failed else { return }
                self.presentedSerial = serial
                if error==nil && (data == nil || data is NSNull) {return}
                let first = !self.sprites.ready
                if error==nil && self.sprites.update(data) {
                    if first { self.web.send("muciPlay.nativeVisible(true)") }
                } else {
                    self.web.send("muciPlay.nativeVisible(false)")
                    self.sprites.clear(failure:true)
                }
            }
            return
        }
        web.send("muciPlay.pulse(\(effectiveRate))") { [weak self] in
            guard let self, self.pulseEpoch == epoch else { return }
            self.pulsesInFlight -= 1
        }
    }

    override func lostFocus() {
        volumeDemo?.collapse()
        // A pending demo must not restart interaction after losing focus.
        // Leaving it active would also send inputs on the next native tick.
        pendingDemo = nil
        if session.active != nil { session.active = nil }
        web.send("muciPlay.cancel()")
        capture.cancel()
        grab = nil
        fileMenu = nil
        markInside(false)
        if immersive { window?.invalidateCursorRects(for: self) }
        if initialized { needsDisplay = true }
    }

    private var currentPoint: CGPoint? {
        guard hasInteractionFocus, let window else { return nil }
        let p = convert(window.mouseLocationOutsideOfEventStream, from: nil)
        return visibleRect.contains(p) ? p : nil
    }

    override func gainedFocus() {
        guard let window else { return }
        if immersive { window.invalidateCursorRects(for: self) }
        let point = currentPoint
        markInside(point != nil)
        if isDisplaying, initialized, web.isReady, let demo = pendingDemo {
            pendingDemo = nil
            run(demo,slow:slowDemo)
        } else if acceptsInput, let point {
            web.send("muciPlay.move(\(xy(point)))")
        }
    }

    override func updateTrackingAreas() {
        if let tracking { removeTrackingArea(tracking) }
        super.updateTrackingAreas()
        let next = NSTrackingArea(rect: .zero, options: [.inVisibleRect, .activeInKeyWindow, .mouseMoved,
                                                         .mouseEnteredAndExited, .enabledDuringMouseDrag],
                                  owner: self, userInfo: nil)
        addTrackingArea(next)
        tracking = next
    }

    // A local cursor rectangle never affects the display's global hide/show count.
    private static let blank = NSCursor(image: NSImage(size: NSSize(width: 8, height: 8), flipped: false) { _ in
        NSGraphicsContext.current?.cgContext.clear(CGRect(x: 0, y: 0, width: 8, height: 8))
        return true
    }, hotSpot: .zero)
    override func resetCursorRects() {
        super.resetCursorRects()
        if immersive && hasInteractionFocus && web.isReady { addCursorRect(visibleRect, cursor: Self.blank) }
    }
    private func applyCursor() {
        if inside && immersive && web.isReady { Self.blank.set() } else { NSCursor.arrow.set() }
    }
    // A demonstration can run while the pointer is over a button. Hold desktop
    // playback only while this visible, focused scene owns the interaction.
    private func updateAudio() {
        let active = hasInteractionFocus && web.isReady && (inside || capture.active || (model.insideControls && session.active != nil))
        if active {
            model.lab = self
            model.insideLab = true
        }
        web.send("muciPlay.audioFocus(\(active))")
        if !active && model.lab === self {
            model.lab = nil
            model.insideLab = false
        }
    }
    func leaveStudio() { markInside(false) }
    private func markInside(_ value: Bool) {
        let previous = inside
        inside = value && hasInteractionFocus
        if inside != previous || !value || model.lab !== self { updateAudio() }
        if immersive && inside != previous { applyCursor() }
    }

    override func layout() {
        super.layout()
        if useSprites { sprites.frame = bounds }
        web.frame = bounds
        guard bounds.width > 330, bounds.height > 172, bounds.size != lastSize else { return }
        if !initialized {
            let waiting = demoPet == model.config.pet.id ? pendingDemo : nil
            reset()
            if let waiting { run(waiting) }
        }
        else {
            panelOrigin = clampPanel(panelOrigin)
            fileMenu = nil
            // Keep the WebKit (top-left) position valid until the next
            // bounds report, even on fractional AppKit-only size changes.
            ballCenter.y += bounds.height - lastSize.height
        }
        lastSize = bounds.size
    }

    private func clampPanel(_ point: CGPoint) -> CGPoint {
        CGPoint(x: min(max(10, point.x), bounds.width - panel.width - 10),
                y: min(max(10, point.y), bounds.height - panel.height - 10))
    }

    func reset() {
        session.player.follow()
        initialized = true
        cancelCapture()
        sync()
        pendingDemo = nil
        place(playPoint, resetToy: true)
        if !session.contacts.lifts.isEmpty { session.contacts.lifts = [] }
        panelVisible = false
        panelOrigin = clampPanel(CGPoint(x: bounds.width - 250, y: bounds.height - 176))
        fileMenu = nil
        fileCopy = false
        selected = nil
        displayedFile = "meow.txt"
        showContents = false
        openingAt = nil
        volume = VolumeDemoControl.defaultLevel; previousVolume = volume
        volumeDemo?.setLevel(VolumeDemoControl.defaultPercent)
        volumeDemo?.collapse()
        ballRadius = 0
        grab = nil
        if session.active != nil { session.active = nil; updateAudio() }
        requestNative(0)
        needsDisplay = true
    }

    // Native ticks drive the progress bar, demos and lost-button checks.
    func updateScene() {
        guard initialized, isDisplaying, !isHiddenOrHasHiddenAncestor else { return }
        let t = now
        if capture.missedRelease(buttons: Int(NSEvent.pressedMouseButtons), at: t) {
            cancelCapture()
        }
        if let demo = session.active {
            // A replacement controller has already dropped its predecessor's
            // grab. Its next native tick must not feed it the previous pet's
            // simulated mouse path, file-open signal or late button-up.
            if demo.canContinue(from: demoPet, in: model.config) {
                advance(demo, t)
            } else {
                if demo == .loading { openingAt = nil }
                manual()
            }
        }
        if let start = openingAt {
            setNeedsDisplay(panel)
            if t - start > 1.28 {
                openingAt = nil
                panelVisible = true
                showContents = true
            }
        }
        if openingAt == nil && session.active == nil && !capture.active { requestNative(0) }
    }

    func volumeChanged(_ level: Int, manual: Bool = false) {
        web.send("muciPlay.meow(\(level),\(manual))")
    }
    func volumeChanged(_ loud: Bool) { volumeChanged(loud ? 1 : 0) }

    private func simulateVolume() {
        volumeChanged(volume == 0 ? -1 : (volume > previousVolume ? 1 : 0))
        previousVolume = volume
        volumeDemo?.setLevel(Int((volume * 100).rounded()))
    }

    private func setDemoVolume(_ percent: Int) {
        let value = CGFloat(percent) / 100
        guard value != volume else { return }
        manual()
        if hasInteractionFocus { markInside(true) }
        volume = value
        simulateVolume()
    }

    private func openFile(at t: Double) {
        displayedFile = textFile
        let document = file(selected ?? 0)
        place(CGPoint(x: document.midX, y: document.midY))
        requestNative(FrameClock.motion)
        openingAt = t
        showContents = false
        panelVisible = true
    }

    func endSlowWalk() {
        guard slowDemo else { return }
        slowDemo=false
        if pendingDemo == .move { pendingDemo=nil }
        guard session.active == .move else { return }
        session.active=nil
        updateAudio()
        if openingAt == nil && !capture.active { requestNative(0) }
    }

    func toggleSlowWalk() {
        guard guides != nil else { return }
        if slowDemo && session.active == .move { endSlowWalk() }
        else { run(.move, slow:true) }
    }

    func resetGuidePose() {
        manual()
        cancelCapture()
        place(playPoint)
        web.send("muciPlay.arrangePet()")
        restoreOpening()
    }

    // Feed small positions into the normal pointer follower, preserving its
    // turn, gait, threshold and ground-contact calculations at every speed.
    private func slowPoint(_ age: Double) -> CGPoint {
        let t = min(Self.slowDuration, max(0, age))
        let small = 0.5 * floor(min(t,3.0)/0.12)
        let follow = CGFloat(max(0,t-3.0))
        // Keep the sub-pixel lead-in. Once moving, cover enough ground for
        // the magnified rig to switch to a walk at every supported size.
        return CGPoint(x: mechanismPoint.x - small - 55 * follow, y: mechanismPoint.y - 12.5 * follow)
    }

    func run(_ item: LabDemo, slow:Bool=false) {
        guard item.available(in: model.config) else { return }
        session.player.follow()
        slowDemo = slow && item == .move
        demoPet = model.config.pet.id
        guard initialized, isDisplaying, web.isReady else { pendingDemo = item; return }
        pendingDemo = nil
        cancelCapture()
        let t = now
        grab = nil
        selected = nil
        fileMenu = nil
        openingAt = nil
        if item == .move {
            place(slowDemo ? slowPoint(0) : CGPoint(x: bounds.width * 0.24, y: bounds.midY))
        } else if item != .loading {
            place(playPoint)
        }
        previewStart = t
        previewStep = 0
        session.active = item
        updateAudio()
        requestNative(FrameClock.motion)
        needsDisplay = true
        switch item {
        case .move: break
        case .left, .right, .both:
            let side = item == .left ? "left" : item == .right ? "right" : "both"
            // A synthetic tap must never cross the ordinary hold threshold
            // if the display link stalls while its paw is still animating.
            web.send("muciPlay.down(\(xy(playPoint)),'\(side)');muciPlay.up(\(xy(playPoint)))")
        case .stretch:
            let p = CGPoint(x: bounds.width * 0.31, y: bounds.height * 0.39)
            web.send("muciPlay.down(\(xy(p)),'yarn')")
        case .loading:
            selected = 0
            openFile(at: t)
        case .roll: web.send("muciPlay.trigger('roll')")
        case .meow:
            volume = volume > 0.7 ? 0.38 : min(1, volume + 0.25)
            simulateVolume()
        case .purr: web.send("muciPlay.trigger('purr360')")
        case .spin: web.send("muciPlay.trigger('spinFall')")
        case .rest: web.send("muciPlay.trigger('sit')")
        case .change:
            model.config.swapCat()
            sync()
        }
    }

    private func advance(_ item: LabDemo, _ t: Double) {
        let age = t - previewStart
        let finish: Double
        switch item {
        case .move:
            if slowDemo {
                web.send("muciPlay.move(\(xy(slowPoint(age))))")
                finish = Self.slowDuration
            } else {
                let x = age < 1.05 ? age * 0.14 : 0.147 + min(1, (age - 1.05) / 0.5) * 0.31
                let y = 0.5 - sin(min(1, age / 1.55) * .pi) * 0.21
                let point = CGPoint(x: bounds.width * (0.24 + x), y: bounds.height * y)
                web.send("muciPlay.move(\(xy(point)))")
                finish = 2.1
            }
        case .left, .right, .both:
            finish = 0.58
        case .stretch:
            if age < 1.10 {
                let f = age / 1.10
                let p = CGPoint(x: (0.31 + f * 0.40) * bounds.width,
                                y: (0.39 - 0.14 * sin(f * .pi)) * bounds.height)
                web.send("muciPlay.move(\(xy(p)),true)")
            } else if previewStep == 0 {
                previewStep = 1
                let end = CGPoint(x: bounds.width * 0.71, y: bounds.height * 0.39)
                web.send("muciPlay.up(\(xy(end)))")
            }
            finish = 2.8
        case .loading: finish = 1.4
        case .roll: finish = 2.0
        case .meow: finish = CatAction.meow.duration
        case .purr: finish = CatAction.purr.duration
        case .spin: finish = CatAction.spin.duration
        case .rest:
            let next = age < 1.0 ? 0 : age < 2.6 ? 1 : age < 4 ? 2 : 3
            if next != previewStep {
                previewStep = next
                let action = ["sit", "lieDown", "sleep", "wake"][next]
                web.send("muciPlay.trigger('\(action)')")
            }
            finish = 4 + CatAction.wake.duration
        case .change: finish = 0.55
        }
        if age >= finish { session.active = nil; updateAudio() }
    }

    private func manual() {
        session.player.follow()
        pendingDemo = nil
        if session.active != nil {
            web.send("muciPlay.cancel()")
            session.active = nil
            updateAudio()
        }
    }

    private func location(_ event: NSEvent) -> CGPoint {
        convert(event.locationInWindow, from: nil).kept(in: bounds, margin: 1)
    }

    private var acceptsInput: Bool {
        initialized && isDisplaying && hasInteractionFocus && web.isReady
    }
    private func cancelCapture() {
        guard capture.active else { return }
        capture.cancel()
        grab = nil
        web.send("muciPlay.cancel()")
        updateAudio()
    }
    private func beginCapture(_ button: Int) -> Bool {
        guard acceptsInput else { return false }
        if capture.active {
            // A new down of the same button proves the old up was lost.
            if capture.owner != button && capture.held(in: Int(NSEvent.pressedMouseButtons)) { return false }
            cancelCapture()
        }
        guard capture.begin(button) else { return false }
        grab = nil
        markInside(true)
        manual()
        requestNative(FrameClock.motion)
        return true
    }
    private func endCapture(_ button: Int, event: NSEvent) {
        guard capture.end(button) else { return }
        grab = nil
        let raw = convert(event.locationInWindow, from: nil)
        web.send("muciPlay.up(\(xy(location(event))))")
        if !visibleRect.contains(raw) { web.send("muciPlay.leave()") }
        markInside(visibleRect.contains(raw))
    }
    override func mouseEntered(with event: NSEvent) {
        markInside(true)
        mouseMoved(with: event)
    }
    override func mouseExited(with event: NSEvent) {
        markInside(false)
        menuHover = nil
        if !capture.active { web.send("muciPlay.leave()") }
        if fileMenu != nil { needsDisplay = true }
    }
    override func mouseMoved(with event: NSEvent) {
        guard acceptsInput, !capture.active else { return }
        markInside(true)
        let p = location(event)
        if volumeDemo?.frame.contains(p) == true { return }
        // The readout is on top of the canvas. Crossing its buttons must not
        // take control of a slow walk or start a new movement.
        if let guides {
            let depth=bounds.height-p.y
            let width=min(524,bounds.width-12)
            if depth<=36 && abs(p.x-bounds.midX)<=width/2 {return}
            if guides.details && !session.volumeExpanded && p.y<=56 {
                let w=min(580,bounds.width-74), x=max(64,bounds.midX-w/2)
                if p.x>=x && p.x<=x+w { return }
            }
        }
        if !session.player.showControls { manual() }
        web.send("muciPlay.move(\(xy(p)))")
        if let fileMenu, menuHover != command(at: p) {
            menuHover = command(at: p)
            setNeedsDisplay(fileMenu)
        }
    }

    override func mouseDown(with event: NSEvent) {
        if failure != nil {
            if web.canRetry {
                web.retryRenderer()
                failure = "正在重新加载动画"
                needsDisplay = true
            }
            return
        }
        volumeDemo?.collapse()
        guard beginCapture(0) else { return }
        let t = now, p = location(event)
        needsDisplay = true
        if event.modifierFlags.contains(.control) {
            startRight(at: p)
            return
        }
        if fileMenu != nil {
            let choice = command(at: p)
            fileMenu = nil
            switch choice {
            case 0: openFile(at: t)
            case 1:
                fileCopy = true
                selected = 1
                displayedFile = textFile
                panelVisible = true
                showContents = false
                openingAt = nil
            case 2:
                panelVisible = true
                showContents = false
                openingAt = nil
                displayedFile = textFile
            default: break
            }
            if choice != nil { return }
        }
        if ballRadius > 0 && p.distanceTo(ballCenter) <= ballRadius + 6 {
            grab = .yarn
            web.send("muciPlay.down(\(xy(p)),'yarn')")
            return
        } else if panelVisible && panel.contains(p) {
            if closeBox.contains(p) {
                panelVisible = false
                openingAt = nil
            } else {
                grab = .panel(CGPoint(x: p.x - panel.minX, y: p.y - panel.minY))
            }
        } else {
            selected = fileAt(p)
            if selected != nil && event.clickCount >= 2 {
                openFile(at: t)
                return
            }
        }
        web.send("muciPlay.down(\(xy(p)),'left')")
    }
    private func startRight(at p: CGPoint) {
        needsDisplay = true
        web.send("muciPlay.down(\(xy(p)),'right')")
        fileMenu = nil
        if let index = fileAt(p), !(panelVisible && panel.contains(p)) {
            selected = index
            fileMenu = CGRect(x: p.x + 12, y: max(8, p.y - 94), width: 139, height: 94)
            menuHover = nil
        }
    }
    private func command(at p: CGPoint) -> Int? {
        guard let fileMenu, fileMenu.insetBy(dx: 3, dy: 5).contains(p) else { return nil }
        return min(2, Int((fileMenu.maxY - 5 - p.y) / 28))
    }
    override func rightMouseDown(with event: NSEvent) {
        guard beginCapture(1) else { return }
        startRight(at: location(event))
    }
    override func otherMouseDown(with event: NSEvent) {
        guard event.buttonNumber == 2, beginCapture(2) else { return }
        web.send("muciPlay.down(\(xy(location(event))),'both')")
    }
    override func mouseDragged(with event: NSEvent) {
        guard acceptsInput, capture.owner == 0 else { return }
        let p = location(event)
        switch grab {
        case .yarn: break
        case .panel(let offset):
            setNeedsDisplay(panel.insetBy(dx: -24, dy: -24))
            panelOrigin = clampPanel(CGPoint(x: p.x - offset.x, y: p.y - offset.y))
            setNeedsDisplay(panel.insetBy(dx: -24, dy: -24))
        case nil: break
        }
        web.send("muciPlay.move(\(xy(p)),true)")
    }
    private func dragAuxiliary(_ button: Int, event: NSEvent) {
        guard acceptsInput, capture.owner == button else { return }
        web.send("muciPlay.move(\(xy(location(event))),true)")
    }
    override func rightMouseDragged(with event: NSEvent) { dragAuxiliary(1, event: event) }
    override func otherMouseDragged(with event: NSEvent) {
        if event.buttonNumber == 2 { dragAuxiliary(2, event: event) }
    }
    override func mouseUp(with event: NSEvent) { endCapture(0, event: event) }
    override func rightMouseUp(with event: NSEvent) { endCapture(1, event: event) }
    override func otherMouseUp(with event: NSEvent) {
        if event.buttonNumber == 2 { endCapture(2, event: event) }
    }
    override func scrollWheel(with event: NSEvent) {
        guard acceptsInput else { return }
        manual()
        web.send("muciPlay.scroll(\(xy(location(event))),\(event.scrollingDeltaX),\(-event.scrollingDeltaY))")
    }

    // MARK: - Drawing the local, virtual desktop
    private var dark: Bool { effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua }
    private var paper: NSColor { NSColor(white: dark ? 0.23 : 1, alpha: 0.97) }
    private var border: NSColor { NSColor.labelColor.withAlphaComponent(0.095) }

    override func draw(_ dirtyRect: NSRect) {
        guard initialized else { return }
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        NSGraphicsContext.current?.shouldAntialias = true
        StudioPalette.desk.setFill()
        bounds.fill()
        StudioPalette.ground(in:bounds,dark:dark,dirty:dirtyRect)
        if dirtyRect.intersects(file(0)) { drawFile(index: 0) }
        if fileCopy && dirtyRect.intersects(file(1)) { drawFile(index: 1) }
        if panelVisible && dirtyRect.intersects(panel.insetBy(dx:-22,dy:-22)) { drawPanel() }
        if let fileMenu { drawFileMenu(fileMenu) }
        if let failure {
            LabInk.text(failure, x: mid.x, y: mid.y, ink: .secondaryLabelColor, align: .center)
            if web.canRetry {
                LabInk.text("点按画布重试", x: mid.x, y: mid.y - 24, ink: .labelColor, align: .center)
            }
        }
    }

    private func raised(_ rect: CGRect, radius: CGFloat) {
        LabInk.isolation {
            let shadow = NSShadow()
            shadow.shadowColor = NSColor.black.withAlphaComponent(dark ? 0.30 : 0.10)
            shadow.shadowBlurRadius = 13
            shadow.shadowOffset = NSSize(width: 0, height: -4)
            shadow.set()
            LabInk.plate(rect, radius: radius, fill: paper, stroke: border)
        }
    }

    private func drawFile(index: Int) {
        let rect = file(index)
        if selected == index {
            LabInk.plate(rect, radius: 9, fill: NSColor.controlAccentColor.withAlphaComponent(0.15))
        }
        let x = rect.midX - 20, y = rect.minY + 26
        LabInk.isolation {
            let shadow = NSShadow()
            shadow.shadowColor = NSColor.black.withAlphaComponent(0.18)
            shadow.shadowBlurRadius = 5
            shadow.shadowOffset = CGSize(width: 0, height: -2)
            shadow.set()
            let outline = NSBezierPath()
            outline.move(to: CGPoint(x: x, y: y))
            outline.line(to: CGPoint(x: x + 40, y: y))
            outline.line(to: CGPoint(x: x + 40, y: y + 40))
            outline.line(to: CGPoint(x: x + 29, y: y + 51))
            outline.line(to: CGPoint(x: x, y: y + 51))
            outline.close()
            outline.lineJoinStyle = .round
            outline.lineWidth = 3
            NSColor.white.set()
            outline.fill()
            outline.stroke()
        }
        let fold = NSBezierPath()
        fold.move(to: CGPoint(x: x + 29, y: y + 52))
        fold.line(to: CGPoint(x: x + 29, y: y + 40))
        fold.line(to: CGPoint(x: x + 41, y: y + 40))
        NSColor(white: 0.84, alpha: 1).setFill()
        fold.fill()
        if let stamp=NSImage(systemSymbolName:"pawprint.fill",accessibilityDescription:nil)?
            .withSymbolConfiguration(NSImage.SymbolConfiguration(paletteColors:[StudioPalette.amber])) {
            stamp.draw(in:CGRect(x:x+11,y:y+21,width:18,height:18))
        }
        for line in 0..<2 {
            LabInk.plate(CGRect(x:x+7,y:y+CGFloat(13-line*5),width:line == 1 ? 17:26,height:2),
                         radius:1,fill:NSColor(white:0.74,alpha:1))
        }
        LabInk.text(index == 0 ? "meow.txt" : "meow 副本.txt", x: rect.midX, y: rect.minY + 11,
                    size:12,weight:.medium,ink:.secondaryLabelColor,align:.center)
    }

    private func drawFileMenu(_ rect: CGRect) {
        raised(rect, radius: 9)
        let items = ["打开", "复制副本", "显示简介"]
        for (i, title) in items.enumerated() {
            let y = rect.maxY - 19 - CGFloat(i * 28)
            if menuHover == i {
                LabInk.plate(CGRect(x: rect.minX + 5, y: y - 13, width: rect.width - 10, height: 26),
                             radius: 6, fill: .controlAccentColor)
            }
            LabInk.text(title, x: rect.minX + 14, y: y, size: 13, ink: menuHover == i ? .white : .labelColor)
        }
    }

    private func drawPanel() {
        let rect = panel
        raised(rect, radius: 12)
        let title = showContents ? displayedFile : displayedFile + " · 简介"
        LabInk.text(title, x: rect.midX, y: rect.maxY - 16, size: 12, weight: .semibold, align: .center)
        LabInk.plate(closeBox.insetBy(dx: 3, dy: 3), radius: 6, fill: NSColor(srgbRed: 1, green: 0.38, blue: 0.35, alpha: 1))
        border.setFill()
        CGRect(x: rect.minX, y: rect.maxY - 32, width: rect.width, height: 1).fill()
        let x = rect.minX + 16
        if let start = openingAt {
            LabInk.text("正在打开…", x: rect.midX, y: rect.midY - 1, align: .center)
            let bar = CGRect(x: x, y: rect.midY - 24, width: rect.width - 32, height: 4)
            LabInk.plate(bar, radius: 2, fill: border)
            var fill = bar
            fill.size.width *= max(0, min(1, (now - start) / 1.28))
            LabInk.plate(fill, radius: 2, fill: LabInk.orange)
        } else if showContents {
            LabInk.text(contents, x: x, y: rect.maxY - 58, size: 14)
            LabInk.text("—  Cat", x: rect.maxX - 16, y: rect.minY + 28, ink: .secondaryLabelColor, align: .right)
        } else {
            let rows = [("种类", "纯文本文稿"), ("大小", "\(contents.utf8.count) 字节"), ("位置", "虚拟桌面")]
            for (i, row) in rows.enumerated() {
                let y = rect.maxY - 56 - CGFloat(i * 27)
                LabInk.text(row.0, x: x + 3, y: y, size: 12, ink: .secondaryLabelColor)
                LabInk.text(row.1, x: x + 56, y: y, size: 12)
            }
        }
    }
}
