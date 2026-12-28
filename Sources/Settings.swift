import AppKit
import Combine
import SwiftUI
import ServiceManagement
import UniformTypeIdentifiers
import WebKit

enum Page: Int, CaseIterable {
    case playground, sheet, mechanism, settings
    var title: String { ["试玩场","动作图鉴","动作原理","设置"][rawValue] }
}

final class AppModel: ObservableObject {
    private static let key = "MuciCat.Settings.v1"
    private let defaults: UserDefaults?
    let sound = CatSound()
    weak var lab: LabCanvas?
    weak var labWindow: NSWindow?
    weak var desktop: DesktopController?

    var insideLab = false { didSet { if oldValue != insideLab { desktop?.refresh() } } }
    // The preview and the virtual desktop can independently own the pointer.
    var insideInspector = false { didSet { if oldValue != insideInspector { desktop?.refresh() } } }
    var insideControls = false { didSet { if oldValue != insideControls { desktop?.refresh() } } }
    var insideStudio: Bool { insideLab || insideInspector || insideControls }
    @Published var closeUp = false
    @Published var showInspector = true
    @Published var page: Page = .playground {
        didSet { if page != .playground && closeUp { closeUp = false } }
    }
    @Published var autoPaused = false {
        didSet { if oldValue && !autoPaused && !paused { sound.resumeReactions() } }
    }
    @Published var paused = false {
        didSet {
            if paused {
                desktop?.hideToy()
                if insideStudio { NSCursor.arrow.set() }
            } else if oldValue && !autoPaused {
                sound.resumeReactions()
            }
            desktop?.refresh()
        }
    }
    @Published var inputStatus = "已注册鼠标观察，等待在其他应用中点按或滚动。"
    @Published private(set) var desktopGeneration: UInt64 = 0
    func desktopBecameReady() { desktopGeneration &+= 1 }
    @Published private(set) var recoveryNote = ""
    @Published var audioStatus = "正在连接默认输出"
    @Published var loginEnabled = false
    @Published var loginNote = ""
    @Published var config: CatConfig {
        didSet {
            if let data = try? JSONEncoder().encode(config) {
                defaults?.set(data,forKey:Self.key)
            }
            if !paused && !autoPaused && config.enabled(.meow) &&
               (!oldValue.enabled(.meow) || (config.soundEnabled && config.volume > 0 &&
                (!oldValue.soundEnabled || oldValue.volume == 0))) {
                sound.resumeReactions()
            }
            apply()
        }
    }
    init(defaults: UserDefaults? = .standard) {
        self.defaults = defaults
        let original = defaults?.object(forKey: Self.key)
        let result = (original as? Data).map(CatConfig.recover)
        config = result?.config ?? CatConfig()
        if let original, result?.backup != false {
            // Keep the most recent malformed value before the first user edit.
            defaults?.set(original, forKey: Self.key + ".recovery")
            recoveryNote = "部分设置无法读取或超出范围。已保留原始设置备份，其他有效设置继续使用。"
        }
        sound.onStatus = { [weak self] in self?.audioStatus = $0 }
        sound.onVolumeChange = { [weak self] level in self?.desktop?.meow(level) }
        apply()
    }
    private func apply() {
        desktop?.applySettings()
    }
    func reloadLogin() {
        let status = SMAppService.mainApp.status
        loginEnabled = status == .enabled || status == .requiresApproval
        loginNote = status == .requiresApproval ? "请在系统设置的登录项中允许 Cat。" : ""
    }
    func login(_ enable: Bool) {
        do {
            if enable { try SMAppService.mainApp.register() }
            else { try SMAppService.mainApp.unregister() }
            reloadLogin()
        } catch {
            reloadLogin()
            loginNote = "无法更新登录项。请将应用移到「应用程序」后重试。\n" + error.localizedDescription
        }
    }
    func chooseApp() {
        let panel = NSOpenPanel()
        panel.directoryURL = URL(fileURLWithPath:"/Applications")
        panel.allowedContentTypes = [.applicationBundle]
        panel.allowsMultipleSelection = true; panel.prompt = "添加"
        panel.message = "这些应用位于前台时，小猫和毛线球会暂时隐藏。"
        if panel.runModal() == .OK {
            for url in panel.urls {
                guard let id = Bundle(url:url)?.bundleIdentifier, id != Bundle.main.bundleIdentifier else { continue }
                config.excluded[id] = url.deletingPathExtension().lastPathComponent
            }
        }
    }
}

