import AppKit
import Combine
import SwiftUI
import ServiceManagement
import UniformTypeIdentifiers
import WebKit

enum Page: Int, CaseIterable {
    case playground, sheet, mechanism, settings, classic
    var title: String { ["试玩场","动作图鉴","动作原理","设置","经典"][rawValue] }
}

final class AppModel: ObservableObject {
    private static let key = "MuciCat.Settings.v1"
    private let defaults: UserDefaults?
    let sound = CatSound()
    weak var lab: LabCanvas?
    weak var labWindow: NSWindow?
    weak var desktop: DesktopController?
    var picking = false { didSet { desktop?.refresh() } }
    var insideLab = false { didSet { if oldValue != insideLab { desktop?.refresh() } } }
    @Published var page: Page = .playground
    @Published var autoPaused = false {
        didSet { if oldValue && !autoPaused && !paused { sound.resumeReactions() } }
    }
    @Published var paused = false {
        didSet {
            if paused {
                desktop?.hideToy()
                if insideLab { NSCursor.arrow.set() }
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
    init(_ title: String,_ value: Binding<CGFloat>,_ range: ClosedRange<CGFloat>,_ step: CGFloat,_ text:String) {
        self.title = title; self.value = value; self.range = range; self.step = step; self.text = text
    }
    var body: some View {
        HStack(spacing:12) {
            Text(title).frame(width:80,alignment:.leading)
            Slider(value:value,in:range,step:step).accessibilityLabel(title)
            Text(text).foregroundStyle(.secondary).monospacedDigit().frame(width:58,alignment:.trailing)
        }
    }
}

private struct InkPicker: View {
    let title: String
    @Binding var ink: String?
    let fallback: String
    let presets: [(name: String, hex: String)]
    static let stripes: [(name: String, hex: String)] = [("炭灰","#2B2B2E"),("白色","#F7F4EE"),("棕色","#5B3E2A"),("橙色","#E2711D"),
                          ("金色","#E2B21D"),("红色","#D63C32"),("蓝色","#1C7FC4"),("粉色","#D94A8C")]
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

private struct AppearanceControls: View {
    @ObservedObject var model: AppModel
    // Initial picker swatches match the short-hair tabby colours in coats.js.
    private static let tabby = ["black":"#414141", "orange":"#C55F14", "cat-grey":"#626B76",
                                "cat-white":"#B5ADA2", "cat-cream":"#B08D61", "cat-brown":"#5B3E2A"]
    private func stripeBinding(_ coat: String) -> Binding<CatStripe> {
        Binding(get: { model.config.stripe(for: coat) }, set: { model.config.stripes[coat] = $0 })
    }
    var body: some View {
        let coat = model.config.choice
        let pet = model.config.pet
        Picker("宠物", selection: Binding(get: { model.config.pet.id }, set: { key in
            guard let target = PetModel.all.first(where: { $0.id == key }) else { return }
            let id = model.config.choice(for: target)
            model.config.select(id)
        })) {
            ForEach(PetModel.all, id: \.id) { item in Text(item.title).tag(item.id) }
        }
        Picker("毛色", selection: Binding(get: { model.config.choice }, set: { model.config.select($0) })) {
            ForEach(pet.variants, id: \.id) { option in Text(option.title).tag(option.id) }
        }
        if let automatic = Self.tabby[coat] {
            let stripe = stripeBinding(coat)
            Toggle("为当前毛色显示条纹", isOn: stripe.on)
            if stripe.wrappedValue.on {
                InkPicker(title: "条纹颜色", ink: stripe.ink, fallback: automatic,
                          presets: InkPicker.stripes).id(coat)
            }
            Button("恢复当前毛色的默认条纹") { model.config.stripes[coat] = nil }
                .disabled(model.config.stripes[coat] == nil)
        }
        Toggle("黑色短毛猫显示浅色描边", isOn: $model.config.outlineBlack)
        Text("每种宠物记住上次的毛色，短毛猫的六种毛色可分别设置条纹。")
            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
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
        let key = model.config.mark.rawValue
        Picker("光标标记", selection: $model.config.mark) {
            Text("仅系统指针").tag(CursorMark.system)
            Text("爪印").tag(CursorMark.paw)
            Text("圆点").tag(CursorMark.dot)
        }.pickerStyle(.segmented).labelsHidden()
        if let script = model.config.markerPreviewScript(displayScale:scale) {
            let request = "\(model.desktopGeneration) " + script
            let current = preview?.key == request ? preview : nil
            InkPicker(title: "标记颜色", ink: Binding(get: { model.config.ink[key] },
                                                  set: { model.config.ink[key] = $0 }),
                      fallback: current?.match ?? "#2B2B2E", presets: InkPicker.marks).id(key)
            HStack(spacing: 8) {
                ForEach([false, true], id: \.self) { dark in
                    RoundedRectangle(cornerRadius: 8)
                        .fill(Color(white: dark ? 0.15 : 0.96))
                        .frame(height: 70)
                        .overlay {
                            if let current {
                                Image(nsImage:current.image).interpolation(.none)
                            }
                        }
                }
            }
            .accessibilityElement(children:.ignore)
            .accessibilityLabel("深浅底色上的标记实际大小")
            .task(id:request) { await loadPreview(script, request:request, displayScale:scale) }
            Text(current == nil ? "等待标记预览" : "实际大小 · 浅色和深色背景")
                .font(.caption).foregroundStyle(.secondary)
        }
        if model.config.mark != .system {
            Toggle("用标记替换普通箭头", isOn:$model.config.replaceArrow)
        }
        Toggle("输入文字时让开", isOn:$model.config.avoidText)
        Toggle("跟随系统忙碌光标", isOn:$model.config.busyCursor)
        Text("在「经典」中按色值取色或导入旧偏好。系统不支持替换时保留箭头。")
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
        ScrollView {
            HStack(alignment:.top,spacing:14) {
                VStack(spacing:14) {
                    card("跟随方式","cursorarrow.motionlines") {
                        Picker("模式",selection:$model.config.chase) {
                            Text("贴近光标").tag(false)
                            Text("追随").tag(true)
                        }.pickerStyle(.segmented).labelsHidden()
                        ControlRow("猫咪大小",$model.config.size,30...105,1,"\(Int(c.size)) pt")
                        ControlRow("跟随距离",$model.config.distance,0...60,1,"\(Int(c.distance)) pt")
                        ControlRow("跟随速度",$model.config.speed,0.5...2,0.05,String(format:"%.2f×",c.speed))
                        ControlRow("摇晃灵敏度",$model.config.sensitivity,0.65...1.7,0.05,String(format:"%.2f×",c.sensitivity))
                    }
                    card("宠物外观","pawprint") { AppearanceControls(model: model) }
                    card("光标标记","cursorarrow") { MarkControls(model: model) }
                    card("休息与互动","moon.stars") {
                        if c.enabled(.rest) {
                            ControlRow("休息时间",Binding(get:{ CGFloat(c.rest) },set:{ model.config.rest = Double($0) }),
                                   0.5...4,0.1,String(format:"%.1f×",c.rest))
                            Text(String(format:"静止后 %.1f 秒坐下，%.1f 秒趴下，%.1f 秒入睡。",c.sitDelay,c.lieDelay,c.sleepDelay))
                            .font(.callout).foregroundStyle(.secondary)
                        }
                        Toggle("打开应用时短暂显示加载动作",isOn:$model.config.launchReaction)
                        Toggle("始终完整翻滚",isOn:Binding(get:{ c.fullRoll == true },
                                                 set:{ model.config.fullRoll = $0 ? true : nil }))
                            .help("打开后使用完整动作，包括连续翻滚。关闭时跟随系统的「减少动态效果」。")
                        Toggle("显示点击点与落爪十字",isOn:$model.config.debug)
                    }
                    Button("恢复互动默认值") {
                        model.config.resetInteraction()
                    }.frame(maxWidth:.infinity,alignment:.leading)
                }
                VStack(spacing:14) {
                    card("互动开关","hand.tap") { ReactionControls(model: model) }
                    card("声音","speaker.wave.2") {
                        HStack {
                            Toggle("启用音效",isOn:$model.config.soundEnabled)
                            Spacer()
                            Button("叫一声") {
                                if model.paused { model.desktop?.previewSound(false) } else { model.desktop?.meow() }
                            }.disabled(!c.soundEnabled || c.volume == 0)
                            Button("呼噜") { model.desktop?.previewSound(true) }.disabled(!c.soundEnabled || c.volume == 0)
                        }
                        ControlRow("音效音量",Binding(get:{ CGFloat(c.volume) },set:{ model.config.volume = Double($0) }),
                                   0...1,0.01,"\(Int((c.volume*100).rounded()))%")
                        Text(audioNote)
                            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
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
                            Text("切离指定应用时，桌面互动自动恢复。").foregroundStyle(.secondary).font(.callout)
                        }
                        ForEach(c.excluded.keys.sorted(),id:\.self) { id in
                            HStack {
                                Text(c.excluded[id] ?? id).lineLimit(1)
                                Spacer()
                                Button { model.config.excluded[id] = nil } label: { Image(systemName:"minus.circle") }.help("移除应用")
                            }
                        }
                    }
                    card("输入状态","hand.point.up.left") {
                        Text(model.inputStatus).fixedSize(horizontal:false,vertical:true)
                        Text("系统指针始终保留。桌面猫不接收点击，不读取键盘、屏幕或剪贴板。")
                            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                    }
                }
            }.padding(.vertical,2)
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
            Image(nsImage:NSApp.applicationIconImage).resizable().frame(width:34,height:34)
            Text("Cat").font(.system(size:18,weight:.bold,design:.rounded))
            Spacer()
            HStack(spacing:3) {
                ForEach(Page.allCases,id:\.rawValue) { tab in
                    Button { model.page = tab } label: {
                        Text(tab.title).font(.system(size:13,weight:model.page == tab ? .semibold : .regular))
                            .padding(.horizontal,14).frame(height:30)
                            .background(Capsule().fill(model.page == tab ? Color(nsColor:.controlBackgroundColor) : .clear))
                            .contentShape(Capsule())
                    }.buttonStyle(.plain)
                }
            }.padding(3).background(Capsule().fill(.primary.opacity(0.055)))
            Spacer()
            Button { model.config.swapCat() } label: {
                HStack(spacing:6) {
                    Circle().fill(model.config.black ? Color(red:0.12,green:0.12,blue:0.15) : Color(nsColor:LabInk.orange))
                        .frame(width:12,height:12).overlay(Circle().stroke(.primary.opacity(0.22)))
                    Text(model.config.petTitle)
                    Image(systemName:"arrow.left.arrow.right").font(.caption)
                }.frame(height:23)
            }.help("一键切换黑猫和橘猫")
            Menu {
                ForEach(PetModel.all, id: \.title) { pet in
                    Menu(pet.title) {
                        if let saved = model.config.last[pet.id], saved != model.config.choice,
                           let option = pet.variants.first(where: { $0.id == saved }) {
                            Button("上次使用 · \(option.title)") { model.config.select(saved) }
                            Divider()
                        }
                        ForEach(pet.variants, id: \.id) { option in
                            Button {
                                model.config.select(option.id)
                            } label: {
                                if model.config.choice == option.id {
                                    Label(option.title, systemImage:"checkmark")
                                } else { Text(option.title) }
                            }
                        }
                    }
                }
            } label: { Image(systemName:"pawprint.fill") }
            .fixedSize().help("选择宠物和外观")
            Button { model.paused.toggle() } label: {
                Image(systemName:model.paused ? "play.fill" : "pause.fill").frame(width:16,height:23)
            }.help(model.paused ? "继续桌面互动" : "暂停桌面互动并恢复指针")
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
                case .classic: ClassicPage(model:model)
                }
            }.padding(.horizontal,20).padding(.top,12).padding(.bottom,16)
                .frame(maxWidth:.infinity,maxHeight:.infinity)
        }.frame(minWidth:830,minHeight:619)
            .background(Color(nsColor:.windowBackgroundColor))
            .tint(Color(nsColor:LabInk.orange))
    }
}
