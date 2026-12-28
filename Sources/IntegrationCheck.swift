import AppKit
import WebKit

// In-app self-check. All synthetic mouse input goes to CatCursor's Swift move()
// or its own WebView. The checks never post an event or capture another app.
extension CatApp {
    func checkIntegration() {
        Task { @MainActor in
            // Synthetic input is time-sensitive even when the accessory
            // app is in the background. Do not let App Nap coalesce the
            // wheel sequence into a series of stops and fresh starts.
            let activity = ProcessInfo.processInfo.beginActivity(
                options:[.userInitiatedAllowingIdleSystemSleep,.latencyCritical],
                reason:"Check Cat's native input and rendering cadence")
            defer { ProcessInfo.processInfo.endActivity(activity) }
            var passed = true
            func check(_ ok:Bool, _ label:String) {
                print(ok ? "✓" : "✕",label)
                passed = passed && ok
                fflush(stdout)
            }
            func wait(_ seconds:Double) async {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            }
            func until(seconds: Int = 4, _ condition: () -> Bool) async -> Bool {
                for _ in 0..<(seconds * 20) {
                    if condition() { return true }
                    await wait(0.05)
                }
                return condition()
            }
            func test(_ view:CursorWeb, _ js:String, _ label:String) async {
                let result = try? await view.evaluateJavaScript(js)
                check(result as? Bool == true,label)
            }
            @MainActor func child<T:NSView>(_ view:NSView?, _:T.Type, matching: (T) -> Bool = { _ in true }) -> T? {
                guard let view else { return nil }
                if let hit = view as? T, matching(hit) { return hit }
                for sub in view.subviews {
                    if let hit = child(sub,T.self,matching:matching) { return hit }
                }
                return nil
            }
            let args = CommandLine.arguments
            let target: URL? = args.firstIndex(of:"--views").flatMap { i in
                i+1 < args.count ? URL(fileURLWithPath:args[i+1],isDirectory:true) : nil
            }
            func saveCanvas(_ view:CursorWeb, _ name:String) async {
                guard let target else { return }
                if let raw = try? await view.evaluateJavaScript("canvas.toDataURL('image/png').split(',')[1]") as? String,
                   let data = Data(base64Encoded:raw), data.count > 1024 {
                    do { try data.write(to:target.appendingPathComponent(name+".png"),options:.atomic) }
                    catch { check(false,error.localizedDescription) }
                } else { check(false,"导出画布 " + name) }
            }
            let desk = desktop!
            let w = desk.web
            let visible = await until(seconds: 33) { w.isReady && desk.drawn }
            check(visible, "上游桌面首帧 " + (w.lastFailure ?? ""))
            guard visible else { desk.stop(); model.sound.stop(); exit(1) }
            let presented = await until { desk.onScreen == true }
            check(presented,"窗口合成器中可见桌面层")
            print("桌面窗口模式", desk.usesOverlaySpace ? "独立显示层" : "AppKit")
            // Old document messages can arrive after navigation has completed.
            w.send("window.webkit.messageHandlers.status.postMessage({generation:'0',text:'error:stale'}); void 0")
            await wait(0.12)
            check(w.isReady && desk.drawn && desk.rendererError == nil, "丢弃上一页面的错误，不干扰当前画布")
            let mid = NSPoint(x:desk.panel.frame.midX,y:desk.panel.frame.midY)
            let next = NSPoint(x:mid.x+56,y:mid.y+15)
            check(desk.panel.isVisible && desk.panel.ignoresMouseEvents && !desk.panel.isKeyWindow && !desk.panel.isOpaque, "透明桌面层穿透且不占焦点")
            if let host = desk.panel.contentView,
               let material = host.subviews.first as? NSVisualEffectView,
               let data = material.maskImage?.tiffRepresentation,
               let image = NSBitmapImageRep(data:data) {
                let clear = (0..<image.pixelsHigh).allSatisfy { y in
                    (0..<image.pixelsWide).allSatisfy { image.colorAt(x:$0,y:y)?.alphaComponent == 0 }
                }
                check(clear && material.bounds.size == NSSize(width:1,height:1) &&
                      material.blendingMode == .behindWindow && material.state == .active &&
                      host.subviews.last === w && w.frame == host.bounds && w.frame.size == desk.panel.frame.size,
                      "调度中心实时合成层蒙版全透明，桌面画布覆盖整个窗口")
            } else { check(false,"调度中心实时合成层与透明蒙版") }
            check(desk.installedMonitors == 2,"已安装本地和跨应用鼠标观察")
            let pixels = "Array.prototype.some.call(ctx.getImageData(0,0,canvas.width,canvas.height).data, (x,i)=>i%4===3 && x>0)"
            // Post only to this process. Do not move the system pointer or switch the user's Space.
            @MainActor func screenChanged() {
                NotificationCenter.default.post(name:NSApplication.didChangeScreenParametersNotification,object:NSApp)
            }
            @MainActor func spaceChanged() {
                NSWorkspace.shared.notificationCenter.post(name:NSWorkspace.activeSpaceDidChangeNotification,object:NSWorkspace.shared)
            }
            @MainActor func checkSameDisplay(dragging: Bool) async {
                let phase = dragging ? "拖球" : "静止放球"
                let panel = desk.panel, number = panel.windowNumber, rect = panel.frame
                let clock = desk.displayUpdates
                var stayedVisible = true
                let visibility = panel.observe(\.isVisible, options:[.new]) { _, change in
                    if change.newValue == false { stayedVisible = false }
                }
                defer { visibility.invalidate() }
                // Watch the real drawing callback. A replacement controller can look identical.
                await test(w, """
                    (() => {
                      if (!cat || !yarn || !reported || ballCanvas.hidden || held !== \(dragging)) return false;
                      const q = window.spaceProbe = {
                        cat, yarn, lastMove, draw:drawYarn, stop:window.muciStop, stops:0, frames:0,
                        last:performance.now(), worst:0, intact:true, initialDeadline:recoverUntil
                      };
                      window.muciStop = () => { q.stops++; q.stop(); };
                      drawYarn = (p,dt,t) => {
                        q.draw(p,dt,t);
                        const now = performance.now();
                        q.worst = Math.max(q.worst,now-q.last);
                        q.last = now;
                        q.frames++;
                        q.intact &&= cat===q.cat && yarn===q.yarn && held===\(dragging) && !ballCanvas.hidden &&
                                     q.lastMove===lastMove && (!held || (grabbed && p.state==='stretch'));
                      };
                      return true;
                    })()
                    """,phase+"时开始记录同屏切换")
                var intact = true
                for i in 1...120 {
                    if i.isMultiple(of:2) { screenChanged() } else { spaceChanged() }
                    if !panel.isVisible || panel.windowNumber != number || panel.frame != rect ||
                       w.window !== panel || !desk.drawn || desk.dragging != dragging ||
                       (!dragging && !desk.toyVisible) { intact = false }
                    if i.isMultiple(of:10) { await wait(0.03) }
                }
                check(desk.protectingHandoff,phase+"时连续切换共享临时绘制保护")
                check(intact && stayedVisible && desk.onScreen == true && desk.displayUpdates > clock,
                      phase+"时连续 120 次同屏通知保持窗口可见、显示时钟和拖动状态")
                let result = """
                    (() => {
                      const q = window.spaceProbe;
                      if (!q) return [];
                      drawYarn = q.draw;
                      window.muciStop = q.stop;
                      delete window.spaceProbe;
                      return [q.stops,q.frames,Math.max(q.worst,performance.now()-q.last),
                        q.intact && recoverUntil>q.initialDeadline && q.cat===cat && q.yarn===yarn && held===\(dragging) &&
                        reported && !ballCanvas.hidden && \(pixels)];
                    })()
                    """
                guard let row = try? await w.evaluateJavaScript(result) as? [Any], row.count == 4 else {
                    check(false,phase+"时同屏切换记录丢失")
                    return
                }
                print(phase,"同屏通知 / 停绘调用 / 实绘帧 / 最长间隔 (ms)",120,row[0],row[1],row[2])
                check((row[0] as? Int) == 0 && (row[1] as? Int ?? 0) > 1 && row[3] as? Bool == true,
                      phase+"时原控制器与毛线球连续绘制，无清屏重建")
            }
            await test(w,"!!cat && CatRig.coat === 'orange' && " + pixels,"橘猫画布有实际像素")
            let display = desk.panel.backingScaleFactor
            let metric = """
            (() => {
              const d = devicePixelRatio, r = canvas.getBoundingClientRect(), m = ctx.getTransform();
              const near = (a,b) => Math.abs(a - b) < 0.05;
              return {dpr:d, bitmap:[canvas.width,canvas.height], css:[r.width,r.height], origin:[r.x,r.y],
                      matrix:[m.a,m.b,m.c,m.d], aligned:near(d,\(display)) && near(m.a,d) && near(m.d,d)
                          && near(m.b,0) && near(m.c,0) && near(m.e,0) && near(m.f,0)
                          && canvas.width===Math.ceil(250*.64*d) && canvas.height===Math.ceil(235*.64*d)
                          && near(r.width*d,canvas.width) && near(r.height*d,canvas.height)
                          && near(r.x*d,Math.round(r.x*d)) && near(r.y*d,Math.round(r.y*d))};
            })()
            """
            if let info = try? await w.evaluateJavaScript(metric) as? [String:Any] {
                print("桌面启动画布 / 窗口倍率",display,info)
                check(info["aligned"] as? Bool == true,"画布倍率、显示尺寸和图层原点对齐设备像素")
            } else { check(false,"桌面画布参数读取") }
            await saveCanvas(w,"启动-橘猫")
            await test(w,"window.muciExpectedViewport == null && Math.abs(innerWidth-\(desk.panel.frame.width))<=.5 && Math.abs(innerHeight-\(desk.panel.frame.height))<=.5", "桌面首帧匹配原生窗口尺寸")
            model.config.black = true
            model.config.fullRoll = true
            desk.move(at:mid,leftPressed:false)
            await wait(0.2)
            await test(w,"CatRig.coat==='black' && " + pixels,"设置切换到黑猫")
            check(desk.displayUpdates > 0,"桌面指针显示时钟有回调")
            await saveCanvas(w,"站立")
            model.config.outlineBlack = true
            desk.move(at:mid,leftPressed:false)
            await wait(0.12)
            await saveCanvas(w,"黑猫-描边")
            model.config.outlineBlack = false
            desk.move(at:mid,leftPressed:false)
            await wait(0.38)
            // Decode is intentionally batched. A slow startup is independent
            // of the final count, running state and test-output mute checks.
            for _ in 0..<100 {
                if let ready = try? await w.evaluateJavaScript("sound.diagnostics().decoded===43 && sound.diagnostics().running") as? Bool,
                   ready { break }
                await wait(0.05)
            }
            print("音频", (try? await w.evaluateJavaScript("JSON.stringify(sound.diagnostics())")) ?? "")
            await test(w,"sound.diagnostics().decoded===43 && sound.diagnostics().running && sound.diagnostics().muted","43 段录音由 Web Audio 成功解码，测试输出静音")
            let initial = model.config
            var features = initial
            features.mark = .dot
            features.ink["dot"] = "#D63C32"
            features.stripes["black"] = CatStripe(on:true, ink:"#7650C9")
            features.setEnabled(false, for:.click)
            features.setEnabled(false, for:.drag)
            features.soundEnabled = false
            model.config = features
            desk.move(at:mid,leftPressed:false)
            await wait(0.12)
            await test(w,"typeof PawPrints.draw==='function' && CatRig.COATS.black.stripe==='#7650C9' && !muciAction('click') && !muciAction('drag') && muciAction('meow')",
                       "条纹和爪印资源可用，动作开关与音效独立")
            let marker = "Array.from(document.querySelectorAll('canvas')).find(c=>c!==canvas&&c!==ballCanvas)"
            check(desk.mark.visible, "原生标记图层独立显示")
            let firstMark = desk.mark.position
            desk.move(at:next,leftPressed:false)
            if let a = firstMark, let b = desk.mark.position {
                check(abs(b.x-a.x-56) < 0.01 && abs(abs(b.y-a.y)-15) < 0.01,
                      "标记和指针同步移动，不跟随宠物的缓动")
            } else { check(false,"标记在移动中丢失") }
            desk.move(at:mid,leftPressed:false)
            await test(w,"""
                (() => {
                  const m = \(marker);
                  if (!m || getComputedStyle(m).pointerEvents !== 'none') return false;
                  const center = Math.floor(m.width/2);
                  return m.getContext('2d').getImageData(center,center,1,1).data[3] > 0;
                })()
                """, "圆点标记中心可见且不拦截点击")
            var example = features
            example.select("rabbit-black")
            example.mark = .paw
            example.size = 48
            if let script = example.markerPreviewScript(displayScale:2),
               let png = try? await w.evaluateJavaScript(script) as? [String:String],
               let preview = MarkerPreview(png, key:"test", displayScale:2) {
                check(preview.image.size == NSSize(width:40.5,height:40.5),
                      "标记预览按设备倍率还原实际显示尺寸，不受兔子体型影响")
            } else { check(false, "标记预览位图生成与解码") }
            await test(w,"CatRig.coat==='black' && !!(\(marker))", "预览其他动物不会更换桌面宠物或移除标记")
            desk.move("left",at:mid,leftPressed:true)
            model.config = initial
            desk.move(at:next,leftPressed:true)
            await wait(0.28)
            await test(w,"cat.state!=='stretch' && !held", "按下后才启用拖动不会抓握")
            desk.move(at:mid,leftPressed:false)
            await test(w,"!CatRig.COATS.black.stripe && muciAction('click') && muciAction('drag')",
                       "恢复原有外观与互动配置")
            check(!desk.mark.visible, "切回系统指针后标记消失")
            for pet in PetModel.all {
                let key = pet.variants[0].id
                model.config.select(key)
                desk.move(at:mid,leftPressed:false)
                await wait(0.09)
                await test(w,"CatRig.coat==='\(key)' && CatRig.animal===CatClips.animal && !!cat && " + pixels, "切换并绘制 " + pet.title)
            }
            var markedSpin = initial
            markedSpin.select("black")
            markedSpin.mark = .paw
            model.config = markedSpin
            desk.move(at:mid,leftPressed:false)
            await wait(0.12)
            w.send("cat.trigger('spinFall')")
            let playback = await until { w.layer?.opacity == 0 }
            check(playback && desk.panel.isVisible,"转晕时从实际画布帧切入原生播放")
            check(desk.mark.visible && w.layer?.opacity == 0,"原生转晕播放不遮挡爪印")
            await test(w,"cat.state==='spinFall' && window.desktopSpin.active()","转晕期间控制器持续运行")
            w.send("window.heldSpin=cat; void 0")
            desk.focusChanged(to:"com.apple.loginwindow",activation:true)
            desk.move("left",at:mid,leftPressed:true)
            check(desk.panel.isVisible && desk.drawn && w.layer?.opacity == 0,"退出前台应用时保留已绘制的转晕画面")
            desk.focusChanged(to:"local.test.next",activation:true)
            await wait(0.06)
            await test(w,"window.heldSpin===cat && cat.state==='spinFall' && window.desktopSpin.active()","短暂的登录进程交接不清屏且不接受点击")
            desk.focusChanged(to:"com.apple.loginwindow",activation:true)
            desk.focusChanged(to:"com.apple.SecurityAgent",activation:true)
            check(!desk.panel.isVisible && !desk.drawn,"认证界面打断交接时立即隐藏并停止桌面互动")
            desk.applyExclusion(false)
            let restoredSpin = await until { desk.drawn && w.layer?.opacity == 0 }
            check(restoredSpin,"焦点迅速返回后重新显示转晕动画")
            check(desk.mark.visible,"焦点返回后重绘爪印")
            await test(w,"window.heldSpin===cat && delete window.heldSpin","短暂切换应用保留原动作进度")
            spaceChanged()
            desk.focusChanged(to:"com.apple.loginwindow",activation:true)
            model.paused = true
            check(w.layer?.opacity == 1,"暂停清除转晕缓存并恢复透明画布")
            check(!desk.mark.visible,"暂停移除指针标记")
            check(!desk.protectingHandoff,"暂停立即释放临时绘制保护")
            spaceChanged()
            screenChanged()
            await wait(0.08)
            await test(w,"cat===null && !held && ballCanvas.hidden","暂停取消动画与拖动")
            check(!desk.panel.isVisible && !desk.drawn && desk.fps == nil, "暂停后切换空间不恢复桌面层")
            model.paused = false
            let resumed = await until { desk.panel.isVisible && desk.drawn }
            check(resumed, "恢复桌面层")
            check(desk.mark.visible,"恢复桌面层同步恢复指针标记")
            model.config.mark = .system
            await test(w,"!!cat && " + pixels, "恢复后重新绘制")
            // Exercise the same transition code with exact time and slop boundaries.
            var gesture = DesktopGesture()
            let edge = CGPoint(x:mid.x + 4,y:mid.y)
            let first = gesture.sample("left",at:mid,down:true,now:0)
            let slop = gesture.sample("",at:edge,down:true,now:0.219)
            let hold = gesture.sample("",at:edge,down:true,now:0.22)
            let after = gesture.sample("",at:next,down:true,now:0.3,hit:.ball)
            let up = gesture.sample("",at:next,down:false,now:0.4)
            let duplicate = gesture.sample("",at:next,down:false,now:0.41)
            check([first,slop,hold,after,up,duplicate] == ["left","","hold","","release",""],
                  "长按后经过球只抓握和释放一次")
            let control = gesture.sample("auxiliary",at:mid,down:true,now:1)
            let polling = gesture.sample("",at:next,down:true,now:2)
            check(control == "right" && polling.isEmpty && !gesture.pressed,"辅助点击不转为抓握")
            _ = gesture.sample("left",at:mid,down:true,now:3,hit:.ball)
            check(gesture.sample("",at:mid,down:false,now:3.05) == "tap","轻点球在松开时触发")
            _ = gesture.sample("left",at:mid,down:true,now:4,hit:.tail)
            let dragTail = gesture.sample("",at:next,down:true,now:4.1)
            let cancel = gesture.cancel()
            let stale = gesture.sample("",at:mid,down:true,now:4.4)
            check(dragTail == "dragTail" && cancel == "cancel" && stale.isEmpty && !gesture.pressed,
                  "取消拉线后仍按着左键也不重建手势")
            desk.move("left",at:mid,leftPressed:true)
            await wait(0.24)
            desk.move(at:mid,leftPressed:true)
            await wait(0.16)
            await test(w,"cat.state==='stretch' && !held","原地按住 220 毫秒触发原版抓握")
            desk.move(at:next,leftPressed:true)
            await wait(0.12)
            await test(w,"cat.state==='stretch' && !held && !yarn","先长按再移动不造球")
            desk.move(at:next,leftPressed:false)
            await wait(0.55)
            await test(w,"cat.state!=='stretch'","松手结束抓握")
            desk.move("left",at:mid,leftPressed:true)
            desk.move(at:next,leftPressed:true)
            await wait(0.44)
            await test(w,"!held && !yarn && ballCanvas.hidden && cat.state==='stretch'","拖文件只抓握")
            desk.move(at:next,leftPressed:false)
            await wait(0.55)
            await test(w,"cat.state!=='stretch' && !yarn","普通拖动松开后结束抓握")
            model.config.dragBall = true
            desk.move("left",at:mid,leftPressed:true)
            desk.move(at:next,leftPressed:true)
            await wait(0.44)
            await test(w,"held && grabbed && !!yarn && !ballCanvas.hidden && cat.state==='stretch'","兼容拖动触发双爪抓球")
            await checkSameDisplay(dragging:true)
            desk.move(at:next,leftPressed:false)
            // The fade clock starts in WebKit when it receives the drop.
            // Check receipt independently of the delayed visual cleanup.
            await test(w,"!held && Number.isFinite(released)","网页收到临时球松手事件")
            await wait(1.05)
            await test(w,"!held && !yarn && ballCanvas.hidden","放开后清理临时毛线球")
            model.config.dragBall = false
            desk.showToy()
            await wait(1.06)
            await test(w,"!!yarn && !ballCanvas.hidden","菜单放出的毛线球保持可见")
            await checkSameDisplay(dragging:false)
            let positioned = await until { desk.handles.allSatisfy { $0.isVisible } }
            check(positioned,"可见毛线球与线头均有对应的点击区")
            if positioned {
                let ball = desk.handles[0]
                let point = CGPoint(x:ball.frame.midX,y:ball.frame.midY)
                w.send("window.checkBall = yarn; void 0")
                desk.move("left",at:mid,leftPressed:true)
                desk.move(at:point,leftPressed:true)
                await wait(0.24)
                await test(w,"!held && yarn===checkBall && cat.state==='stretch'","球外按下经过球也不改变目标")
                desk.move(at:point,leftPressed:false)
                await wait(0.55)
                desk.move("left",at:point,leftPressed:true,downWindow:ball)
                desk.move(at:next,leftPressed:true)
                await wait(0.44)
                await test(w,"held && grabbed && yarn===checkBall && !tailHeld && !ballCanvas.hidden && cat.state==='stretch'","抓住已放出的球并保留原球")
                check(desk.handles.allSatisfy { !$0.isVisible && $0.ignoresMouseEvents },"拖动过程中撤销旧点击区")
                desk.move(at:next,leftPressed:false)
                await wait(1.05)
                await test(w,"!held && yarn===checkBall && !ballCanvas.hidden","放手后菜单球仍可见")
                desk.showToy()
                let tailReady = await until { desk.handles[1].isVisible }
                check(tailReady,"找回球后线头恢复")
                if tailReady {
                    let tail = desk.handles[1]
                    let end = CGPoint(x:tail.frame.midX,y:tail.frame.midY)
                    desk.move("left",at:end,leftPressed:true,downWindow:tail)
                    desk.move(at:mid,leftPressed:true)
                    await wait(0.2)
                    await test(w,"held && tailHeld && !!yarn","线头单独拖动")
                    model.config.select("dog")
                    desk.move(at:mid,leftPressed:true)
                    await wait(0.3)
                    await test(w,"!held && !tailHeld && !!yarn && CatRig.coat==='dog'","拖球中切换宠物取消抓握")
                    desk.move(at:mid,leftPressed:false)
                    model.config.select("black")
                    desk.move(at:next,leftPressed:false)
                    await wait(0.2)
                }
            }
            desk.hideToy()
            await test(w,"!yarn && ballCanvas.hidden","菜单收球")
            check(desk.handles.allSatisfy { !$0.isVisible && $0.ignoresMouseEvents },"收球后立即隐藏并穿透")
            // A delayed WKWebView query can arrive after a 420 ms swat ends.
            // Record the state and the actual impact during each input instead.
            await test(w, """
                (() => {
                    window.catCheckHits = [];
                    window.catCheckUnsubscribe = cat.on('hit', hit => {
                        window.catCheckHits.push(cat.state + '/' + hit.side);
                    });
                    return true;
                })()
                ""","开始记录落爪")
            for (button,name) in [("left","pawLeft"), ("right","pawRight"), ("both","pawBoth")] {
                desk.move(button,at:next,leftPressed:false)
                await wait(0.61)
                await test(w,"window.catCheckHits.splice(0).join(',')==='\(name)/\(button)'","上游动作 " + name)
            }
            w.send("window.catCheckUnsubscribe(); delete window.catCheckUnsubscribe; delete window.catCheckHits")
            w.send("cat.meow(0.7)")
            await wait(0.12)
            await test(w,"cat.state==='meow'","调用实际喵叫动作")
            await test(w,"sound.diagnostics().peak>0","猫叫混音通道有非零音频信号")
            await wait(1.12)
            // The observer only records calls in the existing upstream draw loop.
            w.send("""
            window.audit = {phase:'微移', records:[], last:0};
            const originalDraw = CatRig.draw;
            CatRig.draw = function(c,pose,opts) {
              const rig = originalDraw(c,pose,opts);
              const t = performance.now();
              audit.records.push([audit.phase,t,cat.state,pose.root.pitch,pose.fx.zzz,pose.fx.phase]);
              return rig;
            }; void 0
            """)
            // Keep both input trains on the same monotonic scheduler. A string
            // of relative sleeps can add a second of idle time on a busy VM.
            @MainActor func inputs(_ count: Int, every ms: Int, send: @escaping (Int) -> Void) async -> (Int, Double, Double) {
                await withCheckedContinuation { done in
                    let pulse = DispatchSource.makeTimerSource(flags:.strict,queue:.main)
                    var index = 0
                    var first = 0.0, previous = 0.0, worst = 0.0
                    pulse.setEventHandler {
                        let now = CACurrentMediaTime()
                        if index == 0 { first = now }
                        else { worst = max(worst,now-previous) }
                        previous = now
                        send(index)
                        index += 1
                        if index == count {
                            pulse.setEventHandler {}
                            pulse.cancel()
                            done.resume(returning:(index,now-first,worst))
                        }
                    }
                    pulse.schedule(deadline:.now(),repeating:.milliseconds(ms),leeway:.milliseconds(1))
                    pulse.resume()
                }
            }
            let microTiming = await inputs(48,every:75) { i in
                desk.move(at:NSPoint(x:next.x+Double(i+1)*0.5,y:next.y),leftPressed:false)
            }
            print("微移样本 \(microTiming.0) 个，用时 \(Int(microTiming.1*1000)) 毫秒，最大输入间隔 \(Int(microTiming.2*1000)) 毫秒")
            await wait(0.075)
            w.send("audit.phase='翻滚'")
            let wheelTiming = await inputs(144,every:27) { index in
                desk.move("scroll",0,(index/18)%2 == 0 ? 32 : -32,
                          at:NSPoint(x:next.x+24,y:next.y),leftPressed:false)
            }
            print("滚动样本 \(wheelTiming.0) 个，用时 \(Int(wheelTiming.1*1000)) 毫秒，最大输入间隔 \(Int(wheelTiming.2*1000)) 毫秒")
            check(wheelTiming.0 == 144 && wheelTiming.2 < 0.16,"滚动输入不中断")
            await wait(0.027)
            await test(w,"sound.diagnostics().loops.includes('roll')","翻滚循环在播放")
            w.send("audit.phase='停止'")
            await wait(1.5)
            let summary = """
            (() => ['微移','翻滚','睡眠'].map(label => {
              const a = audit.records.filter(r=>r[0]===label);
              let flips=0,turn=0,dir=0, max=0, count=0;
              let active = 0, z = 0;
              for(let i=1;i<a.length;i++) {
                const delta = a[i][1]-a[i-1][1];
                if (delta>25) count++;
                max=Math.max(max,delta);
                const d=a[i][3]-a[i-1][3];
                const p = Math.atan2(Math.sin(d),Math.cos(d));
                if(a[i][2]==='roll') {
                  active++;
                  if(Math.abs(p)>0.0001) {
                    if(dir*p<0) flips++;
                    dir=Math.sign(p);
                    turn+=Math.abs(p);
                  }
                }
                if(a[i][4]>0 && a[i][5]!==a[i-1][5]) z++;
              }
              return [label,a.length,+(1000*(a.length-1)/((a.at(-1)?.[1]-a[0]?.[1])||1)).toFixed(2),+max.toFixed(2),count,active,flips,+(turn/(2*Math.PI)).toFixed(2),z];
            }))()
            """
            check(desk.fps != nil, "菜单栏帧率 " + desk.status)
            await test(w,"cat.state!=='roll'", "滚动停止后退出翻滚")
            await wait(4.0)
            w.send("audit.phase='睡眠'")
            // The web canvas now paints just the sleeping body. Sample
            // actual interpolated positions of the three marks with
            // their outlines, not the clock or a count of CA messages.
            var priorMarks = [CGPoint](), changes = 0
            // Observe real presentation values on the panel's own display
            // link. Each refresh gets at most one sample. A delayed task wake
            // cannot fabricate extra samples or extend the 3.2 s interval.
            let startSleep = CACurrentMediaTime()
            var refreshes = 0, complete = 0
            desk.onSelfCheckFrame = {
                guard CACurrentMediaTime() - startSleep < 3.2 else { return }
                refreshes += 1
                let groups = w.superview?.layer?.sublayers ?? []
                let paths = groups.flatMap { $0.sublayers ?? [] }.compactMap { layer -> CGPoint? in
                    guard layer.animationKeys()?.contains("rise") == true,
                          let live = layer.presentation(), live.contents != nil else { return nil }
                    return CGPoint(x:live.position.x+live.transform.m41,
                                   y:live.position.y+live.transform.m42)
                }
                if paths.count == 3 {
                    complete += 1
                    if priorMarks.count == 3 && paths != priorMarks { changes += 1 }
                    priorMarks = paths
                }
            }
            await wait(3.2)
            desk.onSelfCheckFrame = nil
            print("睡眠显示刷新 \(refreshes) 次，三层有效取样 \(complete) 次")
            check(!desk.protectingHandoff,"静置后退出临时绘制保护")
            check(changes > 30,"原生睡眠 Z 连续更新 \(changes) 次")
            await test(w,"cat.state==='sleep'","安静后进入睡眠")
            await test(w,"sound.diagnostics().loops.join(',')==='sleep'","滚动结束后仅保留睡眠音效")
            await saveCanvas(w,"睡眠")
            if let info = try? await w.evaluateJavaScript(summary) as? [[Any]], info.count == 3 {
                print("项目 / 实绘帧 / 平均 Hz / 最长 ms / 超过 25 ms / 翻滚帧 / 换向 / 圈数 / 画布 Z 相位更新")
                for row in info { print(row.map { String(describing:$0) }.joined(separator:"  ")) }
                check((info[0][2] as? Double ?? 0) >= 55 && (info[1][2] as? Double ?? 0) >= 55, "微移及翻滚平均绘制频率达到 55 Hz")
                let turns = info[1][6] as? Int ?? 0
                check(turns == 7 && (info[1][5] as? Int ?? 0) >= 150,"连续滚动七次急转")
                check((info[2][8] as? Int) == 0,"睡眠画布不重复绘制原生 Z")
                check((info[2][2] as? Double ?? 0) >= 30 &&
                      (info[2][3] as? Double ?? .infinity) < 69, "睡眠身体持续绘制，间隔小于 69 毫秒")
            } else { check(false,"统计读取") }
            w.send("CatRig.draw=originalDraw; void 0")
            // Exercise the Swift → WebKit path, including a full batch, a
            // partial batch followed by motion, and a display-link flush.
            w.send("""
            window.wheelProbe = {send:input, events:[]};
            input = function(...args) {
              wheelProbe.events.push(args[4] === 'scroll' ? args[6] : args[4]);
              return wheelProbe.send(...args);
            }; void 0
            """)
            let end = NSPoint(x:next.x+24,y:next.y)
            for i in 0..<48 {
                desk.move("scroll",0,CGFloat(i-24),at:end,leftPressed:false)
            }
            desk.move(at:next,leftPressed:false)
            for dy in [12,-12,12] {
                desk.move("scroll",0,CGFloat(dy),at:next,leftPressed:false)
            }
            let flushFrame = desk.displayUpdates
            _ = await until { desk.displayUpdates > flushFrame }
            await test(w, """
                (() => {
                  const expected = Array.from({length:48},(_,i)=>i-24).concat(['',12,-12,12]);
                  const received = wheelProbe.events;
                  input = wheelProbe.send;
                  delete window.wheelProbe;
                  return received.length===expected.length && received.every((v,i)=>v===expected[i]);
                })()
                ""","密集滚动、移动与换向逐个按序送达")
            let mouseStatus = model.inputStatus
            desk.showToy()
            let armed = await until { desk.handles[0].isVisible }
            check(armed,"重载测试前放球")
            w.send("throw new Error('self-check isolated renderer failure')")
            let interrupted = await until { !w.isReady && desk.rendererError != nil }
            check(interrupted && !desk.panel.isVisible && desk.handles.allSatisfy { !$0.isVisible },
                  "脚本故障时撤销桌面层和玩具点击区")
            let recovered = await until(seconds: 33) { w.isReady && desk.drawn && desk.handles[0].isVisible }
            check(recovered && desk.rendererError == nil && model.inputStatus == mouseStatus,
                  "重载首帧恢复桌面和玩具，保留鼠标观察状态")
            await test(w,"CatRig.coat==='black' && !!yarn && !held","恢复上次外观和玩具")
            if recovered {
                // First interrupt both page clocks only. The independent
                // native deadline should produce a draw on this same page.
                w.send("""
                (() => {
                  window.muciSpaceChanged();
                  window.muciSpaceChanged = () => {};
                  cancelAnimationFrame(frame);
                  clearTimeout(recoveryTimer);
                  const recover = window.muciRecoverFrame;
                  window.muciRecoverFrame = () => {
                    const previous = last;
                    recover();
                    if (last > previous) window.recoveredDraw = true;
                  };
                  muciPostStatus('pace');
                })()
                """)
                await wait(0.45)
                await test(w,"window.recoveredDraw === true && !!yarn && !held",
                           "原生计时器接手网页双时钟延迟，保留毛线球")
                // Now interrupt *all* short-term recovery paths. Do not
                // disable the independent failure watchdog or its checks.
                w.send("""
                window.muciRecoverFrame = () => {};
                cancelAnimationFrame(frame);
                if (nap != null) clearTimeout(nap);
                if (recoveryTimer != null) clearTimeout(recoveryTimer);
                """)
                let stalled = await until(seconds: 13) { !w.isReady && desk.rendererError != nil }
                check(stalled && !desk.panel.isVisible &&
                      desk.handles.allSatisfy { !$0.isVisible && $0.ignoresMouseEvents },
                      "无报错停帧时撤销桌面和玩具点击区")
                let resumed = await until(seconds: 33) {
                    w.isReady && desk.drawn && desk.handles[0].isVisible && desk.rendererError == nil
                }
                check(resumed, "无报错停帧后由新页面恢复宠物和毛线球")
            }
            model.paused = true
            for page in Page.allCases {
                self.open(page)
                await wait(0.35)
                self.studio?.contentView?.layoutSubtreeIfNeeded()
                check(self.studio?.isVisible == true, page.title)
                if page == .settings { continue }
                @MainActor func renderer(inspector: Bool = false) -> CursorWeb? {
                    child(self.studio?.contentView, CursorWeb.self) { ($0.extra == "classic") == inspector }
                }
                let loaded = await until(seconds: 33) {
                    renderer()?.isReady == true && (page != .playground || renderer(inspector:true)?.isReady == true)
                }
                guard loaded, let surface = renderer() else {
                    check(false, page.title+" 加载"); continue
                }
                await wait(0.38)
                await test(surface,pixels,page.title+" 猫咪画布有实际像素")
                await saveCanvas(surface,page.title)
                check(surface.hitTest(.zero) == nil,"画布事件透传给原生控件")
                if page == .sheet {
                    await test(surface,"typeof muciSheet==='function' && canvas.width>600 && CatClips.names.length===16","图鉴实际加载全部 16 个动作")
                    surface.send("muciSheet({width:innerWidth,height:innerHeight,elapsed:0.4,playing:false,rate:0.25,action:3,direction:0,black:true,joints:true})")
                    await wait(0.2)
                    await saveCanvas(surface,"黑猫坐姿骨架")
                    let names = PetModel.all.map { "'"+$0.title+"'" }.joined(separator:",")
                    surface.send("""
                    (() => {
                      const titles=[\(names)], g=canvas.getContext('2d');
                      canvas.width=2400; canvas.height=1700; g.scale(2,2);
                      g.fillStyle='#f4f3ef'; g.fillRect(0,0,1200,850);
                      g.fillStyle='#222'; g.font='bold 29px -apple-system'; g.fillText('Cat   /   宠物图鉴',32,53);
                      g.font='17px -apple-system'; g.fillText('12 种模型   ·   66 种外观',968,51);
                      Object.values(CatGroups).flat().forEach((a,i)=>{
                        const x=32+(i%4)*287, y=84+Math.floor(i/4)*247;
                        g.beginPath();g.roundRect(x,y,274,232,16);g.fillStyle='white';g.fill();
                        const coat=CatColours[a][0];CatRig.coat=coat; CatClips.animal=a;
                        const pose=CatClips.clips.idle.pose(.56,-.65);pose.root.yaw-=.65;
                        CatRig.draw(g,pose,{x:x+137,y:y+145,scale:1.19*CatRig.ANIMALS[a].scale,coat});
                        g.fillStyle='#242424'; g.font='bold 17px -apple-system'; g.fillText(titles[i],x+18,y+207);
                        g.fillStyle='#666';g.font='14px -apple-system';g.fillText(CatColours[a].length+' 种外观',x+195,y+207);
                      });
                    })()
                    """)
                    await saveCanvas(surface,"宠物图鉴")
                    await test(surface,"""
                    (() => {
                      const cv=document.createElement('canvas'); cv.width=cv.height=160;
                      const g=cv.getContext('2d'); let n=0;
                      for (const coat of Object.values(CatColours).flat()) {
                        CatRig.coat=coat; CatClips.animal=CatRig.animal;
                        for (const clip of Object.values(CatClips.clips)) {
                          g.clearRect(0,0,160,160);
                          const pose=clip.pose(0.37,0.7); pose.root.yaw+=0.7;
                          CatRig.draw(g,pose,{x:80,y:104,scale:.64,coat,debug:true});
                          if(!new Uint32Array(g.getImageData(0,0,160,160).data.buffer).some(x=>x)) return false;
                          n++;
                        }
                      }
                      return n===1056;
                    })()
                    ""","66 种外观 × 16 个动作在 WebKit 实际绘制 1056 格")

                } else if let scene = child(self.studio?.contentView,LabCanvas.self) {
                    if page == .playground {
                        surface.send("window.testDraw=CatRig.draw; CatRig.draw=(g,p,o)=>{window.drawnCoat=o?.coat||CatRig.coat;return testDraw(g,p,o)};void 0")
                        for key in ["orange","cat-white","dog","rabbit-black","black"] {
                            model.config.select(key)
                            await wait(0.20)
                            await test(surface,"window.drawnCoat==='\(key)' && CatRig.coat==='\(key)' && CatRig.animal===CatClips.animal && !!cat && !!yarn","不移动指针切换试玩场外观 "+key)
                            await test(surface,pixels,"切换后画布有像素 "+key)
                            await saveCanvas(surface,"试玩-"+key)
                        }
                        surface.send("CatRig.draw=testDraw; void 0")
                        model.config.setEnabled(false, for: .scroll)
                        await wait(0.18)
                        scene.run(.roll)
                        await wait(0.2)
                        await test(surface,"!muciAction('scroll') && cat.state!=='roll'", "关闭滚动后试玩场不会触发翻滚")
                        model.config.setEnabled(true, for: .scroll)
                        await wait(0.18)
                        scene.run(.roll)
                        await wait(0.35)
                        await test(surface,"cat.state==='roll'", "试玩场按钮触发同一翻滚引擎")
                        scene.run(.stretch)
                        await wait(0.36)
                        await test(surface,"held && !!yarn && !ballCanvas.hidden","试玩拖毛线球")
                        model.config.select("dog")
                        // The old demonstration normally lasts 2.8 seconds.
                        // Do not let a natural finish count as cancellation.
                        let replaced = await until(seconds:1) {
                            scene.configuredPet == "dog" && !scene.hasActiveDemo
                        }
                        check(replaced,"更换宠物解除上只宠物的模拟拖动")
                        await test(surface,"CatRig.coat==='dog' && !held && !!yarn", "新宠物不继承之前拖动的球")
                        model.config.select("black")
                        await wait(0.20)
                        scene.run(.stretch)
                        await wait(0.24)
                        await test(surface,"CatRig.coat==='black' && held", "换回原宠物后可重新拖动")
                        // Exercise the real AppKit occlusion path, including the
                        // display link. Never force WebKit awake behind a hidden window.
                        surface.send("window.hiddenBall=yarn; void 0")
                        self.studio?.orderOut(nil)
                        let hidden = await until { !scene.isDisplaying && !scene.hasActiveDemo }
                        check(hidden, "隐藏试玩窗口时暂停原生演示")
                        surface.send("window.hiddenStamp=last; void 0")
                        await wait(0.24)
                        await test(surface,"sceneSuspended && !held && last===window.hiddenStamp", "试玩隐藏后停止抓取和绘制")
                        self.studio?.orderFrontRegardless()
                        let restored = await until { scene.isDisplaying && scene.window?.occlusionState.contains(.visible) == true }
                        check(restored, "试玩窗口再次可见时恢复显示")
                        await wait(0.30)
                        await test(surface,"!sceneSuspended && !held && last>window.hiddenStamp && !!yarn && yarn===window.hiddenBall", "试玩恢复后重新绘制并保留球")
                        guard let panel = renderer(inspector:true) else { check(false, "试玩场缺少宠物选项"); continue }
                        await test(panel,"document.getElementById('side').clientWidth>260 && !canvas.clientWidth && CatRig.coat==='black'","同屏选择宠物，隐藏特写画布")
                        await test(panel,"""
                        (() => {
                            const slider = document.getElementById('size');
                            const track = slider.getBoundingClientRect();
                            for (let x=30; x<=105; x+=0.5) {
                                slider.value=x;
                                slider.dispatchEvent(new Event('input'));
                                const r=slider.getBoundingClientRect();
                                if (track.x!==r.x || track.width!==r.width || track.y!==r.y) return false;
                            }
                            slider.dispatchEvent(new Event('change'));
                            return document.getElementById('amount').textContent==='219%';
                        })()
                        ""","151 个大小读数不挤动滑轨")
                        let large = await until { model.config.size == 105 }
                        check(large,"右栏提交最大尺寸")
                        panel.send("document.getElementById('amount').click()")
                        let reset = await until { model.config.size == CatConfig.defaultSize }
                        check(reset && model.config.sizeLabel == "100%","点击百分比恢复默认大小")
                        let beforeDetails = model.config
                        await test(panel,"""
                        (() => {
                            const q=id=>document.getElementById(id);
                            const label=q('summary');
                            if (label.getBoundingClientRect().bottom > q('preset').getBoundingClientRect().top ||
                                q('summarySize').textContent!=='100%' || q('preset').textContent!=='恢复默认') return false;
                            window.detailGeometry=()=>[...document.querySelectorAll('#side button, #side input, #summary span')].map(el=>{
                                const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height]
                            });
                            window.originalDetailGeometry=JSON.stringify(detailGeometry());
                            q('stripeOn').click();
                            q('outlineBlack').click();
                            return true;
                        })()
                        ""","恢复默认上方显示实时摘要")
                        let toggled = await until {
                            model.config.stripe(for:"black").on != beforeDetails.stripe(for:"black").on &&
                            model.config.outlineBlack != beforeDetails.outlineBlack
                        }
                        check(toggled, "试玩场条纹和描边可独立切换")
                        await wait(0.12)
                        await test(panel,"""
                        (() => {
                            const q=id=>document.getElementById(id);
                            return q('stripeOn').checked===!!CatRig.COATS.black.stripe &&
                                q('outlineBlack').checked===muciCoatOutline('black') &&
                                q('summaryStripe').textContent==='条纹'+(q('stripeOn').checked?'开启':'关闭') &&
                                q('summaryOutline').textContent==='描边'+(q('outlineBlack').checked?'开启':'关闭') &&
                                JSON.stringify(detailGeometry())===originalDetailGeometry;
                        })()
                        ""","外观开关同步画布和摘要，按钮及文字位置稳定")
                        model.config = beforeDetails
                        await wait(0.12)
                        // A hidden panel must never sit over the desktop's right edge.
                        @MainActor func receivesClick(_ view: NSView, at fraction: CGFloat) -> Bool {
                            guard let root = self.studio?.contentView else { return false }
                            let p = CGPoint(x: view.bounds.width * fraction, y: view.bounds.midY)
                            guard let hit = root.hitTest(view.convert(p, to:root.superview)) else { return false }
                            return hit === view || hit.isDescendant(of:view)
                        }
                        check(receivesClick(scene, at:0.92) && receivesClick(panel, at:0.5),"左右两栏分别接收鼠标事件")
                        scene.run(.stretch)
                        await wait(0.25)
                        await test(surface,"held && !!(window.parkedYarn=yarn) && !!(window.parkedCat=cat)","记录试玩场景")
                        model.closeUp = true
                        await wait(0.42)
                        check(!scene.hasActiveDemo && receivesClick(panel, at:0.3),"特写覆盖试玩区并接管指针")
                        await test(surface,"sceneSuspended && !held","特写时暂停虚拟桌面并释放拖动")
                        await test(panel,"canvas.clientWidth>370 && "+pixels,"特写和宠物选项同时显示")
                        await saveCanvas(panel,"宠物特写")
                        await test(panel,"document.querySelectorAll('#moves button').length===6 && document.querySelectorAll('#pets button').length===3 && !document.querySelector('#target,#code,#drop,#wheel')", "特写和动作卡片，移除调色控件")
                        await test(panel,"""
                        (() => {
                            if (document.querySelector('#prefs,#read,#load,#replaceArrow') || window.muciClassic.migrate) return false;
                            const buttons = [...document.querySelectorAll('#groups button')];
                            for (const group of buttons) {
                                group.click();
                                const pets = [...document.querySelectorAll('#pets canvas')];
                                if (pets.length !== 3 || pets.some(p => !p.width || !p.height ||
                                    Math.abs(p.width/p.height - p.clientWidth/p.clientHeight) > .02)) return false;
                            }
                            return buttons.length === 4;
                        })()
                        ""","12 张缩略图首帧等比，旧导入入口已移除")
                        panel.send("document.querySelector('#groups button:nth-child(3)').click(); document.querySelector('#moves button:nth-child(4)').dispatchEvent(new Event('pointerenter'))")
                        await wait(0.25)
                        await test(panel,"document.querySelector('#groups button:nth-child(3)').getAttribute('aria-pressed')==='true' && "+pixels,"特写蜘蛛组和摇晃预览")
                        model.showInspector = false
                        await wait(0.23)
                        await test(panel,"!document.getElementById('side').clientWidth && canvas.clientWidth>700","收起选项后放大特写")
                        model.closeUp = false
                        await wait(0.3)
                        await test(surface,"!sceneSuspended && yarn===window.parkedYarn && cat===window.parkedCat && innerWidth>700","返回大桌面保留原宠物和毛线球")
                        check(receivesClick(scene, at:0.92),"右栏收起后原区域可互动")
                        model.showInspector = true
                        await wait(0.3)
                        await test(panel,"document.querySelector('#groups button:nth-child(3)').getAttribute('aria-pressed')==='true' && !canvas.clientWidth","重新展开保留浏览的宠物组")
                        panel.send("document.querySelector('#groups button:nth-child(2)').click();document.querySelector('#pets button').click()")
                        let applied = await until { scene.configuredPet == "dog" }
                        check(applied,"右栏选宠物同步到试玩场")
                        await wait(0.1)
                        await test(panel,"document.getElementById('stripeOn').disabled && document.getElementById('outlineBlack').disabled && document.getElementById('summaryPet').textContent.includes('小狗')", "非短毛猫禁用特殊外观并更新摘要")
                        await wait(0.25)
                        await test(surface,"CatRig.coat==='dog' && !!yarn && !held && !sceneSuspended","右栏切换后画布可以继续操作")
                        if let window = self.studio {
                            let size = window.contentLayoutRect.size
                            window.setContentSize(window.contentMinSize)
                            await wait(0.26)
                            check(scene.bounds.width >= 460 && scene.bounds.height >= 300 &&
                                  receivesClick(scene, at:0.8) && receivesClick(panel, at:0.5),"最小窗口保留试玩空间和右栏")
                            await test(panel,"document.getElementById('side').scrollWidth<=document.getElementById('side').clientWidth","最小窗口的宠物选项不横向溢出")
                            window.setContentSize(size)
                            await wait(0.2)
                        }
                        model.config.select("black")
                    } else {
                        scene.toggleSlowWalk()
                        await wait(0.65)
                        await test(surface,"!!cat && typeof muciJoints==='function' && document.querySelectorAll('canvas').length>=3","真实关节叠层与慢走")
                    }
                } else { check(false,"试玩控件未找到") }
            }
            studio?.close()
            model.sound.stop()
            desk.stop()
            check(studio == nil && !NSApp.windows.contains { $0 is NSPanel && $0.isVisible }, "退出清理后无残留窗口")
            print(passed ? "实机自检通过" : "实机自检未通过")
            fflush(stdout)
            exit(passed ? 0 : 1)
        }
    }
}