private struct ControlRow: View {
    let title: String
    let value: Binding<CGFloat>
    let range: ClosedRange<CGFloat>
    let step: CGFloat
    let text: String
    let reset: (() -> Void)?
    init(_ title: String,_ value: Binding<CGFloat>,_ range: ClosedRange<CGFloat>,_ step: CGFloat,_ text:String,
         reset: (() -> Void)? = nil) {
        self.reset = reset
        self.title = title; self.value = value; self.range = range; self.step = step; self.text = text
    }
    var body: some View {
        HStack(spacing:12) {
            Text(title).frame(width:80,alignment:.leading)
            Slider(value:Binding(get:{ value.wrappedValue }, set:{ raw in
                let next = range.lowerBound + ((raw - range.lowerBound) / step).rounded() * step
                let clipped = min(range.upperBound,max(range.lowerBound,next))
                if abs(clipped - value.wrappedValue) > 0.000001 { value.wrappedValue = clipped }
            }),in:range)
                .accessibilityLabel(title).accessibilityValue(text)
                .accessibilityAdjustableAction { direction in
                    let delta = direction == .increment ? step : -step
                    value.wrappedValue = min(range.upperBound,max(range.lowerBound,value.wrappedValue + delta))
                }
            Group {
                if let reset {
                    Button(text, action:reset).buttonStyle(.plain).help("恢复到 100%")
                        .accessibilityLabel("将宠物大小恢复到 100%")
                } else { Text(text) }
            }.foregroundStyle(.secondary).monospacedDigit().lineLimit(1).frame(width:58,alignment:.trailing)
        }.frame(height:18)
    }
}

private struct InkPicker: View {
    let title: String
    @Binding var ink: String?
    let fallback: String
    let presets: [(name: String, hex: String)]
    static let marks: [(name: String, hex: String)] = [("炭灰","#2B2B2E"),("红色","#D63C32"),("橙色","#E2711D"),("芥黄","#B98200"),
                        ("绿色","#2E9150"),("蓝色","#1C7FC4"),("紫色","#7650C9"),("粉色","#D94A8C")]

    private func swatch(_ hex: String) -> Color {
        let rgb = Int(hex.dropFirst(), radix: 16) ?? 0
        return Color(.sRGB, red: Double((rgb >> 16) & 255) / 255,
                     green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }

    private var colour: Binding<Color> {
        Binding(get: { swatch(ink ?? fallback) }, set: { value in
            guard let rgb = NSColor(value).usingColorSpace(.sRGB) else { return }
            func byte(_ x: CGFloat) -> Int { Int((min(1, max(0, x)) * 255).rounded()) }
            ink = String(format:"#%02X%02X%02X", byte(rgb.redComponent), byte(rgb.greenComponent), byte(rgb.blueComponent))
        })
    }

    var body: some View {
        HStack {
            ColorPicker(title, selection: colour, supportsOpacity: false)
            Spacer()
            Text(ink ?? "自动").font(.callout).foregroundStyle(.secondary).monospacedDigit()
            Button("跟随毛色") { ink = nil }.disabled(ink == nil)
        }
        HStack(spacing: 9) {
            ForEach(presets, id: \.hex) { item in
                let chosen = ink?.uppercased() == item.hex
                Button { ink = item.hex } label: {
                    Circle().fill(swatch(item.hex)).frame(width: 22, height: 22)
                        .overlay(Circle().stroke(.primary.opacity(0.2)))
                        .padding(3).overlay(Circle().stroke(.primary.opacity(chosen ? 1 : 0), lineWidth: 1.5))
                }.buttonStyle(.plain).help(item.name)
                    .accessibilityLabel(item.name).accessibilityValue(chosen ? "已选" : "未选")
            }
        }
    }
}

struct MarkerPreview {
    let image: NSImage
    let match: String
    let key: String

