import AppKit
import SwiftUI

// Resolve the property wrapper explicitly on toolchains that also export the @State macro.
typealias LabState<Value> = SwiftUI.State<Value>

/// Each visible lab page owns one clock. Window occlusion, hiding a containing
/// SwiftUI view and removing the representable all release the display link.
class LabDisplayView: NSView {
    private var frameClock: FrameClock?
    private var requestedFPS = 60
    var covered = false { didSet { if oldValue != covered { updateVisibility() } } }
    private weak var observedWindow: NSWindow?
    private(set) var hasInteractionFocus = false
    private(set) var isDisplaying = false

    func setDisplayRate(_ fps: Int) {
        guard fps != requestedFPS else { return }
        requestedFPS = fps
        updateVisibility()
    }

    func displayTick() {}
    func lostFocus() {}
    func gainedFocus() {}
    func displayVisibilityChanged(_ visible: Bool) {}

    private func setDisplaying(_ value: Bool) {
        guard isDisplaying != value else { return }
        isDisplaying = value
        displayVisibilityChanged(value)
    }

    private func resignInteraction() {
        hasInteractionFocus = false
        lostFocus()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        invalidate()
        guard let window else { return }
        observedWindow = window
        let center = NotificationCenter.default
        for name in Self.windowEvents {
            center.addObserver(self, selector: #selector(windowEvent(_:)), name: name, object: window)
        }
        updateVisibility()
    }

    override func viewDidHide() {
        super.viewDidHide()
        suspend()
    }

    override func viewDidUnhide() {
        super.viewDidUnhide()
        updateVisibility()
    }

    private static let windowEvents = [NSWindow.didChangeOcclusionStateNotification, NSWindow.didChangeScreenNotification,
                                       NSWindow.didResignKeyNotification, NSWindow.didBecomeKeyNotification,
                                       NSWindow.didMiniaturizeNotification, NSWindow.didDeminiaturizeNotification,
                                       NSWindow.willCloseNotification]
    @objc private func windowEvent(_ notification: Notification) {
        switch notification.name {
        case NSWindow.didResignKeyNotification: resignInteraction()
        case NSWindow.didMiniaturizeNotification: suspend()
        case NSWindow.willCloseNotification: invalidate()
        default: updateVisibility()
        }
    }

    private func updateVisibility() {
        guard let observedWindow else { return }
        guard observedWindow.occlusionState.contains(.visible), !observedWindow.isMiniaturized,
              !covered, !isHiddenOrHasHiddenAncestor else {
            suspend()
            return
        }
        // A visible but inactive window can draw. Only the key window can
        // own input and sound. Restore drawing before requesting audio.
        setDisplaying(true)
        if hasInteractionFocus != observedWindow.isKeyWindow {
            if observedWindow.isKeyWindow {
                hasInteractionFocus = true
                gainedFocus()
            } else {
                resignInteraction()
            }
        }
        if frameClock == nil && requestedFPS > 0 {
            frameClock = FrameClock(view: self) { [weak self] _ in self?.displayTick() }
        }
        frameClock?.setRate(requestedFPS)
    }

    private func suspend() {
        frameClock?.stop()
        frameClock = nil
        setDisplaying(false)
        resignInteraction()
    }

    func invalidate() {
        if let observedWindow {
            for name in Self.windowEvents {
                NotificationCenter.default.removeObserver(self, name: name, object: observedWindow)
            }
        }
        observedWindow = nil
        suspend()
    }
}

enum LabDemo: Int, CaseIterable {
    case move, left, right, both, stretch, loading
    case roll, meow, purr, spin, rest, change

    // The playground simulates input. The separate action sheet can always
    // show every clip, and explicitly dragging the toy remains available.
    var reaction: CursorAction? {
        switch self {
        case .left, .right, .both: return .click
        case .roll: return .scroll
        case .spin: return .shake
        case .purr: return .purr
        case .meow: return .meow
        case .rest: return .rest
        case .move, .stretch, .loading, .change: return nil
        }
    }
    func available(in config: CatConfig) -> Bool {
        guard let reaction else { return true }
        return config.enabled(reaction)
    }
    func canContinue(from animal: String?, in config: CatConfig) -> Bool {
        available(in: config) && (self == .change || animal == config.pet.id)
    }

