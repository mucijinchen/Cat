import AppKit
import Combine
import SwiftUI
import ServiceManagement
import UniformTypeIdentifiers
import WebKit

final class AppModel: ObservableObject {
    private static let key = "MuciCat.Settings.v1"
    private let defaults: UserDefaults?
    let sound = CatSound()
    weak var lab: LabCanvas?
    weak var labWindow: NSWindow?
    weak var desktop: DesktopController?

    var insideLab = false { didSet { if oldValue != insideLab { desktop?.refresh() } } }
    var changeDesktop: ((Bool) -> Void)?
    @Published var desktopEnabled = true {
        didSet {
            guard oldValue != desktopEnabled else {return}
            defaults?.set(desktopEnabled, forKey:Self.key + ".desktopEnabled")
            changeDesktop?(desktopEnabled)
        }
    }
    var insideControls = false { didSet { if oldValue != insideControls { desktop?.refresh() } } }
    var insideStudio: Bool { insideLab || insideControls }
    // Preview state is scoped to this app instance; it never enters the user's preferences.
    var lastOffset: Double = 0
    var lastGroup: Int = -1
    var lastRail: Int = 0
    var lastDirection: Int = 5
    @Published var showInspector = false
    @Published var guideOptions = LabGuides()
    @Published var immersive = false
    @Published private(set) var inspectorRequest: UInt = 0
    var requestedSystem = false
    func revealInspector(system:Bool) {
        requestedSystem=system
        showInspector=true
        inspectorRequest &+= 1
    }
    @Published var showGuides = false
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
        var initial = result?.config ?? CatConfig()
        if original == nil { initial.select("black") }
        config = initial
        desktopEnabled = defaults?.object(forKey:Self.key + ".desktopEnabled") as? Bool ?? true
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
    @objc private func removeApp(_ sender:NSMenuItem) {
        if let key=sender.representedObject as? String { config.excluded[key]=nil }
    }
    func manageApps() {
        guard let window=labWindow,let view=window.contentView,!config.excluded.isEmpty else { return }
        let menu=NSMenu(title:"指定应用")
        menu.addItem(.sectionHeader(title:"点按应用名称移除"))
        for key in config.excluded.keys.sorted() {
            let item=menu.addItem(withTitle:config.excluded[key] ?? key,action:#selector(removeApp(_:)),keyEquivalent:"")
            item.target=self
            item.representedObject=key
        }
        menu.popUp(positioning:nil,at:view.convert(window.mouseLocationOutsideOfEventStream,from:nil),in:view)
    }
    func reloadLogin() {
        guard defaults != nil else {return}
        let status = SMAppService.mainApp.status
        loginEnabled = status == .enabled || status == .requiresApproval
        loginNote = status == .requiresApproval ? "请在系统设置的登录项中允许 Cat。" : ""
    }
    func login(_ enable: Bool) {
        guard defaults != nil else {loginEnabled=enable;return}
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
        guard let host=labWindow, host.attachedSheet==nil else {return}
        let panel = NSOpenPanel()
        panel.directoryURL = URL(fileURLWithPath:"/Applications")
        panel.allowedContentTypes = [.applicationBundle]
        panel.allowsMultipleSelection = true; panel.prompt = "添加"
        panel.message = "选择需要暂停桌面跟随的应用。"
        panel.beginSheetModal(for:host) { [weak self] reply in
            guard let self,reply == .OK else {return}
            for url in panel.urls {
                guard let id = Bundle(url:url)?.bundleIdentifier, id != Bundle.main.bundleIdentifier else { continue }
                self.config.excluded[id] = url.deletingPathExtension().lastPathComponent
            }
        }
    }
}

// Observe only the app's own layout during --self-check. No polling or
// geometry readers in the user-facing window.
enum PreviewGeometry {
    static let enabled = CommandLine.arguments.contains("--self-check")
    static let offline = enabled && CommandLine.arguments.contains("--offscreen")
    static var frames: [String:CGRect] = [:]
    static var tracking = false
    static var changed = Set<String>()
    static func observe(_ name: String, _ frame: CGRect) {
        if tracking, let previous=frames[name], previous != frame { changed.insert(name) }
        frames[name] = frame
    }
}
extension View {
    @ViewBuilder func measuredInPreview(_ name:String) -> some View {
        if PreviewGeometry.enabled {
            self.onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { rect in
                PreviewGeometry.observe(name,rect)
            }
        } else { self }
    }
}

struct StudioView: View {
    @ObservedObject var model: AppModel
    @Environment(\.colorScheme) private var scheme
    @LabState private var session:LabSession
    init(model:AppModel) {
        self.model=model
        _session=LabState(wrappedValue:LabSession(direction:model.lastDirection))
    }

    private func pill(_ text:String, symbol:String, width:CGFloat, selected:Bool,
                      action:@escaping ()->Void) -> some View {
        Button(action:action) {
            HStack(spacing:7) {
                Image(systemName:symbol).font(.system(size:14,weight:.semibold)).frame(width:18)
                Text(text).font(.system(size:13,weight:.semibold))
            }
            .foregroundStyle(selected ? Color.white : Color.primary)
            .frame(width:width,height:35)
            .background(Capsule().fill(selected ? Color(nsColor:LabInk.orange) :
                (scheme == .dark ? Color(white:0.29) : .white))
                .shadow(color:.black.opacity(0.055),radius:3,y:1))
            .overlay(Capsule().strokeBorder(.primary.opacity(0.045)))
            .contentShape(Capsule())
        }.buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityValue(selected ? "已打开":"已收起")
    }

    private var header: some View {
        HStack(spacing:10) {
            HStack(spacing:7) {
                StudioCatMark()
                Text("Cat").font(.system(size:22,weight:.bold,design:.rounded))
            }.fixedSize().measuredInPreview("brand")
            Spacer(minLength:0)
            if model.showGuides {
                GuideTools(model:model,session:session)
                Spacer(minLength:0)
            }
            pill("动作原理",symbol:"figure.walk.motion",width:110,selected:model.showGuides) {
                if model.showGuides { session.scene?.endSlowWalk() }
                model.showGuides.toggle()
                if session.player.action != nil || session.player.playback.playing {
                    session.player.showControls = model.showGuides
                }
            }
            .help(model.showGuides ? "隐藏动作标注，继续试玩":"在当前宠物上显示动作标注")
            .measuredInPreview("guideButton")
            pill("设置",symbol:model.showInspector ? "sidebar.right":"slider.horizontal.3",
                 width:83,selected:model.showInspector) { model.showInspector.toggle() }
                .help(model.showInspector ? "收起设置侧栏" : "展开设置侧栏")
                .accessibilityLabel(model.showInspector ? "收起设置" : "打开设置")
                .measuredInPreview("settingsButton")
        }.padding(.horizontal,26).frame(height:61)
    }
    var body: some View {
        VStack(spacing:0) {
            header
            PlaygroundPage(model:model,session:session)
                .padding(.horizontal,20).padding(.top,12).padding(.bottom,16)
                .frame(maxWidth:.infinity,maxHeight:.infinity)
        }.frame(minWidth:830,minHeight:619)
            .background(Color(nsColor:StudioPalette.desk))
            .tint(Color(nsColor:LabInk.orange))

    }
}
