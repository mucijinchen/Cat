import AppKit
import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// Native chrome shared with the playground and mechanism pages.
enum LabInk {
    static let orange = NSColor(srgbRed: 0.94, green: 0.48, blue: 0.18, alpha: 1)
    static func plate(_ rect: CGRect, radius: CGFloat, fill: NSColor, stroke: NSColor? = nil) {
        let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
        fill.setFill()
        path.fill()
        if let stroke {
            path.lineWidth = 1
            stroke.setStroke()
            path.stroke()
        }
    }

    static func text(_ value: String, x: CGFloat, y: CGFloat, size: CGFloat = 12,
                     weight: NSFont.Weight = .regular, ink: NSColor = .labelColor,
                     align: NSTextAlignment = .left, mono: Bool = false) {
        let font = mono ? NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight)
                        : NSFont.systemFont(ofSize: size, weight: weight)
        let a: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: ink]
        let dim = (value as NSString).size(withAttributes: a)
        let shift = align == .center ? dim.width / 2 : (align == .right ? dim.width : 0)
        (value as NSString).draw(at: CGPoint(x: x - shift, y: y - dim.height / 2), withAttributes: a)
    }

    static func isolation(_ block: () -> Void) {
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        block()
    }

    static func tile(_ index: Int, in bounds: CGRect, gap: CGFloat) -> CGRect {
        let w = (bounds.width - 3 * gap) / 4
        let h = (bounds.height - 3 * gap) / 4
        return CGRect(x: bounds.minX + CGFloat(index % 4) * (w + gap),
                      y: bounds.maxY - h - CGFloat(index / 4) * (h + gap), width: w, height: h)
    }
}

@MainActor
enum LabOverview {
    private static func error(_ description: String) -> NSError {
        NSError(domain: "MuciCat.Overview", code: 1, userInfo: [NSLocalizedDescriptionKey: description])
    }

    // CLI only. An offscreen web view needs the main run loop to finish its
    // navigation and return the encoded PNG. The interactive save path is async.
    nonisolated static func write(to url: URL) throws {
        // The synchronous Swift 5 command-line entry point predates MainActor.
        guard Thread.isMainThread else { throw CocoaError(.fileWriteUnknown) }
        try MainActor.assumeIsolated { try writeOnMain(to: url) }
    }

    private static func writeOnMain(to url: URL) throws {
        var result: Result<Void, Error>?
        export(to: url) { result = $0 }
        let deadline = Date(timeIntervalSinceNow: 20)
        while result == nil && deadline.timeIntervalSinceNow > 0 {
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
        }
        guard let result else { throw error("等待图鉴导出超时") }
        try result.get()
    }

    private static func export(to url: URL, completion: @escaping (Result<Void, Error>) -> Void) {
        let labels = CatAction.allCases.map { [$0.title, $0.english] }
        guard let json = try? JSONEncoder().encode(labels) else {
            completion(.failure(error("无法读取图鉴标题")))
            return
        }
        let web = CursorWeb(frame: CGRect(x: 0, y: 0, width: 1440, height: 1008), extra: "sheet")
        var completed = false
        func finish(_ result: Result<Void, Error>) {
            guard !completed else { return }
            completed = true
            web.onReady = nil
            web.onFailure = nil
            web.stopLoading()
            completion(result)
        }
        // Keep the renderer alive without opening a window. Clearing these
        // callbacks also releases it on failed navigation or a script timeout.
        web.onFailure = { message in finish(.failure(error(message))) }
        web.onReady = {
            let command = "muciOverview(\(String(decoding: json, as: UTF8.self)))"
            web.evaluateJavaScript(command) { value, failure in
                guard !completed else { return }
                if let failure { finish(.failure(failure)); return }
                let prefix = "data:image/png;base64,"
                guard let encoded = value as? String, encoded.hasPrefix(prefix),
                      let data = Data(base64Encoded: String(encoded.dropFirst(prefix.count))),
                      data.starts(with: [137,80,78,71,13,10,26,10]) else {
                    finish(.failure(error("无法生成图鉴 PNG")))
                    return
                }
                finish(Result { try data.write(to: url, options: .atomic) })
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak web] in
            web?.onFailure?("等待图鉴导出超时")
        }
    }

