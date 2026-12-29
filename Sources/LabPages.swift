import AppKit
import SwiftUI

// Resolve the property wrapper explicitly on toolchains that also export the @State macro.
typealias LabState<Value> = SwiftUI.State<Value>

/// Each visible lab page owns one clock. Window occlusion, hiding a containing
/// SwiftUI view and removing the representable all release the display link.
class LabDisplayView: NSView {
    private var frameClock: FrameClock?
    private var requestedFPS = 0
    var effectiveRate:Int { frameClock?.rate ?? 0 }
    var covered = false { didSet { if oldValue != covered { updateVisibility() } } }
    private weak var observedWindow: NSWindow?
    private(set) var hasInteractionFocus = false
    private(set) var isDisplaying = false

    func setDisplayRate(_ fps: Int) {
        guard fps != requestedFPS else { return }
        requestedFPS = fps
        updateVisibility()
    }

    func noteDisplayLoad(busy: Bool) { frameClock?.observe(busy: busy) }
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
        NotificationCenter.default.addObserver(self,selector:#selector(windowEvent(_:)),
                                                 name:.NSProcessInfoPowerStateDidChange,object:nil)
        let center = NotificationCenter.default
        center.addObserver(self, selector:#selector(windowEvent(_:)),
                           name:NSApplication.didChangeScreenParametersNotification, object:nil)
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
                                       NSWindow.didChangeBackingPropertiesNotification, NSWindow.willCloseNotification]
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
        guard (observedWindow.occlusionState.contains(.visible) || PreviewGeometry.offline), !observedWindow.isMiniaturized,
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
        NotificationCenter.default.removeObserver(self,name:.NSProcessInfoPowerStateDidChange,object:nil)
        NotificationCenter.default.removeObserver(self,name:NSApplication.didChangeScreenParametersNotification,object:nil)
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
}

struct LabStatus: Equatable {
    var action = CatAction.idle
    var speed = 0
    var reason = "等待移动"
}

// Only the small telemetry row listens to per-paw updates.
final class ContactSample: ObservableObject {
    @Published var lifts:[Int] = []
}

final class LabSession: ObservableObject {
    let thumbnail=ActionThumbnail()
    let contacts = ContactSample()
    let player: SheetPlayer
    init(direction:Int=5) { player=SheetPlayer(direction:direction) }
    weak var scene: LabCanvas?
    @Published var status = LabStatus()
    @Published var active: LabDemo?
    @Published var volumeExpanded=false
}

struct LabGuides: Equatable {
    var details = false
    var joints = true
    var targets = true
    var path = true
    var conditions = true
}

private struct LabSurface: NSViewRepresentable {
    @ObservedObject var model: AppModel
    let session: LabSession
    @ObservedObject var player: SheetPlayer
    let guides: LabGuides?
    let immersive: Bool
    func makeNSView(context: Context) -> LabCanvas {
        let scene = LabCanvas(model: model, session: session)
        session.scene = scene
        scene.configure(guides:guides, immersive:immersive && !model.paused)
        return scene
    }
    func updateNSView(_ scene: LabCanvas, context: Context) {
        scene.configure(guides:guides, immersive:immersive && !model.paused)
    }
    static func dismantleNSView(_ scene: LabCanvas, coordinator: ()) {
        scene.shutdown()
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

private struct CompactControls: View {
    @ObservedObject var player:SheetPlayer
    var body: some View {
        if player.showControls {
            HStack(spacing:8) {
                SheetControls(player:player)
                Button { player.showControls=false } label: {
                    Image(systemName:"xmark").frame(width:18,height:22)
                }.help("收起播放控制").accessibilityLabel("收起播放控制")
            }.buttonStyle(.plain)
            .padding(.horizontal,12).padding(.vertical,6)
            .background(.regularMaterial, in:RoundedRectangle(cornerRadius:13))
            .overlay { RoundedRectangle(cornerRadius:13).stroke(Color.primary.opacity(0.07)).allowsHitTesting(false) }
            .fixedSize(horizontal:true,vertical:false)
        }
    }
}

struct PlaygroundPage: View {
    @ObservedObject var model: AppModel
    let session:LabSession
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing:12) {
            GeometryReader { geo in
                // Track the 94 / 124 pt rail plus its 12 pt breathing space.
                // Opening the inspector never recreates either WebView.
                ZStack(alignment:.topLeading) {
                    PetInspector(model:model,player:session.player,session:session)
                        .frame(width:geo.size.width,height:geo.size.height)
                    LabSurface(model:model,session:session,player:session.player,
                               guides:model.showGuides ? model.guideOptions : nil,immersive:model.immersive)
                        .frame(width:max(0,geo.size.width-(model.showInspector ? PetInspector.width+14 : 0)),
                               height:max(0,geo.size.height-(model.showInspector ? 106 : 136)))
                        .overlay(alignment:.bottom) {
                            CompactControls(player:session.player)
                                .padding(.horizontal,12).padding(.bottom,59)
                        }
                        .clipShape(RoundedRectangle(cornerRadius:16,style:.continuous))
                        .overlay(alignment:.top) {
                            if model.showGuides {
                                GuideReadout(model:model,session:session,player:session.player)
                            }
                        }
                }
            }
        }
        .onChange(of:reduceMotion) { _, reduced in
            if reduced { session.player.setPlaying(false) }
        }
        .onChange(of:model.paused) { _, paused in if paused { model.immersive = false } }
    }
}

