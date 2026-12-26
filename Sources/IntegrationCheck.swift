import AppKit
import WebKit

// In-app self-check. All synthetic mouse input goes to CatCursor's Swift move()
// or its own WebView. The checks never post an event or capture another app.
extension CatApp {
    func checkIntegration() {
        Task { @MainActor in
            var passed = true
            func check(_ ok:Bool, _ label:String) {
                print(ok ? "✓" : "✕",label)
                passed = passed && ok
                fflush(stdout)
            }
            func wait(_ seconds:Double) async {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            }
            func until(_ condition: () -> Bool) async -> Bool {
                for _ in 0..<80 {
                    if condition() { return true }
                    await wait(0.05)
                }
                return condition()
            }
            func test(_ view:CursorWeb, _ js:String, _ label:String) async {
                let result = try? await view.evaluateJavaScript(js)
                check(result as? Bool == true,label)
            }
            @MainActor func child<T:NSView>(_ view:NSView?, _:T.Type) -> T? {
                guard let view else { return nil }
                if let hit = view as? T { return hit }
                for sub in view.subviews {
                    if let hit = child(sub,T.self) { return hit }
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
            let visible = await until { w.isReady && desk.drawn }
            check(visible, "上游桌面首帧 " + (w.lastFailure ?? ""))
            guard visible else { desk.stop(); model.sound.stop(); exit(1) }
            let presented = await until { desk.onScreen == true }
            check(presented,"窗口合成器中可见桌面层")
            print("桌面窗口模式", desk.usesOverlaySpace ? "独立显示层" : "AppKit")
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
            model.config.black = true
            model.config.fullRoll = true
            desk.move(at:mid,leftPressed:false)
            await wait(0.2)
            await test(w,"CatRig.coat==='black' && " + pixels,"设置切换到黑猫")
            check(desk.displayUpdates > 0,"桌面指针显示时钟有回调")
            await saveCanvas(w,"站立")
            await wait(0.5)
            print("音频", (try? await w.evaluateJavaScript("JSON.stringify(sound.diagnostics())")) ?? "")
            await test(w,"sound.diagnostics().decoded===43 && sound.diagnostics().running && sound.diagnostics().muted","43 段录音由 Web Audio 成功解码，测试输出静音")
            for pet in PetModel.all {
                let key = pet.variants[0].id
                model.config.select(key)
                desk.move(at:mid,leftPressed:false)
                await wait(0.09)
                await test(w,"CatRig.coat==='\(key)' && CatRig.animal===CatClips.animal && !!cat && " + pixels, "切换并绘制 " + pet.title)
            }
            model.config.select("black")
            desk.move(at:mid,leftPressed:false)
            await wait(0.12)
            w.send("cat.trigger('spinFall')")
            let playback = await until { w.layer?.opacity == 0 }
            check(playback && desk.panel.isVisible,"转晕时从实际画布帧切入原生播放")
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
            await test(w,"window.heldSpin===cat && delete window.heldSpin","短暂切换应用保留原动作进度")
            spaceChanged()
            desk.focusChanged(to:"com.apple.loginwindow",activation:true)
            model.paused = true
            check(w.layer?.opacity == 1,"暂停清除转晕缓存并恢复透明画布")
            spaceChanged()
            screenChanged()
            await wait(0.08)
            await test(w,"cat===null && !held && ballCanvas.hidden","暂停取消动画与拖动")
            check(!desk.panel.isVisible && !desk.drawn && desk.fps == nil, "暂停后切换空间不恢复桌面层")
            model.paused = false
            let resumed = await until { desk.panel.isVisible && desk.drawn }
            check(resumed, "恢复桌面层")
            await test(w,"!!cat && " + pixels, "恢复后重新绘制")
            desk.move("left",at:mid,leftPressed:true)
            await wait(0.24)
            desk.move(at:mid,leftPressed:true)
            await wait(0.16)
            await test(w,"cat.state==='stretch' && !held","原地按住 220 毫秒触发原版抓握")
            desk.move(at:mid,leftPressed:false)
            await wait(0.55)
            await test(w,"cat.state!=='stretch'","松手结束抓握")
            desk.move("left",at:mid,leftPressed:true)
            desk.move(at:next,leftPressed:true)
            await wait(0.44)
            await test(w,"held && grabbed && !!yarn && !ballCanvas.hidden && cat.state==='stretch'","拖动触发上游双爪抓球")
            await checkSameDisplay(dragging:true)
            desk.move(at:next,leftPressed:false)
            await wait(1.05)
            await test(w,"!held && !yarn && ballCanvas.hidden","放手后毛线球自动淡出")
            desk.showToy()
            await wait(1.06)
            await test(w,"!!yarn && !ballCanvas.hidden","菜单放出的毛线球保持可见")
            await checkSameDisplay(dragging:false)
            desk.hideToy()
            await test(w,"!yarn && ballCanvas.hidden","菜单收球")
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
            for i in 1...48 {
                desk.move(at:NSPoint(x:next.x+Double(i)*0.5,y:next.y),leftPressed:false)
                await wait(0.075)
            }
            w.send("audit.phase='翻滚'")
            for i in 0..<144 {
                desk.move("scroll",0,(i/18)%2 == 0 ? 32 : -32,at:NSPoint(x:next.x+24,y:next.y),leftPressed:false)
                await wait(0.027)
            }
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
            await wait(1.6)
            await test(w,"cat.state==='sleep'","安静后进入睡眠")
            await test(w,"sound.diagnostics().loops.join(',')==='sleep'","滚动结束后仅保留睡眠音效")
            await saveCanvas(w,"睡眠")
            if let info = try? await w.evaluateJavaScript(summary) as? [[Any]], info.count == 3 {
                print("项目 / 实绘帧 / 平均 Hz / 最长 ms / 超过 25 ms / 翻滚帧 / 换向 / 圈数 / Z 相位更新")
                for row in info { print(row.map { String(describing:$0) }.joined(separator:"  ")) }
                check((info[0][2] as? Double ?? 0) >= 55 && (info[1][2] as? Double ?? 0) >= 55, "微移及翻滚平均绘制频率达到 55 Hz")
                let turns = info[1][6] as? Int ?? 0
                check(turns == 7 && (info[1][5] as? Int ?? 0) >= 150,"连续滚动七次急转")
                check((info[2][8] as? Int ?? 0)>30,"睡眠 Z 连续更新")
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
            model.paused = true
            for page in Page.allCases {
                self.open(page)
                await wait(0.35)
                self.studio?.contentView?.layoutSubtreeIfNeeded()
                check(self.studio?.isVisible == true, page.title)
                if page == .settings { continue }
                let loaded = await until { child(self.studio?.contentView,CursorWeb.self)?.isReady == true }
                guard loaded, let surface = child(self.studio?.contentView,CursorWeb.self) else {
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
                        scene.run(.roll)
                        await wait(0.35)
                        await test(surface,"cat.state==='roll'", "试玩场按钮触发同一翻滚引擎")
                        scene.run(.stretch)
                        await wait(0.36)
                        await test(surface,"held && !!yarn && !ballCanvas.hidden","试玩拖毛线球")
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