    static func save() {
        let panel = NSSavePanel()
        panel.title = "导出双毛色动作图鉴"
        panel.nameFieldStringValue = "MuciCat-动作图鉴.png"
        panel.allowedContentTypes = [.png]
        panel.begin { response in
            guard response == .OK, let url = panel.url else { return }
            export(to: url) { result in
                if case .failure(let error) = result { NSAlert(error: error).runModal() }
            }
        }
    }
}

struct SheetPlayback: Equatable {
    static let rates: [Double] = [0.25, 0.5, 1]
    static let headings = ["右", "右上", "上", "左上", "左", "左下", "下", "右下"]

    let playing: Bool
    let rate: Double
    let origin: Double
    let offset: Double
    let duration: Double

    // An unbounded time keeps short loops continuous when the grid's slider
    // wraps; only the readout and the individual poses are reduced modulo time.
    func elapsed(at now: Double) -> Double {
        playing ? offset + max(0, now - origin) * rate : offset
    }
    func position(_ elapsed: Double) -> Double {
        let local = elapsed.truncatingRemainder(dividingBy: duration)
        // A whole number of laps can leave a remainder just below duration.
        // A scrub to the right endpoint instead goes through scrubbed(_:action:).
        if elapsed >= duration && duration-local <= 4*elapsed.ulp { return 0 }
        return local < 0 ? local + duration : local
    }

    /// A frame spans [i/N, (i+1)/N). The slider's closed right edge is the
    /// last frame. Use the same index for the readout, pause and both arrows.
    static func frameIndex(_ local: Double, action: CatAction) -> Int {
        let scaled = max(0, min(action.duration,local)) / action.duration * Double(action.frames)
        return min(action.frames-1, Int((scaled+1e-8).rounded(.down)))
    }

    func scrubbed(_ value: Double, action: CatAction?) -> Double {
        guard let action else {
            return min(duration-1/60,(max(0,value)*60+1e-8).rounded(.down)/60)
        }
        return Double(Self.frameIndex(value,action:action)) * duration / Double(action.frames)
    }

    /// Quantize only when pausing or stepping. Continuous playback and rate
    /// changes retain their precise elapsed time, including sub-frame phase.
    func stepped(_ elapsed: Double, by delta: Int, action: CatAction?) -> Double {
        if let action {
            let count = action.frames
            let index = Self.frameIndex(position(elapsed),action:action)
            let next = (index + delta % count + count) % count
            return Double(next) * duration / Double(count)
        }
        // The overview has no common frame count. Keep its unbounded clock
        // so the other fifteen loops don't restart on a slider wrap.
        let frame = (elapsed*60+1e-8).rounded(.down) + Double(delta)
        let next = frame / 60
        return next < 0 ? position(next) : next
    }

}

private final class SheetProgress: ObservableObject {
    @Published var position = 0.0
}

private struct LabFrames: NSViewRepresentable {
    let playback: SheetPlayback
    let progress: SheetProgress
    let black: String
    let action: CatAction?
    let direction: Int
    let joints: Bool
    let pick: (CatAction) -> Void

    func makeNSView(context: Context) -> FrameView { FrameView(frame: .zero) }

    func updateNSView(_ view: FrameView, context: Context) {
        view.pick = pick
        view.progress = progress
        view.configure(playback: playback, black: black, direction: direction, action: action, joints: joints)
    }

    static func dismantleNSView(_ view: FrameView, coordinator: ()) {
        view.shutdown()
    }

    final class FrameView: LabDisplayView {
        private let web = CursorWeb(frame: .zero, extra: "sheet")
        private var playback: SheetPlayback?
        private var black = "orange"
        private var direction = 5
        private var joints = false
        private var action: CatAction?
        private var renderedSize = CGSize.zero
        private var failure: String?
        weak var progress: SheetProgress?
        var pick: ((CatAction) -> Void)?

        override init(frame: NSRect) {
            super.init(frame: frame)
            web.frame = bounds
            web.autoresizingMask = [.width, .height]
            addSubview(web)
            web.onReady = { [weak self] in
                guard let self else { return }
                self.failure = nil
                self.needsDisplay = true
                self.synchronize()
            }
            web.onFailure = { [weak self] message in
                self?.failure = message
                self?.needsDisplay = true
            }
        }
        required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