private struct GuideToggleStyle: ToggleStyle {
    @Environment(\.colorScheme) private var scheme
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(spacing:6) {
                RoundedRectangle(cornerRadius:5,style:.continuous)
                    .fill(configuration.isOn ? Color(nsColor:LabInk.orange) :
                          Color.primary.opacity(scheme == .dark ? 0.21:0.09))
                    .frame(width:16,height:16)
                    .overlay {
                        Image(systemName:"checkmark").font(.system(size:10,weight:.bold))
                            .foregroundStyle(.white).opacity(configuration.isOn ? 1:0)
                    }
                configuration.label.lineLimit(1)
            }.frame(height:28).contentShape(Rectangle())
        }.buttonStyle(.plain)
         .accessibilityRepresentation {
             Toggle(isOn:configuration.$isOn) { configuration.label }.toggleStyle(.checkbox)
         }
    }
}

private struct GuideCommandStyle: ButtonStyle {
    @Environment(\.colorScheme) private var scheme
    func makeBody(configuration:Configuration) -> some View {
        configuration.label
            .font(.system(size:13,weight:.medium))
            .frame(width:62,height:28)
            .foregroundStyle(scheme == .dark ? Color(red:1,green:0.68,blue:0.46) :
                                   Color(red:0.89,green:0.38,blue:0.10))
            .background(Color(nsColor:LabInk.orange).opacity(configuration.isPressed ? 0.26 : (scheme == .dark ? 0.16:0.075)),
                        in:RoundedRectangle(cornerRadius:7,style:.continuous))
            .contentShape(Rectangle())
    }
}

struct GuideTools: View {
    @ObservedObject var model:AppModel
    @ObservedObject var session:LabSession
    private var slowWalk:Bool { session.active == .move }
    var body: some View {
        HStack(spacing:12) {
            Toggle("骨骼关节",isOn:$model.guideOptions.joints)
                .help("显示骨架、承重脚与四爪离地高度").measuredInPreview("joints")
            Toggle("落爪目标",isOn:$model.guideOptions.targets)
                .help("显示指针、点击目标和落爪点").measuredInPreview("targets")
            Toggle("跟随路径",isOn:$model.guideOptions.path)
                .help("显示移动轨迹和跟随方向").measuredInPreview("path")
            Divider().frame(height:14)
            HStack(spacing:9) {
                Button {
                    if !slowWalk { model.guideOptions.joints = true }
                    session.scene?.toggleSlowWalk()
                } label: {
                    HStack(spacing:6) {
                        Image(systemName:slowWalk ? "stop.fill":"play.fill")
                            .font(.system(size:11)).frame(width:14)
                        Text(slowWalk ? "停止":"慢走").frame(width:30).measuredInPreview("slowText")
                    }
                }.help("先每 120 毫秒移动 0.5 pt，再逐渐加速。移入指针即可接管。")
                 .measuredInPreview("slow")
                Button { session.scene?.resetGuidePose() } label: {
                    HStack(spacing:6) {
                        Image(systemName:"arrow.counterclockwise").frame(width:14)
                        Text("复位").frame(width:30)
                    }
                }.help("停止示范并复位宠物，保留文档、毛线球和音量").measuredInPreview("reset")
            }.buttonStyle(GuideCommandStyle())
        }
        .font(.system(size:12.5)).toggleStyle(GuideToggleStyle()).frame(height:32).fixedSize()
    }

}

private struct FootLine: View {
    @ObservedObject var contacts:ContactSample
    var body: some View {
        HStack(spacing:0) {
            ForEach(0..<4,id:\.self) { i in
                let value=contacts.lifts.indices.contains(i) ? contacts.lifts[i] : nil
                let raised=(value ?? -1) >= 0
                HStack(spacing:4) {
                    Circle().fill(value == nil ? Color.secondary : (raised ? .orange:.green))
                        .frame(width:6,height:6)
                    Text(["左前","右前","左后","右后"][i]).fontWeight(.medium)
                    Text(value.map { $0<0 ? "接地" : String(format:"%.1f",Double($0)/10) } ?? "—")
                        .monospacedDigit().foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.8)
                }.frame(maxWidth:.infinity,alignment:.leading)
            }
        }.font(.system(size:11)).frame(height:17)
        .help("绿色表示接地，橙色数字是爪子抬起的高度，单位为点")
    }
}