    var title: String {
        ["移动", "左键", "右键", "中键", "拖毛线球", "加载",
         "滚动", "音量", "轻摇", "猛摇", "休息", "切换猫咪"][rawValue]
    }
    var symbol: String {
        ["cursorarrow.motionlines", "arrow.up.left", "arrow.up.right", "arrow.up",
         "circle.dotted", "doc.text", "arrow.up.arrow.down", "speaker.wave.2",
         "heart", "tornado", "moon.stars", "arrow.triangle.2.circlepath"][rawValue]
    }
    var tip: String {
        ["缓缓移动，再快速划过画布", "点按鼠标左键", "点按鼠标右键或触控板辅助点按", "点按鼠标中键",
         "拖动毛线球，快速松手抛出", "双击 meow.txt，打开虚拟文件", "滚动鼠标滚轮或用双指滑动",
         "拖动画布内的模拟音量滑块", "小幅来回移动指针", "连续大幅快速甩动指针",
         "预览坐下、趴下、入睡和苏醒", "在橘色虎斑和黑猫之间切换"][rawValue]
    }
}

struct LabStatus: Equatable {
    var action = CatAction.idle
    var speed = 0
    var reason = "等待移动"
}

final class LabSession: ObservableObject {
    weak var scene: LabCanvas?
    @Published var status = LabStatus()
    @Published var active: LabDemo?
}

struct LabGuides: Equatable {
    var joints = true
    var targets = true
    var path = true
    var conditions = true
}

private struct LabSurface: NSViewRepresentable {
    @ObservedObject var model: AppModel
    let session: LabSession
    let guides: LabGuides?
    let immersive: Bool
    func makeNSView(context: Context) -> LabCanvas {
        let scene = LabCanvas(model: model, session: session, mechanism: guides != nil)
        session.scene = scene
        return scene
    }
    func updateNSView(_ scene: LabCanvas, context: Context) {
        scene.covered = guides == nil && model.closeUp
        scene.configure(guides: guides, immersive: immersive && !model.paused)
    }
    static func dismantleNSView(_ scene: LabCanvas, coordinator: ()) {
        scene.shutdown()
    }
}

private struct DemoButton: View {
    let item: LabDemo
    let active: Bool
    let available: Bool
    let compact: Bool
    let run: () -> Void
    @LabState private var hover = false

    var body: some View {
        Button(action: run) {
            let stack = compact ? AnyLayout(VStackLayout(spacing: 4)) : AnyLayout(HStackLayout(spacing: 7))
            stack {
                Image(systemName: item.symbol)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Color(nsColor: LabInk.orange))
                    .frame(width: 18)
                Text(item.title).font(.system(size: compact ? 12 : 13, weight: .medium))
                    .lineLimit(1).minimumScaleFactor(0.82)
            }
            .frame(maxWidth: .infinity).frame(height: compact ? 52 : 38)
            .background {
                RoundedRectangle(cornerRadius: 10)
                    .fill(active ? Color(nsColor: LabInk.orange).opacity(0.15)
                          : Color(nsColor: .controlBackgroundColor).opacity(hover ? 1 : 0.72))
                    .overlay {
                        RoundedRectangle(cornerRadius: 10)
                            .stroke(active ? Color(nsColor: LabInk.orange) : Color.primary.opacity(hover ? 0.18 : 0.07))
                    }
            }
            .contentShape(Rectangle())
        }.buttonStyle(.plain)
            .disabled(!available)
            .opacity(available ? 1 : 0.46)
            .help(available ? item.tip : "该反应已关闭，可在「设置」的「互动开关」中启用")
            .onHover { hover = $0 }
    }
}

private struct ActionLabel: View {
    let action: CatAction
    var body: some View {
        HStack(spacing: 7) {
            Circle().fill(Color(nsColor: LabInk.orange)).frame(width: 7, height: 7)
            Text(action.title).font(.system(size: 13, weight: .semibold))
        }.frame(width: 76, alignment: .leading).lineLimit(1)
    }
}

struct PlaygroundPage: View {
    @ObservedObject var model: AppModel
    @StateObject private var session = LabSession()
    @LabState private var immersive = false
    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 10) {
                if model.closeUp {
                    Label("宠物特写", systemImage: "viewfinder").fontWeight(.semibold)
                    Text("移动指针对视，点地面伸爪，悬停卡片预览动作").lineLimit(1).foregroundStyle(.secondary)
                } else {
                    ActionLabel(action: session.status.action)
                    Text(session.active?.tip ?? "双击 meow.txt，或拖动毛线球")
                        .lineLimit(1).font(.callout).foregroundStyle(.secondary)
                }
                Spacer(minLength: 4)
                if !model.closeUp {
                    Toggle("只看宠物", isOn: $immersive).disabled(model.paused)
                        .help("在试玩场里隐藏箭头，移出画布或暂停桌面即恢复")
                    Button { session.scene?.reset() } label: { Label("复位", systemImage: "arrow.counterclockwise") }
                    Button { LabOverview.save(config: model.config) } label: { Image(systemName: "square.and.arrow.up") }
                        .help("导出双毛色动作总览")
                }
                Button { model.closeUp.toggle() } label: {
                    Label(model.closeUp ? "返回桌面" : "宠物特写", systemImage: model.closeUp ? "arrow.backward" : "viewfinder")
                        .frame(width:78)
                }
                Button { model.showInspector.toggle() } label: {
                    Image(systemName: "sidebar.right")
                }
                .accessibilityLabel(model.showInspector ? "收起宠物选项" : "展开宠物选项")
                .help(model.showInspector ? "收起宠物选项" : "展开宠物选项")
            }.frame(height: 28)
            GeometryReader { geo in
                let width = geo.size.width - (model.showInspector ? PetInspector.width + 14 : 0)
                let panelVisible = model.closeUp || model.showInspector
                // Keep both renderers mounted. A close-up covers the desktop
                // without replacing its virtual files, ball or volume slider.
                ZStack(alignment: .trailing) {
                    desktop(compact: width < 640)
                        .frame(width: max(0,width), height: geo.size.height)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .opacity(model.closeUp ? 0 : 1)
                        .allowsHitTesting(!model.closeUp)
                        .accessibilityHidden(model.closeUp)
                    PetInspector(model: model)
                        .frame(width: model.closeUp ? geo.size.width : PetInspector.width, height: geo.size.height)
                        .opacity(panelVisible ? 1 : 0)
                        .allowsHitTesting(panelVisible)
                        .accessibilityHidden(!panelVisible)
                }
            }
        }
        .onChange(of: model.paused) { _, paused in if paused { immersive = false } }
    }

    private func desktop(compact: Bool) -> some View {
        VStack(spacing: 12) {
            LabSurface(model: model, session: session, guides: nil, immersive: immersive)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: 16))
                .overlay { RoundedRectangle(cornerRadius: 16).stroke(Color.primary.opacity(0.08)).allowsHitTesting(false) }
            VStack(spacing: 8) {
                ForEach(0..<2) { row in
                    HStack(spacing: 8) {
                        ForEach(0..<6) { column in
                            let item = LabDemo.allCases[row * 6 + column]
                            DemoButton(item: item, active: session.active == item,
                                       available: item.available(in: model.config), compact: compact) {
                                session.scene?.run(item)
                            }
                        }
                    }
                }
            }
        }
    }
}