        func configure(playback: SheetPlayback, black: String, direction: Int, action: CatAction?, joints: Bool) {
            guard self.playback != playback || self.black != black || self.direction != direction ||
                  self.action != action || self.joints != joints else { return }
            if self.action != action {
                window?.invalidateCursorRects(for: self)
                needsDisplay = true
            }
            self.playback = playback
            self.black = black
            self.direction = direction
            self.action = action
            self.joints = joints
            setDisplayRate(playback.playing ? 24 : 0)
            synchronize()
        }

        // Only send changes across the process boundary. The native timeline
        // and the web animation each advance from the same elapsed time.
        private func synchronize() {
            guard let playback, web.isReady, !isHiddenOrHasHiddenAncestor,
                  bounds.width > 80, bounds.height > 150 else { return }
            renderedSize = bounds.size
            let seconds = playback.elapsed(at: ProcessInfo.processInfo.systemUptime)
            web.send("""
                muciSheet({width:\(bounds.width),height:\(bounds.height),elapsed:\(seconds),
                           playing:\(playback.playing),rate:\(playback.rate),action:\(action?.id ?? -1),
                           direction:\(direction),black:'\(black)',joints:\(joints)})
                """)
        }

        override func layout() {
            super.layout()
            if bounds.size != renderedSize {
                web.frame = bounds
                window?.invalidateCursorRects(for: self)
                synchronize()
                needsDisplay = true
            }
        }
        override func viewDidHide() {
            super.viewDidHide()
            web.send("muciSheet(null)")
        }
        override func viewDidUnhide() {
            super.viewDidUnhide()
            synchronize()
        }
        func shutdown() {
            invalidate()
            pick = nil
            progress = nil
            playback = nil
            web.onReady = nil
            web.onFailure = nil
            web.send("muciSheet(null)")
            web.stopLoading()
            web.removeFromSuperview()
        }
        private func tile(_ action: CatAction) -> CGRect {
            LabInk.tile(action.id, in: bounds.insetBy(dx: 1, dy: 1), gap: 8)
        }
        override func displayTick() {
            guard let playback, playback.playing else { return }
            let elapsed = playback.elapsed(at: ProcessInfo.processInfo.systemUptime)
            progress?.position = playback.position(elapsed)
        }
        override func resetCursorRects() {
            super.resetCursorRects()
            if action == nil {
                for item in CatAction.allCases { addCursorRect(tile(item), cursor: .pointingHand) }
            }
        }
        override func mouseDown(with event: NSEvent) {
            let point = convert(event.locationInWindow, from: nil)
            if action == nil, let a = CatAction.allCases.first(where: { tile($0).contains(point) }) {
                pick?(a)
            }
        }
        override func draw(_ dirtyRect: NSRect) {
            if let failure {
                LabInk.text(failure, x: bounds.midX, y: bounds.midY, ink: .secondaryLabelColor, align: .center)
                return
            }
            let bg = NSColor.controlBackgroundColor.withAlphaComponent(0.76)
            let outline = NSColor.separatorColor.withAlphaComponent(0.32)
            if let action {
                LabInk.plate(bounds.insetBy(dx: 1, dy: 1), radius: 16, fill: bg, stroke: outline)
                LabInk.text(action.english, x: bounds.midX, y: 28, size: 14, weight: .medium,
                            ink: .secondaryLabelColor, align: .center)
                return
            }
            for item in CatAction.allCases {
                let rect = tile(item)
                guard needsToDraw(rect) else { continue }
                LabInk.plate(rect, radius: 12, fill: bg, stroke: outline)
                LabInk.text(String(format: "%02d", item.id + 1), x: rect.minX + 11, y: rect.maxY - 14,
                            size: 10, weight: .medium, ink: .secondaryLabelColor, mono: true)
                LabInk.text(item.title, x: rect.midX, y: rect.minY + 13, size: 12,
                            weight: .medium, align: .center)
            }
        }
    }
}

private struct SheetScrubber: View {
    @ObservedObject var progress: SheetProgress
    let duration: Double
    let action: CatAction?
    let playing: Bool
    let seek: (Double) -> Void
    let edit: (Bool) -> Void

    var body: some View {
        Slider(value: Binding(get: { sliderPosition }, set: seek),
               in: 0...duration, onEditingChanged: edit)
            .accessibilityLabel("时间轴")
        Text(frameCounter(progress.position))
            .font(.callout.monospacedDigit()).foregroundStyle(.secondary).frame(width: 100)
    }

