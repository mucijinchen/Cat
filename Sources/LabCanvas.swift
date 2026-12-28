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
    private let mechanism: Bool
    private let web = CursorWeb(frame: .zero, extra: "play")
    private var configuration = ""
    private(set) var configuredPet: String?
    private var capture = LabPointerCapture()
    private var pendingDemo: LabDemo?
    private var demoPet: String?
    var hasActiveDemo: Bool { session.active != nil }
    private var failure: String?
    private var ballCenter = CGPoint.zero
    private var ballRadius: CGFloat = 0
    private var guides: LabGuides?
    private var immersive = false
    private var tracking: NSTrackingArea?
    private var inside = false
    private var lastSize = CGSize.zero
    private var initialized = false
    private var grid = NSBezierPath()
    private struct FootReading: Equatable {
        let name: String
        let grounded: Bool
        let liftTenths: Int
    }
    private var footReadings: [FootReading] = []
    private var readoutBelow = false
    private static let slowDuration = 5.5
    private var previewStart = 0.0, previewStep = 0
    private var openingAt: Double? {
        didSet {
            if openingAt != nil || oldValue != nil {
                web.send("muciPlay.loading(\(openingAt != nil))")
            }
        }
    }
    private var volume: CGFloat = 0.54
    private var previousVolume: CGFloat = 0.54

    private enum Grab {
        case yarn, volume, panel(CGPoint)
    }
    private var grab: Grab?
    private var panelOrigin = CGPoint.zero
    private var panelVisible = true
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
    private var playPoint: CGPoint { CGPoint(x: bounds.width * 0.425, y: bounds.height * 0.50) }
    private var panel: CGRect { CGRect(origin: panelOrigin, size: CGSize(width: 214, height: 136)) }
    private var closeBox: CGRect { CGRect(x: panel.minX + 8, y: panel.maxY - 25, width: 18, height: 18) }
    private var volumePlate: CGRect { CGRect(x: 20, y: 20, width: 256, height: 42) }
    private var slider: CGRect { CGRect(x: 106, y: 29, width: 116, height: 24) }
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

    init(model: AppModel, session: LabSession, mechanism: Bool, clock: @escaping () -> Double = { ProcessInfo.processInfo.systemUptime }) {
        self.clock = clock
        self.model = model
        self.session = session
        self.mechanism = mechanism
        super.init(frame: .zero)
        web.autoresizingMask = [.width, .height]
        addSubview(web)
        web.onReady = { [weak self] in
            guard let self else { return }
            failure = nil
            web.isHidden = false
            displayVisibilityChanged(isDisplaying)
            window?.invalidateCursorRects(for: self)
            if inside { applyCursor() }
            sync(force: true)
            updateAudio()
            if initialized {
                place(currentPoint ?? (mechanism ? mechanismPoint : playPoint), resetToy: true)
                restoreOpening()
            }
            if initialized, isDisplaying, let demo = pendingDemo {
                pendingDemo = nil
                run(demo)
            }
            needsDisplay = true
        }
        web.onMessage = { [weak self] in self?.receive($0) }
        web.onFailure = { [weak self] reason in
            guard let self else { return }
            failure = reason
            web.isHidden = true
            capture.cancel()
            grab = nil
            ballRadius = 0
            footReadings.removeAll()
            window?.invalidateCursorRects(for: self)
            session.active = nil
            updateAudio()
            if inside { NSCursor.arrow.set() }
            needsDisplay = true
        }
        setDisplayRate(0)
        setAccessibilityLabel(mechanism ? "移动指针以查看动作与关节" : "虚拟桌面，可双击文件或拖动毛线球")
    }
    required init?(coder: NSCoder) { nil }

    func configure(guides: LabGuides?, immersive: Bool) {
        self.guides = guides
        if guides?.joints != true { footReadings.removeAll() }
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
        let layers = mechanism ? "{joints:\(g.joints),targets:\(g.targets),path:\(g.path)}" : "null"
        let options = "muciPlay.configure('\(c.choice)',\(c.cursorScale),\(layers),\(c.cursorOptions))"
        guard force || options != configuration else { return }
        configuration = options
        if configuredPet != c.pet.id {
            if demoPet != c.pet.id { pendingDemo = nil }
            configuredPet = c.pet.id
            // The new controller has no live grab and will publish its own
            // ball location. Do not use hit areas from the old controller.
            cancelCapture()
            ballRadius = 0
            footReadings.removeAll()
        }
        web.send(options)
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
        let below: Bool?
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
        guard isDisplaying, message.hasPrefix("play "),
              let report = try? JSONDecoder().decode(Report.self, from: Data(message.dropFirst(5).utf8)) else { return }
        if let key = report.action, let (action, reason) = Self.states[key] {

            let status = LabStatus(action: action, speed: report.speed ?? 0, reason: reason)
            if session.status != status { session.status = status }
        }
        if let ball = report.ball, ball.count == 3, ball.allSatisfy(\.isFinite), ball[2] > 0 {
            ballCenter = CGPoint(x: ball[0], y: bounds.height - ball[1])
            ballRadius = ball[2]
        }
        if let lift = report.lift, lift.count == 4, guides?.joints == true {
            setNeedsDisplay(footBar.insetBy(dx: -1, dy: -1))
            readoutBelow = report.below ?? false
            footReadings = zip(["左前", "右前", "左后", "右后"], lift).map {
                FootReading(name: $0.0, grounded: $0.1 < 0, liftTenths: max(0, $0.1))
            }
            setNeedsDisplay(footBar.insetBy(dx: -1, dy: -1))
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
        web.send("muciPlay.visible(\(visible))")
        if visible { restoreOpening() }
        else { ballRadius = 0 }
    }

    private func restoreOpening() {
        if isDisplaying, let start = openingAt, now - start < 1.28 {
            web.send("muciPlay.loading(true)")
        }
    }

    override func displayTick() { updateScene() }

    override func lostFocus() {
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
            run(demo)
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
        let active = hasInteractionFocus && web.isReady && (inside || capture.active || session.active != nil)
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
    private func markInside(_ value: Bool) {
        let previous = inside
        inside = value && hasInteractionFocus
        if inside != previous || !value || model.lab !== self { updateAudio() }
        if immersive && inside != previous { applyCursor() }
    }

    override func layout() {
        super.layout()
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
        if mechanism {
            grid = NSBezierPath()
            for x in stride(from: 12.0, to: bounds.width, by: 24) {
                for y in stride(from: 12.0, to: bounds.height, by: 24) {
                    grid.appendOval(in: CGRect(x: x, y: y, width: 2, height: 2))
                }
            }
        }
        lastSize = bounds.size
    }

    private func clampPanel(_ point: CGPoint) -> CGPoint {
        CGPoint(x: min(max(10, point.x), bounds.width - panel.width - 10),
                y: min(max(10, point.y), bounds.height - panel.height - 10))
    }

    func reset() {
        initialized = true
        cancelCapture()
        sync()
        pendingDemo = nil
        place(mechanism ? mechanismPoint : playPoint, resetToy: true)
        footReadings.removeAll()
        readoutBelow = false
        panelVisible = true
        panelOrigin = clampPanel(CGPoint(x: bounds.width - 250, y: bounds.height - 176))
        fileMenu = nil
        fileCopy = false
        selected = nil
        displayedFile = "meow.txt"
        showContents = false
        openingAt = nil
        volume = 0.54; previousVolume = volume
        ballRadius = 0
        grab = nil
        if session.active != nil { session.active = nil; updateAudio() }
        setDisplayRate(0)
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
        if openingAt == nil && session.active == nil && !capture.active { setDisplayRate(0) }
    }

    func volumeChanged(_ level: Int, manual: Bool = false) {
        web.send("muciPlay.meow(\(level),\(manual))")
    }
    func volumeChanged(_ loud: Bool) { volumeChanged(loud ? 1 : 0) }

    private func simulateVolume() {
        volumeChanged(volume == 0 ? -1 : (volume > previousVolume ? 1 : 0))
        previousVolume = volume
    }

    private func changeVolume(_ point: CGPoint) {
        let value = (min(1, max(0, (point.x - slider.minX) / slider.width)) * 100).rounded() / 100
        guard value != volume else { return }
        volume = value
        setNeedsDisplay(volumePlate)
        simulateVolume()
    }

    private func openFile(at t: Double) {
        displayedFile = textFile
        let document = file(selected ?? 0)
        place(CGPoint(x: document.midX, y: document.midY))
        setDisplayRate(60)
        openingAt = t
        showContents = false
        panelVisible = true
    }

    func toggleSlowWalk() {
        guard mechanism else { return }
        if session.active == .move {
            session.active = nil
            updateAudio()
            setDisplayRate(0)
        } else {
            run(.move)
        }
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

    func run(_ item: LabDemo) {
        guard item.available(in: model.config) else { return }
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
            place(mechanism ? slowPoint(0) : CGPoint(x: bounds.width * 0.24, y: bounds.midY))
        } else if item != .loading {
            place(playPoint)
        }
        previewStart = t
        previewStep = 0
        session.active = item
        updateAudio()
        setDisplayRate(60)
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
            if mechanism {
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
        setDisplayRate(60)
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
        if fileMenu != nil || mechanism { needsDisplay = true }
    }
    override func mouseMoved(with event: NSEvent) {
        guard acceptsInput, !capture.active else { return }
        markInside(true)
        let p = location(event)
        manual()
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
        if !mechanism && ballRadius > 0 && p.distanceTo(ballCenter) <= ballRadius + 6 {
            grab = .yarn
            web.send("muciPlay.down(\(xy(p)),'yarn')")
            return
        } else if !mechanism && panelVisible && panel.contains(p) {
            if closeBox.contains(p) {
                panelVisible = false
                openingAt = nil
            } else {
                grab = .panel(CGPoint(x: p.x - panel.minX, y: p.y - panel.minY))
            }
        } else if !mechanism && slider.insetBy(dx: -8, dy: -4).contains(p) {
            grab = .volume
            changeVolume(p)
            return
        } else if !mechanism {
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
        if !mechanism, let index = fileAt(p), !(panelVisible && panel.contains(p)) {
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
        case .volume: changeVolume(p)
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

    private var footBar: CGRect {
        let width = min(790, bounds.width - 32)
        return CGRect(x: (bounds.width - width) / 2, y: readoutBelow ? 42 : bounds.height - 56,
                      width: width, height: 40)
    }

    private func drawFeet() {
        let bar = footBar
        guard bar.width >= 620, needsToDraw(bar) else { return }
        let bone = NSColor(srgbRed: 0.024, green: 0.459, blue: 0.937, alpha: 1)
        let contact = NSColor.systemGreen, raised = NSColor.systemOrange
        let y = bar.midY
        LabInk.plate(bar, radius: 10, fill: paper, stroke: border)
        func dot(at x: CGFloat, _ color: NSColor) {
            color.setFill()
            NSBezierPath(ovalIn: CGRect(x: x - 4, y: y - 4, width: 8, height: 8)).fill()
        }
        for (index, entry) in [("骨骼", bone), ("承重", contact), ("抬爪", raised)].enumerated() {
            let x = bar.minX + 18 + CGFloat(index * 58)
            dot(at: x, entry.1)
            LabInk.text(entry.0, x: x + 10, y: y, size: 12, weight: .medium)
        }
        let divider = bar.minX + 186
        border.setFill()
        CGRect(x: divider, y: y - 9, width: 1, height: 18).fill()
        let slot = (bar.maxX - divider - 8) / 4
        for (i, foot) in footReadings.enumerated() {
            let x = divider + 14 + CGFloat(i) * slot
            LabInk.text(foot.name, x: x, y: y, size: 12, weight: .semibold)
            dot(at: x + 36, foot.grounded ? contact : raised)
            let showHeight = slot >= 118 && foot.liftTenths > 0
            let lift = showHeight ? String(format: "抬 %.1f pt", Double(foot.liftTenths) / 10) : "离地"
            LabInk.text(foot.grounded ? "接地" : lift, x: x + 46, y: y,
                        size: 12, ink: .secondaryLabelColor, mono: true)
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        guard initialized else { return }
        let bg = NSColor(white: dark ? 0.145 : 0.928, alpha: 1)
        bg.setFill()
        bounds.fill()
        if mechanism {
            drawGuides()
        } else {
            if dirtyRect.intersects(file(0)) { drawFile(index: 0) }
            if fileCopy && dirtyRect.intersects(file(1)) { drawFile(index: 1) }
            if dirtyRect.intersects(volumePlate) { drawVolume() }
            if panelVisible && dirtyRect.intersects(panel.insetBy(dx:-22,dy:-22)) { drawPanel() }
            if let fileMenu { drawFileMenu(fileMenu) }
        }
        if let failure {
            LabInk.text(failure, x: mid.x, y: mid.y, ink: .secondaryLabelColor, align: .center)
            if web.canRetry {
                LabInk.text("点按画布重试", x: mid.x, y: mid.y - 24, ink: .labelColor, align: .center)
            }
        }
    }

    private func drawGuides() {
        guard let guides else { return }
        NSColor.labelColor.withAlphaComponent(0.10).setFill()
        grid.fill()
        if guides.path || guides.targets {
            let labels = [guides.path ? "青线为跟随路径" : nil,
                          guides.targets ? "橙圈为指针位置，点按后红十字为目标，绿叉为落爪点" : nil]
                .compactMap { $0 }.joined(separator: "       ")
            LabInk.text(labels, x: 18, y: 20, size: 11, ink: .secondaryLabelColor)
        }
        if guides.joints { drawFeet() }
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
        for line in 0..<4 {
            LabInk.plate(CGRect(x: x + 6, y: y + CGFloat(29 - line * 6), width: line == 3 ? 17 : 28, height: 2),
                         radius: 1, fill: NSColor(white: 0.65, alpha: 1))
        }
        LabInk.text(index == 0 ? "meow.txt" : "meow 副本.txt", x: rect.midX, y: rect.minY + 11,
                    size: 12, weight: .medium, align: .center)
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
            let rows = [("种类", "纯文本文稿"), ("大小", "\(contents.utf8.count) 字节"), ("位置", "试玩场 / 虚拟桌面")]
            for (i, row) in rows.enumerated() {
                let y = rect.maxY - 56 - CGFloat(i * 27)
                LabInk.text(row.0, x: x + 3, y: y, size: 12, ink: .secondaryLabelColor)
                LabInk.text(row.1, x: x + 56, y: y, size: 12)
            }
        }
    }

    private func drawVolume() {
        LabInk.plate(volumePlate, radius: 12, fill: paper, stroke: border)
        LabInk.text("模拟音量", x: volumePlate.minX + 16, y: volumePlate.midY, weight: .medium)
        let bar = CGRect(x: slider.minX, y: slider.midY - 2, width: slider.width, height: 4)
        LabInk.plate(bar, radius: 2, fill: NSColor.labelColor.withAlphaComponent(0.14))
        var level = bar
        level.size.width *= volume
        LabInk.plate(level, radius: 2, fill: LabInk.orange)
        LabInk.plate(CGRect(x: level.maxX - 7, y: level.midY - 7, width: 14, height: 14),
                     radius: 7, fill: .white, stroke: NSColor.black.withAlphaComponent(0.2))
        LabInk.text("\(Int((volume * 100).rounded()))%", x: volumePlate.maxX - 13, y: slider.midY, size: 11,
                    ink: .secondaryLabelColor, align: .right, mono: true)
    }
}