// This readout lives above the existing stage. It never changes the camera,
// frame clock, thumbnail rail, clip clock or the size of the inspector.
private struct GuideReadout: View {
    @ObservedObject var model:AppModel
    @ObservedObject var session:LabSession
    @ObservedObject var player:SheetPlayer
    private var displayed:CatAction { player.action ?? session.status.action }
    private var guides:LabGuides { model.guideOptions }
    private var slowWalk: Bool { session.active == .move }
    private var condition: String {
        let c = model.config
        let action = displayed
        func rest(_ delay: Double) -> String { String(format: "静止约 %.1f 秒", delay) }
        if slowWalk { return "先慢走再加速，移入指针即可接管。" }
        switch action {
        case .idle:
            return "缓慢移动指针，观察四爪交替承重。"
        case .walk: return "放慢速度，观察哪只爪子先抬起。"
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


    private func key(_ glyph:String,_ label:String,_ color:Color) -> some View {
        HStack(spacing:3) {
            Text(glyph).fontWeight(.bold).foregroundStyle(color)
            Text(label)
        }
    }
    @LabState private var legend=false
    private var showingMetrics: Bool { guides.details && !session.volumeExpanded }
    private var metrics:some View {
        VStack(spacing:0) {
            HStack(spacing:8) {
                Text("\(player.action == nil ? session.status.speed : 0) pt/s")
                    .monospacedDigit().frame(width:70,alignment:.leading).measuredInPreview("speed")
                Text(player.action == nil ? session.status.reason : (player.playback.playing ? "动作回放":"逐帧查看"))
                    .lineLimit(1).frame(maxWidth:.infinity,alignment:.leading).measuredInPreview("reason")
                Button {legend.toggle()} label: {
                    Label("图例",systemImage:"info.circle").fixedSize()
                }.buttonStyle(.plain).foregroundStyle(.secondary)
                    .popover(isPresented:$legend,arrowEdge:.top) {
                        VStack(alignment:.leading,spacing:9) {
                            key("●","绿色接地，橙色数字为抬爪高度（点）",.green)
                            key("━","跟随路径，虚线指向目标",.teal)
                            key("○","指针位置",.orange)
                            key("+","点击目标",.red)
                            key("×","前爪落点",.green)
                        }.padding(14)
                    }
                Divider().frame(height:12)
                Toggle("触发条件",isOn:$model.guideOptions.conditions).toggleStyle(GuideToggleStyle())
                    .help("显示当前动作的触发方式").measuredInPreview("conditions")
            }.frame(height:25)
            ZStack(alignment:.leading) {
                FootLine(contacts:session.contacts).opacity(guides.joints ? 1:0)
                    .accessibilityHidden(!guides.joints)
                if !guides.joints {
                    Text("勾选「骨骼关节」可查看四爪接地状态").font(.system(size:11)).foregroundStyle(.secondary)
                }
            }.frame(height:17)
        }.padding(.horizontal,12).frame(height:50)
        .background(Color(nsColor:.controlBackgroundColor).opacity(0.97),in:RoundedRectangle(cornerRadius:13))
        .overlay { RoundedRectangle(cornerRadius:13).stroke(Color.primary.opacity(0.08)).allowsHitTesting(false) }
    }
    var body: some View {
        GeometryReader { geo in
            let width=min(524,max(0,geo.size.width-12))
            let dataWidth=min(580,max(0,geo.size.width-74))
            HStack(spacing:6) {
                ActionLabel(action:displayed).measuredInPreview("action")
                Text(condition).foregroundStyle(.secondary)
                    .lineLimit(1).minimumScaleFactor(0.88)
                    .frame(maxWidth:.infinity,alignment:.leading)
                    .opacity(guides.conditions ? 1:0).accessibilityHidden(!guides.conditions)
                    .measuredInPreview("conditionText")
                Button {
                    let want = !showingMetrics
                    session.scene?.volumeDemo?.collapse()
                    model.guideOptions.details=want
                } label: {
                    HStack(spacing:5) {
                        Image(systemName:"chart.bar").frame(width:14)
                        Text(showingMetrics ? "收起数据":"详细数据").frame(width:52)
                        Image(systemName:showingMetrics ? "chevron.up":"chevron.down")
                            .font(.system(size:10,weight:.semibold)).frame(width:11)
                    }
                    .font(.system(size:12.5,weight:.medium))
                    .foregroundStyle(Color(nsColor:LabInk.orange))
                    .frame(width:102,height:28).contentShape(Capsule())
                }.buttonStyle(.plain).help("查看速度、动作原因、图例与四爪接地状态")
                    .measuredInPreview("details")
            }
            .padding(.leading,12).padding(.trailing,5).frame(width:width,height:34)
            .background(Color(nsColor:.controlBackgroundColor).opacity(0.97),in:Capsule())
            .overlay {Capsule().stroke(Color.primary.opacity(0.065)).allowsHitTesting(false)}
            .position(x:geo.size.width/2,y:17)
            if showingMetrics {
                metrics.frame(width:dataWidth).measuredInPreview("guideMetrics")
                    .offset(x:max(64,(geo.size.width-dataWidth)/2),y:geo.size.height-55)
            }
        }.font(.system(size:12))
    }
}