    private var sliderPosition: Double {
        if !playing {
            if let action {
                if SheetPlayback.frameIndex(progress.position,action:action) == action.frames-1 { return duration }
            } else if progress.position >= duration-1/60 {
                return duration
            }
        }
        return min(duration,progress.position)
    }

    private func frameCounter(_ t: Double) -> String {
        if let action {
            let position = 1 + SheetPlayback.frameIndex(t,action:action)
            return String(format: "%02d / %02d 帧", position, action.frames)
        }
        return String(format: "%.2f / %.2f 秒", t, duration)
    }
}

struct SheetPage: View {
    @ObservedObject var model: AppModel
    @LabState private var action: CatAction?
    @LabState private var direction = 5
    @LabState private var joints = false
    @LabState private var rate = 1.0
    @LabState private var playing = true
    @LabState private var origin = ProcessInfo.processInfo.systemUptime
    @LabState private var offset = 0.0
    @LabState private var resumeAfterScrub = false
    @LabState private var progress = SheetProgress()

    private var duration: Double { action?.duration ?? CatAction.allCases.map(\.duration).max() ?? 3.6 }
    private var now: Double { ProcessInfo.processInfo.systemUptime }
    private var playback: SheetPlayback {
        SheetPlayback(playing: playing, rate: rate, origin: origin, offset: offset, duration: duration)
    }
    private func seek(_ to: Double) {
        offset = to
        origin = now
        progress.position = playback.position(to)
    }
    private func choose(_ item: CatAction?) {
        action = item
        seek(0)
    }
    private func step(_ frames: Int) {
        let next = playback.stepped(playback.elapsed(at: now),by:frames,action:action)
        playing = false
        seek(next)
    }
    private func changePlaying(_ value: Bool) {
        let current = playback.elapsed(at: now)
        let position = value ? current : playback.stepped(current,by:0,action:action)
        playing = value
        seek(position)
    }
    private func scrub(_ value: Double) {
        seek(playback.scrubbed(value,action:action))
    }

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 12) {
                if let action {
                    Button { choose(nil) } label: { Label("全部动作", systemImage: "chevron.left") }
                    Text(String(format: "%02d   ", action.id + 1) + action.title).font(.headline)
                    Button { choose(CatAction.allCases[(action.id + 15) % 16]) } label: { Image(systemName: "chevron.left") }
                        .help("上一个动作")
                    Button { choose(CatAction.allCases[(action.id + 1) % 16]) } label: { Image(systemName: "chevron.right") }
                        .help("下一个动作")
                } else {
                    Text("全部动作").font(.headline)
                    Text("点击任意动作，放大并循环播放").foregroundStyle(.secondary)
                }
                Picker("朝向", selection: $direction) {
                    ForEach(SheetPlayback.headings.indices, id: \.self) { d in
                        Text(SheetPlayback.headings[d]).tag(d)
                    }
                }.frame(width: 124)
                Spacer()
                Toggle("关节", isOn: $joints)
                Button(action: LabOverview.save) { Label("导出双毛色总览", systemImage: "square.and.arrow.up") }
            }.frame(height: 28)
            LabFrames(playback: playback, progress: progress, black: model.config.choice, action: action,
                      direction: direction, joints: joints) { choose($0) }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            HStack(spacing: 10) {
                Button { step(-1) } label: { Image(systemName: "backward.frame.fill") }.help("上一帧")
                Button { changePlaying(!playing) } label: {
                    Image(systemName: playing ? "pause.fill" : "play.fill").frame(width: 16)
                }.help(playing ? "暂停" : "播放")
                Button { step(1) } label: { Image(systemName: "forward.frame.fill") }.help("下一帧")
                SheetScrubber(progress: progress, duration: duration, action: action, playing: playing, seek: scrub) { editing in
                    if editing {
                        resumeAfterScrub = playing
                        changePlaying(false)
                    } else if resumeAfterScrub {
                        changePlaying(true)
                    }
                }
                Picker("速度", selection: Binding(get: { rate }, set: { value in
                    seek(playback.elapsed(at: now))
                    rate = value
                })) {
                    ForEach(SheetPlayback.rates, id: \.self) { rate in
                        Text(String(format: "%g×", rate)).tag(rate)
                    }
                }.labelsHidden().pickerStyle(.segmented).frame(width: 174)
            }.frame(height: 30)
        }
    }
}