    init?(_ value: [String:String], key: String, displayScale: CGFloat) {
        let prefix = "data:image/png;base64,"
        guard let match = CatConfig.validInk(value["match"]),
              let source = value["png"], source.hasPrefix(prefix),
              let bytes = Data(base64Encoded: String(source.dropFirst(prefix.count))),
              let rep = NSBitmapImageRep(data:bytes), rep.pixelsWide > 0, rep.pixelsWide == rep.pixelsHigh,
              displayScale.isFinite, displayScale > 0 else { return nil }
        let side = CGFloat(rep.pixelsWide) / displayScale
        rep.size = NSSize(width:side, height:side)
        self.image = NSImage(size:rep.size)
        self.match = match
        self.key = key
        image.addRepresentation(rep)
    }
}

private struct MarkControls: View {
    @ObservedObject var model: AppModel
    @Environment(\.displayScale) private var scale
    @LabState private var preview: MarkerPreview?

    @MainActor private func loadPreview(_ script: String, request: String, displayScale: CGFloat) async {
        // Debounce colour pickers and sliders. A superseded WebKit response
        // must never replace a new coat, display scale or renderer revision.
        do {
            try await Task.sleep(nanoseconds: 40_000_000)
            guard let web = model.desktop?.web, web.isReady else { return }
            let value = try await web.evaluateJavaScript(script)
            guard !Task.isCancelled, web.isReady, let result = value as? [String:String] else { return }
            preview = MarkerPreview(result, key:request, displayScale:displayScale)
        } catch { if !Task.isCancelled { preview = nil } }
    }

