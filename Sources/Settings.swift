import AppKit
import SwiftUI
import ServiceManagement
import UniformTypeIdentifiers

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
    @Published var page: Page = .playground
    @Published var autoPaused = false
    @Published var paused = false {
        didSet {
            if paused {
                desktop?.hideToy()
                if insideLab { NSCursor.arrow.set() }
            }
            desktop?.refresh()
        }
    }
    @Published var inputStatus = "已注册鼠标观察，等待在其他应用中点按或滚动。"
    @Published var audioStatus = "正在连接默认输出"
    @Published var loginEnabled = false
    @Published var loginNote = ""
    @Published var config: CatConfig {
        didSet {
            if let data = try? JSONEncoder().encode(config) {
                defaults?.set(data,forKey:Self.key)
            }
            apply()
        }
    }
    init(defaults: UserDefaults? = .standard) {
        self.defaults = defaults
        if let data = defaults?.data(forKey:Self.key),
           let saved = try? JSONDecoder().decode(CatConfig.self,from:data) {
            config = saved
        } else { config = CatConfig() }
        sound.onStatus = { [weak self] in self?.audioStatus = $0 }
        sound.onVolumeChange = { [weak self] loud in self?.desktop?.meow(loud) }
        apply()
    }
    private func apply() {
        desktop?.applySettings()
    }
    func reloadLogin() {
        let status = SMAppService.mainApp.status
        loginEnabled = status == .enabled || status == .requiresApproval
        loginNote = status == .requiresApproval ? "请在系统设置的登录项中允许 MuciCat。" : ""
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

private struct PreferencesPage: View {
    @ObservedObject var model: AppModel
    private var c: CatConfig { model.config }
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
                        ControlRow("猫咪大小",$model.config.size,32...92,2,"\(Int(c.size)) pt")
                        ControlRow("跟随距离",$model.config.distance,0...60,1,"\(Int(c.distance)) pt")
                        ControlRow("跟随速度",$model.config.speed,0.5...2,0.05,String(format:"%.2f×",c.speed))
                        ControlRow("摇晃灵敏度",$model.config.sensitivity,0.65...1.7,0.05,String(format:"%.2f×",c.sensitivity))
                    }
                    card("休息与互动","moon.stars") {
                        ControlRow("休息时间",Binding(get:{ CGFloat(c.rest) },set:{ model.config.rest = Double($0) }),
                                   0.5...4,0.1,String(format:"%.1f×",c.rest))
                        Text(String(format:"静止后 %.1f 秒坐下，%.1f 秒趴下，%.1f 秒入睡。",c.sitDelay,c.lieDelay,c.sleepDelay))
                            .font(.callout).foregroundStyle(.secondary)
                        Toggle("允许在头顶轻轻来回抚摸",isOn:$model.config.petting)
                        Toggle("打开应用时短暂显示加载动作",isOn:$model.config.launchReaction)
                        Toggle("始终完整翻滚",isOn:Binding(get:{ c.fullRoll == true },
                                                 set:{ model.config.fullRoll = $0 ? true : nil }))
                            .help("打开后使用完整动作，包括连续翻滚。关闭时跟随系统的「减少动态效果」。")
                        Toggle("显示点击点与落爪十字",isOn:$model.config.debug)
                    }
                    Button("恢复互动默认值") {
                        var defaults = CatConfig()
                        defaults.excluded = c.excluded
                        model.config = defaults
                    }.frame(maxWidth:.infinity,alignment:.leading)
                }
                VStack(spacing:14) {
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
                        Text(model.audioStatus).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                    }
                    card("桌面与启动","macwindow") {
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
    }
}

struct StudioView: View {
    @ObservedObject var model: AppModel
    private var header: some View {
        HStack(spacing:10) {
            Image(nsImage:NSApp.applicationIconImage).resizable().frame(width:34,height:34)
            Text("MuciCat").font(.system(size:18,weight:.bold,design:.rounded))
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
                }
            }.padding(.horizontal,20).padding(.top,12).padding(.bottom,16)
                .frame(maxWidth:.infinity,maxHeight:.infinity)
        }.frame(minWidth:830,minHeight:619)
            .background(Color(nsColor:.windowBackgroundColor))
            .tint(Color(nsColor:LabInk.orange))
    }
}
