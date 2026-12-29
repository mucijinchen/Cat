import AppKit
import SwiftUI

// One model owns both the studio and the optional desktop overlay.
final class CatApp: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuDelegate {
    private static let measuring = CommandLine.arguments.contains("--measure")
    let model = AppModel(defaults: CommandLine.arguments.contains("--self-check") || CatApp.measuring ? nil : .standard)
    private let updates = UpdateCheck()
    private(set) var studio:NSWindow?
    let testing = CommandLine.arguments.contains("--self-check")
    private(set) var desktop: DesktopController?
    private var item: NSStatusItem?
    private var hover: NSTrackingArea?
    private let followItem = NSMenuItem(title:"桌面跟随",action:#selector(toggleFollow),keyEquivalent:"")
    private var quitting = false
    var checksDesktop: Bool { testing && CommandLine.arguments.contains("--desktop-check") }
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        model.changeDesktop = { [weak self] enabled in self?.attachDesktop(enabled) }
        if testing {
            model.config.select("black")
            model.config.size=48
            // Ordinary UI/performance tests remain entirely window-local.
            if checksDesktop { attachDesktop(true) }
            checkIntegration()
            return
        }
        if Self.measuring {
            attachDesktop(true)
            return
        }
        let status = NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
        item = status
        status.button?.image = menuIcon()
        status.button?.setAccessibilityLabel("Cat")
        let menu = NSMenu()
        menu.autoenablesItems = false
        menu.delegate = self
        status.menu = menu
        installMainMenu()
        model.reloadLogin()
        attachDesktop(model.desktopEnabled)
        updates.start()
        let defaults = UserDefaults.standard
        if CommandLine.arguments.contains("--studio") || !defaults.bool(forKey:"OpenedStudio.v1") {
            defaults.set(true,forKey:"OpenedStudio.v1")
            openStudio()
        }
    }
    func applicationDidBecomeActive(_ notification:Notification) {
        if !testing && !Self.measuring { model.reloadLogin() }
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
        add("打开主页","house",#selector(reopen))
        followItem.target = self
        followItem.state = model.desktopEnabled ? .on : .off
        menu.addItem(followItem)
        menu.addItem(.separator())
        let active = desktop != nil && !model.paused && !model.autoPaused
        if let error = desktop?.rendererError {
            menu.addItem(.sectionHeader(title: String(error.prefix(64))))
            if desktop?.web.canRetry == true {
                add("重新加载桌面动画","arrow.clockwise",#selector(reloadDesktop))
            }
        }
        if model.autoPaused { menu.addItem(.sectionHeader(title:"当前应用已自动暂停")) }
        add(model.paused ? "继续桌面互动" : "暂停并恢复系统指针",model.paused ? "play" : "pause",#selector(pauseCat),desktop != nil)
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
        add(desktop?.toyVisible == true ? "找回毛线球" : "放出毛线球","circle.dotted",#selector(toy),active)
        if desktop?.toyVisible == true { add("收起毛线球","tray.and.arrow.down",#selector(hideToy)) }
        menu.addItem(.separator())
        add("叫一声","speaker.wave.2",#selector(callCat),active)
        if model.config.volume == 0 {
            add("音量为零，打开声音设置…","speaker.slash",#selector(settings))
        } else {
            add(model.config.soundEnabled ? "静音" : "打开音效",model.config.soundEnabled ? "speaker.slash" : "speaker.wave.1",#selector(mute))
        }
        menu.addItem(.separator())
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
    @objc private func reloadDesktop() { desktop?.retryRenderer() }
    @objc private func pauseCat() { model.paused.toggle() }
    @objc private func swapColor() { model.config.swapCat() }
    @objc private func choosePet(_ sender:NSMenuItem) {
        if let id = sender.representedObject as? String { model.config.select(id) }
    }
    @objc private func mute() { model.config.soundEnabled.toggle() }
    @objc private func callCat() { desktop?.meow() }
    @objc private func toy() { desktop?.showToy() }
    @objc private func hideToy() { desktop?.hideToy() }
    @objc private func mechanism() { model.showGuides=true; openStudio() }
    @objc private func quit() { NSApp.terminate(nil) }
    @objc private func toggleFollow() { model.desktopEnabled.toggle() }
    @objc private func reopen() { openStudio() }

    func attachDesktop(_ enabled:Bool) {
        guard !quitting, !testing || checksDesktop else {return}
        followItem.state = enabled ? .on : .off
        item?.button?.toolTip = enabled ? "Cat · 桌面跟随" : "Cat · 已关闭桌面跟随"
        guard enabled else {
            model.sound.stop()
            model.desktop=nil
            desktop?.stop()
            desktop=nil
            model.autoPaused=false
            return
        }
        guard desktop == nil else {return}
        let controller = DesktopController(model:model) { [weak self] message in
            guard let self, self.model.desktopEnabled else {return}
            self.item?.button?.toolTip=message
        }
        desktop=controller
        model.desktop=controller
        if !testing { model.sound.start() }
        controller.start()
    }
    @objc private func settings(){model.revealInspector(system:true);openStudio()}
    func openStudio() {
        if studio == nil {
            let available=NSScreen.main?.visibleFrame.size ?? NSSize(width:1000,height:800)
            let w=max(830,min(944,available.width-18))
            let h=max(619,min(744,available.height-44))
            let window=NSWindow(contentRect:NSRect(x:0,y:0,width:w,height:h),
                        styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
            window.title="Cat"
            window.titleVisibility = .hidden
            window.titlebarAppearsTransparent=true
            window.backgroundColor=StudioPalette.desk
            window.isReleasedWhenClosed=false
            window.acceptsMouseMovedEvents=true
            window.delegate=self
            window.contentMinSize=NSSize(width:830,height:619)
            window.contentView=NSHostingView(rootView:StudioView(model:model))
            window.setContentSize(NSSize(width:w,height:h))
            window.center()
            if testing {
                window.ignoresMouseEvents=true
                window.hasShadow=false
                window.alphaValue=0.03
                window.level = .floating
            } else {
                if !window.setFrameUsingName("MuciCat.Workbench") { window.center() }
                window.setFrameAutosaveName("MuciCat.Workbench")
            }
            studio=window
            model.labWindow=window
            if let content=window.contentView {
                let area=NSTrackingArea(rect:.zero,options:[.mouseEnteredAndExited,.activeInKeyWindow,
                    .inVisibleRect,.enabledDuringMouseDrag],owner:self,userInfo:nil)
                content.addTrackingArea(area)
                hover=area
            }
        }
        if testing {
            studio?.orderFrontRegardless()
        } else {
            if studio?.isMiniaturized == true {studio?.deminiaturize(nil)}
            NSApp.activate(ignoringOtherApps:true)
            studio?.makeKeyAndOrderFront(nil)
        }
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {
        openStudio()
        return true
    }
    // One native boundary covers the stage, sidebar and controls. A delayed
    // WebKit hover message must not keep the overlay hidden after leaving.
    func updateBoundary(_ inside:Bool) {
        model.insideControls=inside
        if !inside { model.lab?.leaveStudio() }
    }
    @objc func mouseEntered(with event:NSEvent) {
        guard event.trackingArea === hover,studio?.isKeyWindow == true else {return}
        updateBoundary(true)
    }
    @objc func mouseExited(with event:NSEvent) {
        if event.trackingArea === hover {updateBoundary(false)}
    }
    private func syncBoundary() {
        guard let w=studio,w.isKeyWindow,!w.isMiniaturized,w.isVisible,
              let content=w.contentView else {updateBoundary(false);return}
        updateBoundary(content.visibleRect.contains(content.convert(w.mouseLocationOutsideOfEventStream,from:nil)))
    }
    func windowDidBecomeKey(_ note:Notification){syncBoundary()}
    func windowDidDeminiaturize(_ note:Notification){syncBoundary()}
    func windowDidResignKey(_ note:Notification){updateBoundary(false)}
    func windowDidMiniaturize(_ note:Notification){updateBoundary(false)}
    func windowWillClose(_ notification: Notification) {
        guard let w=notification.object as? NSWindow,w===studio else {return}
        if let hover {w.contentView?.removeTrackingArea(hover)}
        hover=nil
        w.contentView=nil
        model.lab=nil
        model.labWindow=nil
        model.insideLab=false
        model.insideControls=false
        studio=nil
        NSCursor.arrow.set()
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{ false }
    func applicationWillTerminate(_ notification:Notification) {
        quitting=true
        updates.stop()
        model.changeDesktop=nil
        model.desktop=nil
        model.sound.stop()
        desktop?.stop()
        desktop=nil
        studio?.contentView=nil
        NSCursor.arrow.set()
        if let item { NSStatusBar.system.removeStatusItem(item) }
    }
}
