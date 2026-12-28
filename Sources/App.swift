import AppKit
import SwiftUI

final class CatApp: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuDelegate {
    let model = AppModel(defaults: CommandLine.arguments.contains("--self-check") ? nil : .standard)
    private let updates = UpdateCheck()
    private var item: NSStatusItem!
    private(set) var studio: NSWindow?
    private(set) var desktop: DesktopController!
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        item = NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
        item.button?.image = menuIcon()
        item.button?.toolTip = "Cat"
        item.button?.setAccessibilityLabel("Cat")
        let menu = NSMenu()
        menu.autoenablesItems = false
        menu.delegate = self; item.menu = menu
        installMainMenu()
        desktop = DesktopController(model:model) { [weak self] text in
            self?.item.button?.toolTip = text
        }
        model.desktop = desktop
        model.sound.start()
        desktop.start()
        if CommandLine.arguments.contains("--self-check") {
            checkIntegration()
            return
        }
        updates.start()
        let defaults = UserDefaults.standard
        if CommandLine.arguments.contains("--studio") || !defaults.bool(forKey:"OpenedStudio.v1") {
            if !CommandLine.arguments.contains("--studio") { defaults.set(true,forKey:"OpenedStudio.v1") }
            open(.playground)
        }
    }
    private func installMainMenu() {
        let top = NSMenu()
        let app = NSMenu(title:"Cat")
        let sub = top.addItem(withTitle:"Cat",action:nil,keyEquivalent:"")
        sub.submenu = app
        app.addItem(withTitle:"设置…",action:#selector(settings),keyEquivalent:",").target = self
        app.addItem(withTitle:"关闭窗口",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        app.addItem(.separator())
        app.addItem(withTitle:"退出 Cat",action:#selector(quit),keyEquivalent:"q").target = self
        NSApp.mainMenu = top
    }
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        func add(_ text:String,_ symbol:String,_ selector:Selector,_ enabled:Bool = true) {
            let row = NSMenuItem(title:text,action:selector,keyEquivalent:"")
            row.target = self; row.isEnabled = enabled
            row.image = NSImage(systemSymbolName:symbol,accessibilityDescription:nil)
            menu.addItem(row)
        }
        let active = !model.paused && !model.autoPaused
        if let error = desktop.rendererError {
            menu.addItem(.sectionHeader(title: String(error.prefix(64))))
            if desktop.web.canRetry {
                add("重新加载桌面动画","arrow.clockwise",#selector(reloadDesktop))
            }
        }
        if model.autoPaused { menu.addItem(.sectionHeader(title:"当前应用已自动暂停")) }
        add(model.paused ? "继续桌面互动" : "暂停并恢复系统指针",model.paused ? "play" : "pause",#selector(pauseCat))
        add(model.config.black ? "切换为橘猫" : "切换为黑猫","arrow.left.arrow.right",#selector(swapColor))
        menu.addItem(.separator())
        let pets = NSMenu(title:"选择宠物")
        for pet in PetModel.all {
            let variants = NSMenu(title:pet.title)
            if let saved = model.config.last[pet.id], saved != model.config.choice,
               let option = pet.variants.first(where: { $0.id == saved }) {
                let button = variants.addItem(withTitle:"上次使用 · " + option.title, action:#selector(choosePet(_:)), keyEquivalent:"")
                button.target = self
                button.representedObject = saved
                variants.addItem(.separator())
            }
            for option in pet.variants {
                let button = variants.addItem(withTitle:option.title, action:#selector(choosePet(_:)), keyEquivalent:"")
                button.target = self
                button.representedObject = option.id
                button.state = model.config.choice == option.id ? .on : .off
            }
            pets.addItem(withTitle:pet.title,action:nil,keyEquivalent:"").submenu = variants
        }
        let row = menu.addItem(withTitle:"选择宠物",action:nil,keyEquivalent:"")
        row.submenu = pets
        row.image = NSImage(systemSymbolName:"pawprint.fill",accessibilityDescription:nil)
        row.isEnabled = true
        add(desktop.toyVisible ? "找回毛线球" : "放出毛线球","circle.dotted",#selector(toy),active)
        if desktop.toyVisible { add("收起毛线球","tray.and.arrow.down",#selector(hideToy)) }
        menu.addItem(.separator())
        add("叫一声","speaker.wave.2",#selector(callCat),active)
        if model.config.volume == 0 {
            add("音量为零，打开声音设置…","speaker.slash",#selector(settings))
        } else {
            add(model.config.soundEnabled ? "静音" : "打开音效",model.config.soundEnabled ? "speaker.slash" : "speaker.wave.1",#selector(mute))
        }
        menu.addItem(.separator())
        add("试玩场","play.rectangle",#selector(play))
        add("动作图鉴","square.grid.2x2",#selector(sheet))
        add("动作原理","point.3.connected.trianglepath.dotted",#selector(mechanism))
        add("设置…","gearshape",#selector(settings))
        menu.addItem(.separator())
        let manual=menu.addItem(withTitle:"检查更新…",action:#selector(UpdateCheck.manualCheck),keyEquivalent:"")
        manual.target=updates
        let auto=menu.addItem(withTitle:"每天自动检查更新",action:#selector(UpdateCheck.toggle),keyEquivalent:"")
        auto.target=updates
        auto.state=updates.enabled ? .on : .off
        menu.addItem(.separator())
        add("退出 Cat","power",#selector(quit))
    }
    @objc private func reloadDesktop() { desktop.retryRenderer() }
    @objc private func pauseCat() { model.paused.toggle() }
    @objc private func swapColor() { model.config.swapCat() }
    @objc private func choosePet(_ sender:NSMenuItem) {
        if let id = sender.representedObject as? String { model.config.select(id) }
    }
    @objc private func mute() { model.config.soundEnabled.toggle() }
    @objc private func callCat() { desktop.meow() }
    @objc private func toy() { desktop.showToy() }
    @objc private func hideToy() { desktop.hideToy() }
    @objc private func play() { open(.playground) }
    @objc private func sheet() { open(.sheet) }
    @objc private func mechanism() { open(.mechanism) }
    @objc private func settings() { open(.settings) }
    @objc private func quit() { NSApp.terminate(nil) }

    func open(_ page: Page) {
        model.page = page
        if studio == nil {
            let window = NSWindow(contentRect:NSRect(x:0,y:0,width:930,height:684),
                                  styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
            window.title = "Cat"; window.titleVisibility = .hidden
            window.titlebarAppearsTransparent = true
            window.isReleasedWhenClosed = false; window.acceptsMouseMovedEvents = true; window.delegate = self
            window.contentMinSize = NSSize(width:830,height:619)
            window.contentView = NSHostingView(rootView:StudioView(model:model))
            window.center()
            if CommandLine.arguments.contains("--self-check") {
                // A covered window suspends WebKit. Keep only the test
                // studio exposed without taking focus or intercepting clicks.
                window.ignoresMouseEvents = true
                window.hasShadow = false
                window.alphaValue = 0.03
                window.level = .floating
            } else {
                if !window.setFrameUsingName("MuciCat.Workbench") { window.center() }
                window.setFrameAutosaveName("MuciCat.Workbench")
            }
            studio = window; model.labWindow = window
        }
        if CommandLine.arguments.contains("--self-check") {
            studio?.orderFrontRegardless()
            return
        }
        if studio?.isMiniaturized == true { studio?.deminiaturize(nil) }
        studio?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
    }
    func windowDidBecomeKey(_ notification: Notification) {
        guard let window = notification.object as? NSWindow, window === studio else { return }
        model.insideControls = window.contentView?.frame.contains(window.mouseLocationOutsideOfEventStream) == true
    }
    func windowDidResignKey(_ notification: Notification) {
        if notification.object as? NSWindow === studio { model.insideControls = false }
    }
    func windowWillClose(_ notification: Notification) {
        guard let window = notification.object as? NSWindow, window === studio else { return }
        // Let the outgoing WebView release focus before resuming the desktop.
        window.contentView = nil
        model.lab = nil
        model.labWindow = nil
        model.insideLab = false
        model.insideInspector = false
        model.insideControls = false
        model.closeUp = false
        NSCursor.arrow.set()
        studio = nil
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        open(model.page); return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationWillTerminate(_ notification: Notification) {
        updates.stop(); model.sound.stop(); desktop.stop()
        studio?.orderOut(nil); studio?.contentView = nil
        NSCursor.arrow.set(); NSStatusBar.system.removeStatusItem(item)
    }
}