struct MechanismPage: View {
    @ObservedObject var model: AppModel
    @StateObject private var session = LabSession()
    @LabState private var guides = LabGuides()
    private var slowWalk: Bool { session.active == .move }
    private var condition: String {
        let c = model.config
        let action = session.status.action
        func rest(_ delay: Double) -> String { String(format: "静止约 %.1f 秒", delay) }
        if slowWalk { return "先每 120 毫秒移动 0.5 pt，再逐渐走快。将指针移入画布即可接管。" }
        switch action {
        case .idle:
            return "缓慢移动指针，观察四爪如何交替承重。也可以点按、拖动、滚动或轻摇。"
        case .walk: return "步频跟随移动速度。试着再慢一点，观察哪只爪子先抬起。"
        case .run: return "快速移动，身体前伸追赶"
        case .sit: return rest(c.sitDelay) + "，收起后腿"
        case .lie: return rest(c.lieDelay) + "，伸出前爪趴下"
        case .sleep: return rest(c.sleepDelay) + "，轻移可唤醒，点击可立即打断"
        case .wake: return "睡眠中轻移，先睁眼再起身"
        case .left: return "左键按下，前爪对准按下瞬间的位置"
        case .right: return "右键或触控板辅助点按，右爪对准按下位置"
        case .both: return "中键按下，两只前爪一起拍击"
        case .stretch: return "按住并拖动，双爪随抓取点移动"
        case .loading: return "正在等待虚拟文件打开"
        case .purr: return "轻微来回摆动，引出呼噜和转身"
        case .spin: return "短时间连续大幅反向甩动，点击可以打断"
        case .meow: return "音量发生变化，喵叫时仍可以拖动"
        case .roll: return "滚轮或触控板滚动，方向决定翻滚方向"
        }
    }

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 16) {
                Toggle("骨骼与关节", isOn: $guides.joints)
                    .help("显示骨架、承重脚与四爪离地高度")
                Toggle("落爪目标", isOn: $guides.targets)
                Toggle("跟随路径", isOn: $guides.path)
                Toggle("触发条件", isOn: $guides.conditions)
                Spacer()
                Button {
                    if !slowWalk { guides.joints = true }
                    session.scene?.toggleSlowWalk()
                } label: {
                    Label(slowWalk ? "停止" : "慢走", systemImage: slowWalk ? "stop.fill" : "play.fill")
                        .frame(width:52)
                }.help("用连续的小幅移动演示步态，系统指针停在原处")
                Button { session.scene?.reset() } label: { Label("复位", systemImage: "arrow.counterclockwise") }
            }.frame(height: 28)
            LabSurface(model: model, session: session, guides: guides, immersive: false)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: 16))
                .overlay { RoundedRectangle(cornerRadius: 16).stroke(Color.primary.opacity(0.08)).allowsHitTesting(false) }
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 14) {
                    ActionLabel(action: session.status.action)
                    Text("\(session.status.speed) pt/s").monospacedDigit().frame(width: 84, alignment: .trailing)
                    Divider().frame(height: 16)
                    Text("切换原因").foregroundStyle(.secondary)
                    Text(session.status.reason).lineLimit(1)
                    Spacer()
                }
                if guides.conditions {
                    Text(condition).font(.callout).foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 10).frame(height: 54, alignment: .top)
        }
    }
}