    var body: some View {
        let system = model.config.mark == .system
        let key = system ? CursorMark.paw.rawValue : model.config.mark.rawValue
        Picker("光标标记", selection: $model.config.mark) {
            Text("仅系统指针").tag(CursorMark.system)
            Text("爪印").tag(CursorMark.paw)
            Text("圆点").tag(CursorMark.dot)
        }.pickerStyle(.segmented).labelsHidden()
        let script = model.config.markerPreviewScript(displayScale:scale)
        let request = "\(model.desktopGeneration) " + (script ?? "system")
        let current = preview?.key == request ? preview : nil
        InkPicker(title:"标记颜色", ink:Binding(get:{ model.config.ink[key] },
                                              set:{ model.config.ink[key] = $0 }),
                  fallback:current?.match ?? "#2B2B2E", presets:InkPicker.marks).id(key)
            .disabled(system).opacity(system ? 0.45 : 1)
        HStack(spacing:8) {
            ForEach([false,true], id:\.self) { dark in
                RoundedRectangle(cornerRadius:8)
                    .fill(Color(white:dark ? 0.15 : 0.96))
                    .frame(height:70)
                    .overlay {
                        if system { Image(nsImage:NSCursor.arrow.image) }
                        else if let current { Image(nsImage:current.image).interpolation(.none) }
                    }
            }
        }
        .accessibilityElement(children:.ignore)
        .accessibilityLabel("深浅底色上的光标预览")
        .task(id:request) {
            if let script { await loadPreview(script,request:request,displayScale:scale) }
        }
        Text(system ? "仅系统指针 · 选择爪印或圆点后可调色" : (current == nil ? "等待标记预览" : "实际大小 · 浅色和深色背景"))
            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
        Toggle("输入文字时让开", isOn:$model.config.avoidText)
        Toggle("跟随系统忙碌光标", isOn:$model.config.busyCursor)
        Text("爪印和圆点会替换普通箭头。输入文字、调整窗口大小时仍显示系统指针。")
            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
}

private struct ReactionControls: View {
    @ObservedObject var model: AppModel
    var body: some View {
        ForEach(CursorAction.allCases, id: \.rawValue) { item in
            Toggle(item.title, isOn: Binding(get: { model.config.enabled(item) },
                                             set: { model.config.setEnabled($0, for: item) }))
        }
        Button("全部启用") { model.config.enableAll() }.disabled(model.config.disabledActions.isEmpty)
        Toggle("普通拖动时带出临时毛线球", isOn: $model.config.dragBall)
            .disabled(!model.config.enabled(.drag))
        Text("关闭后，普通拖动只会抓握。已放出的球和线头仍可单独拖动。关闭音效仍可显示叫声动作。")
            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
}

private struct PreferencesPage: View {
    @ObservedObject var model: AppModel
    private var c: CatConfig { model.config }
    private var audioNote: String {
        if !c.soundEnabled { return "音效已关闭。启用后可以试听。" }
        if c.volume == 0 { return "音效音量为零。调高后可以试听。" }
        if !c.enabled(.meow) { return "已关闭音量变化时的叫声反应，仍可手动试听。" }
        return model.audioStatus
    }
    private func card<Content: View>(_ name: String,_ icon: String,@ViewBuilder content: () -> Content) -> some View {
        VStack(alignment:.leading,spacing:13) {
            Label(name,systemImage:icon).font(.headline)
            content()
        }.padding(16).frame(maxWidth:.infinity,alignment:.leading)
            .background(RoundedRectangle(cornerRadius:15).fill(Color(nsColor:.controlBackgroundColor)))
            .overlay(RoundedRectangle(cornerRadius:15).stroke(.primary.opacity(0.06)))
    }
    var body: some View {
        GeometryReader { geometry in
            let columnWidth = max(0,(geometry.size.width - 14) / 2)
            ScrollView {
                HStack(alignment:.top,spacing:14) {
                    VStack(spacing:14) {
                        card("跟随方式","cursorarrow.motionlines") {
                            Picker("模式",selection:$model.config.chase) {
                                Text("贴近光标").tag(false)
                                Text("追随").tag(true)
                            }.pickerStyle(.segmented).labelsHidden()
                            ControlRow("宠物大小",$model.config.size,30...105,0.5,c.sizeLabel) {
                                model.config.size = CatConfig.defaultSize
                            }
                            ControlRow("跟随距离",$model.config.distance,0...60,1,"\(Int(c.distance)) pt")
                            ControlRow("跟随速度",$model.config.speed,0.5...2,0.05,String(format:"%.2f×",c.speed))
                            ControlRow("摇晃灵敏度",$model.config.sensitivity,0.65...1.7,0.05,String(format:"%.2f×",c.sensitivity))
                        }
                        card("光标标记","cursorarrow") { MarkControls(model: model) }
                        card("休息与互动","moon.stars") {
                            Group {
                                ControlRow("休息时间",Binding(get:{ CGFloat(c.rest) },set:{ model.config.rest = Double($0) }),
                                       0.5...4,0.1,String(format:"%.1f×",c.rest))
                                Text(String(format:"静止后 %.1f 秒坐下，%.1f 秒趴下，%.1f 秒入睡。",c.sitDelay,c.lieDelay,c.sleepDelay))
                                .font(.callout).monospacedDigit().foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.86)
                            }.disabled(!c.enabled(.rest))
                            Toggle("打开应用时短暂显示加载动作",isOn:$model.config.launchReaction)
                            Toggle("始终完整翻滚",isOn:Binding(get:{ c.fullRoll == true },
                                                     set:{ model.config.fullRoll = $0 ? true : nil }))
                                .help("打开后使用完整动作，包括连续翻滚。关闭时跟随系统的「减少动态效果」。")
                            Toggle("显示点击点与落爪十字",isOn:$model.config.debug)
                        }
                        Button("恢复互动默认值") {
                            model.config.resetInteraction()
                        }.frame(maxWidth:.infinity,alignment:.leading)
                    }.frame(width:columnWidth,alignment:.topLeading)
                    VStack(spacing:14) {
                        card("互动开关","hand.tap") { ReactionControls(model: model) }
                        card("声音","speaker.wave.2") {
                            HStack {
                                Toggle("启用音效",isOn:$model.config.soundEnabled)
                                Spacer()
                                Button("叫一声") {
                                    if model.paused || model.insideStudio { model.desktop?.previewSound(false) } else { model.desktop?.meow() }
                                }.disabled(!c.soundEnabled || c.volume == 0)
                                Button("呼噜") { model.desktop?.previewSound(true) }.disabled(!c.soundEnabled || c.volume == 0)
                            }
                            ControlRow("音效音量",Binding(get:{ CGFloat(c.volume) },set:{ model.config.volume = Double($0) }),
                                       0...1,0.01,"\(Int((c.volume*100).rounded()))%")
                            Text(audioNote)
                                .font(.callout).foregroundStyle(.secondary).lineLimit(2,reservesSpace:true)
                        }
                        card("桌面与启动","macwindow") {
                            if !model.recoveryNote.isEmpty {
                                Text(model.recoveryNote).font(.callout).fixedSize(horizontal:false,vertical:true)
                            }
                            Toggle("登录时自动启动",isOn:Binding(get:{ model.loginEnabled },set:{ model.login($0) }))
                            if !model.loginNote.isEmpty {
                                Text(model.loginNote).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                                Button("打开登录项") { SMAppService.openSystemSettingsLoginItems() }
                            }
                            HStack {
                                Text("在指定应用中暂停")
                                Spacer()
                                Button(action:model.chooseApp) { Label("添加应用",systemImage:"plus") }
                            }
                            if c.excluded.isEmpty {
                                Text("切离指定应用时，桌面互动自动恢复。").foregroundStyle(.secondary).font(.callout).frame(height:24)
                            }
                            ForEach(c.excluded.keys.sorted(),id:\.self) { id in
                                HStack {
                                    Text(c.excluded[id] ?? id).lineLimit(1)
                                    Spacer()
                                    Button { model.config.excluded[id] = nil } label: {
                                        Image(systemName:"minus.circle").frame(width:18)
                                    }.help("移除应用").accessibilityLabel("移除应用")
                                }.frame(height:24)
                            }
                        }
                        card("输入状态","hand.point.up.left") {
                            Text(model.inputStatus).fixedSize(horizontal:false,vertical:true)
                            Text("桌面宠物不拦截点击，不读取键盘、屏幕或剪贴板。")
                                .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                        }
                    }.frame(width:columnWidth,alignment:.topLeading)
                }.padding(.vertical,2)
            }
        }.onAppear { model.reloadLogin() }
            .onReceive(NotificationCenter.default.publisher(for:NSApplication.didBecomeActiveNotification)) { _ in
                // Approval can change while this page is still open behind System Settings.
                model.reloadLogin()
            }
    }
}

struct StudioView: View {
    @ObservedObject var model: AppModel
    private var header: some View {
        HStack(spacing:10) {
            HStack(spacing:10) {
                Image(nsImage:NSApp.applicationIconImage).resizable().frame(width:34,height:34)
                Text("Cat").font(.system(size:18,weight:.bold,design:.rounded))
            }.frame(width:86,alignment:.leading)
            Spacer()
            HStack(spacing:3) {
                ForEach(Page.allCases,id:\.rawValue) { tab in
                    Button { model.page = tab } label: {
                        Text(tab.title).font(.system(size:13,weight:model.page == tab ? .semibold : .regular))
                            .frame(width:tab.title.count == 2 ? 58 : tab.title.count == 3 ? 72 : 84,height:30)
                            .background(Capsule().fill(model.page == tab ? Color(nsColor:.controlBackgroundColor) : .clear))
                            .contentShape(Capsule())
                    }.buttonStyle(.plain)
                }
            }.padding(3).background(Capsule().fill(.primary.opacity(0.055)))
            Spacer()
            Button { model.paused.toggle() } label: {
                Image(systemName:model.paused ? "play.fill" : "pause.fill").frame(width:16,height:23)
            }.help(model.paused ? "继续桌面互动" : "暂停桌面互动并恢复指针")
                .frame(width:86,alignment:.trailing)
        }.padding(.horizontal,20).frame(height:60)
    }
    var body: some View {
        VStack(spacing:0) {
            header
            Divider()
            Group {
                switch model.page {
                case .playground: PlaygroundPage(model:model)
                case .sheet: SheetPage(model:model)
                case .mechanism: MechanismPage(model:model)
                case .settings: PreferencesPage(model:model)
                }
            }.padding(.horizontal,20).padding(.top,12).padding(.bottom,16)
                .frame(maxWidth:.infinity,maxHeight:.infinity)
        }.frame(minWidth:830,minHeight:619)
            .background(Color(nsColor:.windowBackgroundColor))
            .tint(Color(nsColor:LabInk.orange))
            .onHover { inside in
                model.insideControls = inside && model.labWindow?.isKeyWindow == true
            }
            .onDisappear { model.insideControls = false }
    }
}
