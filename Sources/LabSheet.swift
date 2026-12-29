import AppKit
import SwiftUI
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


}

@MainActor
enum LabOverview {
    private static func error(_ description: String) -> NSError {
        NSError(domain: "Cat.Overview", code: 1, userInfo: [NSLocalizedDescriptionKey: description])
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

    private static func export(to url: URL, config: CatConfig = CatConfig(), completion: @escaping (Result<Void, Error>) -> Void) {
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
            web.stopRecovery()
            completion(result)
        }
        // Keep the renderer alive without opening a window. Clearing these
        // callbacks also releases it on failed navigation or a script timeout.
        web.onFailure = { message in finish(.failure(error(message))) }
        web.onReady = {
            let command = "muciOverview(\(String(decoding: json, as: UTF8.self)),\(config.outlineBlack),\(config.stripeJSON))"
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
}

extension CatAction {
    // Hold the final pose in both the selected card and its close-up.
    var previewEndHold: Double {
        switch self {
        case .lie, .wake, .left, .right, .both, .spin, .purr, .meow: return 0.6
        case .idle, .walk, .run, .sit, .loading, .sleep, .stretch, .roll: return 0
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
    var endHold: Double = 0

    // An unbounded time keeps short loops continuous when the grid's slider
    // wraps; only the readout and the individual poses are reduced modulo time.
    func elapsed(at now: Double) -> Double {
        playing ? offset + max(0, now - origin) * rate : offset
    }
    func position(_ elapsed: Double) -> Double {
        let cycle = duration + endHold
        let local = elapsed.truncatingRemainder(dividingBy: cycle)
        // A whole number of laps can leave a remainder just below the cycle.
        if elapsed >= cycle && cycle-local <= 4*elapsed.ulp { return 0 }
        return min(duration, local < 0 ? local + cycle : local)
    }

    /// Loops divide the period into N bins. Held actions have N keyframes
    /// including both endpoints, so select the nearest of N-1 intervals.
    static func frameIndex(_ local: Double, action: CatAction, endHold: Double = 0) -> Int {
        let phase = max(0, min(action.duration,local)) / action.duration
        if endHold > 0 { return Int((phase * Double(action.frames-1)).rounded()) }
        return min(action.frames-1, Int((phase * Double(action.frames)+1e-8).rounded(.down)))
    }

    private func frameTime(_ index: Int, action: CatAction) -> Double {
        if endHold > 0 && index == action.frames - 1 { return duration }
        let intervals = endHold > 0 ? action.frames - 1 : action.frames
        return Double(index) * duration / Double(intervals)
    }

    func pausedOffset(_ elapsed: Double, action: CatAction?) -> Double {
        // Preserve the remaining hold on resume, including at reduced speeds.
        if endHold > 0 && position(elapsed) == duration { return elapsed }
        return stepped(elapsed, by:0, action:action)
    }

    func scrubbed(_ value: Double, action: CatAction?) -> Double {
        guard let action else {
            return min(duration-1/60,(max(0,value)*60+1e-8).rounded(.down)/60)
        }
        return frameTime(Self.frameIndex(value, action:action, endHold:endHold), action:action)
    }

    /// Quantize only when pausing or stepping. Continuous playback and rate
    /// changes retain their precise elapsed time, including sub-frame phase.
    func stepped(_ elapsed: Double, by delta: Int, action: CatAction?) -> Double {
        if let action {
            let count = action.frames
            let index = Self.frameIndex(position(elapsed), action:action, endHold:endHold)
            let next = (index + delta % count + count) % count
            return frameTime(next, action:action)
        }
        // The overview has no common frame count. Keep its unbounded clock
        // so the other fifteen loops don't restart on a slider wrap.
        let frame = (elapsed*60+1e-8).rounded(.down) + Double(delta)
        let next = frame / 60
        return next < 0 ? position(next) : next
    }

}

// Only transport edits cross the WebKit boundary. The hero and the active
// thumbnail sample a single pose, with a common time origin.
final class SheetPlayer: ObservableObject {
    @Published var showControls = false
    @Published var direction = 5
    init(direction:Int=5) { self.direction=direction }
    @Published var joints = false
    @Published private(set) var action: CatAction?
    @Published private(set) var playback = SheetPlayback(playing:false, rate:1, origin:0, offset:0, duration:4)
    private var now: Double { ProcessInfo.processInfo.systemUptime }
    var position: Double { playback.position(playback.elapsed(at:now)) }

    func choose(_ item: CatAction?, play: Bool = true, controls: Bool = false) {
        showControls = play && controls
        action = item
        playback = SheetPlayback(playing:play, rate:playback.rate, origin:now, offset:0,
                                 duration:item?.duration ?? 4, endHold:item?.previewEndHold ?? 0)
    }
    private func seek(_ time: Double, playing: Bool, rate: Double? = nil) {
        playback = SheetPlayback(playing:playing, rate:rate ?? playback.rate, origin:now, offset:time,
                                 duration:playback.duration, endHold:playback.endHold)
    }
    func step(_ frames: Int) {
        seek(playback.stepped(playback.elapsed(at:now),by:frames,action:action), playing:false)
    }
    func setPlaying(_ enabled: Bool) {
        let seconds = playback.elapsed(at:now)
        seek(enabled ? seconds : playback.pausedOffset(seconds,action:action), playing:enabled)
    }
    func setRate(_ rate: Double) {
        seek(playback.elapsed(at:now),playing:playback.playing,rate:rate)
    }
    func scrub(_ value: Double) {
        seek(playback.scrubbed(value,action:action), playing:playback.playing)
    }
    func follow() {
        if action != nil || playback.playing { choose(nil,play:false) } else if showControls { showControls=false }
    }
    var command: String { "muciClassic.playback(\(frame))" }
    var frame: String {
        "{action:\(action?.id ?? -1),direction:\(direction),joints:\(joints),playing:\(playback.playing),rate:\(playback.rate),endHold:\(playback.endHold),elapsed:\(playback.elapsed(at:now))}"
    }
}

struct SheetControls: View {
    @ObservedObject var player: SheetPlayer
    var body: some View {
        let clock = player.playback
        HStack(spacing:10) {
            Button { player.step(-1) } label: { Image(systemName:"backward.frame.fill") }.help("上一帧")
            Button { player.setPlaying(!clock.playing) } label: {
                Image(systemName:clock.playing ? "pause.fill" : "play.fill").frame(width:16)
            }.help(clock.playing ? "暂停" : "播放")
            Button { player.step(1) } label: { Image(systemName:"forward.frame.fill") }.help("下一帧")
            Menu {
                Picker("速度",selection:Binding(get:{ clock.rate },set:player.setRate)) {
                    ForEach(SheetPlayback.rates,id:\.self) { Text(String(format:"%g×",$0)).tag($0) }
                }
            } label: { Text(String(format:"%g×",clock.rate)).monospacedDigit().frame(width:43) }
            .menuStyle(.borderlessButton).fixedSize().help("播放速度")
        }.frame(height:30)
    }
}
