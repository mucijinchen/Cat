import AppKit
import WebKit
import ScreenCaptureKit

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
                guard let view, !view.isHidden else { return nil }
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
            // Only the test studio belongs in these views. Never capture a
            // display, a user window, audio, or another running copy of Cat.
            @MainActor func saveStudio(_ name: String) async {
                guard let target, args.contains("--compare-layouts"), let studio=self.studio,
                      #available(macOS 14.4, *) else { return }
                // A nearly transparent test window would quantize the colors.
                // Put it behind other apps for the full-opacity snapshot.
                let opacity = studio.alphaValue, level = studio.level
                studio.level = .normal
                studio.orderBack(nil)
                studio.alphaValue = 1
                defer {
                    studio.alphaValue = opacity
                    studio.level = level
                    studio.orderFrontRegardless()
                }
                if PreviewGeometry.offline {
                    // Ask the inactive WebKit views to commit pending paint
                    // before requesting a compositor image of this window.
                    for name in ["classic","play"] {
                        if let web=child(studio.contentView,CursorWeb.self,matching:{ $0.extra==name }) {
                            let options=WKSnapshotConfiguration()
                            options.afterScreenUpdates=true
                            options.snapshotWidth=128
                            _ = try? await web.takeSnapshot(configuration:options)
                        }
                    }
                }
                try? await Task.sleep(nanoseconds:160_000_000)
                do {
                    let own = try await SCShareableContent.currentProcess
                    guard let window=own.windows.first(where: { $0.windowID == CGWindowID(studio.windowNumber) }) else {
                        check(false,"无法定位测试窗口");return
                    }
                    let filter = SCContentFilter(desktopIndependentWindow:window)
                    let config = SCStreamConfiguration()
                    config.showsCursor=false
                    config.ignoreShadowsSingleWindow=true
                    config.width=Int(studio.frame.width*2)
                    config.height=Int(studio.frame.height*2)
                    let image = try await SCScreenshotManager.captureImage(contentFilter:filter, configuration:config)
                    let bytes=NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:])
                    try bytes?.write(to:target.appendingPathComponent(name+".png"),options:.atomic)
                } catch { check(false,error.localizedDescription) }
            }

            model.paused=false
            self.openStudio()
            // Offline mode uses FrameClock's timed substitute only. All
            // painting still goes through the same LabCanvas and page clock.
            self.studio?.setContentSize(NSSize(width:944,height:744))
            self.studio?.contentView?.layoutSubtreeIfNeeded()
            let ready=await until(seconds:8) {
                let pane=child(self.studio?.contentView,CursorWeb.self){ $0.extra=="classic" }
                let screen=child(self.studio?.contentView,CursorWeb.self){ $0.extra=="play" }
                return pane?.isReady==true && screen?.isReady==true
            }
            guard ready, let view=child(self.studio?.contentView,LabCanvas.self),
                  let pane=child(self.studio?.contentView,CursorWeb.self,matching:{ $0.extra=="classic" }),
                  let screen=child(self.studio?.contentView,CursorWeb.self,matching:{ $0.extra=="play" })
                  else { print("未找到预览界面");exit(1) }
            let player=view.player
            @MainActor func send(_ js:String,_ seconds:Double=0.11) async {
                do { _ = try await pane.evaluateJavaScript("(()=>{"+js+"})()") }
                catch { check(false,error.localizedDescription) }
                await wait(seconds)
            }
            await wait(0.42)
            let wide = view.frame
            check(!model.showInspector && wide.width>890,"默认自由桌面占满主页，宠物设置已收好")
            await test(pane,"document.querySelector('#side').offsetWidth===0 && document.querySelectorAll('#moves button').length===16 && document.querySelectorAll('#movePages button:not([hidden])').length===3","隐藏设置后仍有全部动作和三个分页")
            await test(screen,"!!yarn && !ballCanvas.hidden && !!cat && !sceneSuspended && !window.catBootError","主画面可以直接互动")
            let launchButton = PreviewGeometry.frames["settingsButton"]
            if args.contains("--focus-check") || args.contains("--sweep") {
                // Capture a settled sit, after the entrance motion has finished.
                await wait(1.25)
                await saveStudio("主页实机")
            }
            if args.contains("--focus-check") {
                let tabs = PreviewGeometry.frames.filter{["guideButton","settingsButton"].contains($0.key)}
                check(launchButton != nil && tabs.count==2,"动作原理与设置入口可用")
                await test(screen,"(window.originalToy=yarn,window.originalCat=cat,!!yarn)","记录主页宠物与毛线球")
                model.showGuides=true
                await wait(0.25)
                await saveStudio("主页动作原理")
                await test(screen,"muciPlay.showingGuides && originalToy===yarn && originalCat===cat && !sceneSuspended","原位展开动作标注，宠物与毛线球都未重建")
                model.guideOptions.details=true
                await wait(0.26)
                check(view.displaysReadings && view.frame==wide,"同一画布显示四爪状态")
                if !args.contains("--web-only") {check(view.sprites.activeGuideMarks,"原生轨迹和标记与宠物同时显示")}
                await saveStudio("原理详细数据")
                model.guideOptions.details=false
                model.showGuides=false
                await wait(0.18)
                check(!view.sprites.activeGuideMarks,"收起原理后移除轨迹与十字")
                await test(screen,"!muciPlay.showingGuides && originalToy===yarn && originalCat===cat","收起原理保留当前场景")
                model.showInspector=true
                await wait(0.56)
                await saveStudio("展开设置")
                let panel=view.frame
                check(panel.width==wide.width-PetInspector.width-14,"预览为设置栏精确留出空间")
                for _ in 0..<3 {
                    model.showInspector=false
                    await wait(0.24)
                    check(view.frame==wide && PreviewGeometry.frames["settingsButton"]==launchButton,"收起设置后舞台和入口复位")
                    model.showInspector=true
                    await wait(0.24)
                    check(view.frame==panel && PreviewGeometry.frames["settingsButton"]==launchButton,"展开设置后舞台和入口复位")
                }
                model.showInspector=false
                await wait(0.25)
                await saveStudio("睡眠")
                self.studio?.appearance=NSAppearance(named:.darkAqua)
                await wait(0.35)
                await saveStudio("深色自由桌面")
                self.studio?.appearance=NSAppearance(named:.aqua)
                await wait(0.27)
                await send("document.getElementById('moves').children[1].click()",0.28)
                check(player.playback.playing && player.action == .both,"全宽时点击第二个缩略图直接播放双爪")
                await test(pane,"[...document.querySelectorAll('#moves button')].slice(0,6).map(b=>b.textContent).join('/')==='走路/双爪/翻滚/转晕摔倒/睡觉/喵叫'","首排展示六种不同姿势")
                await saveStudio("主页动作")
                player.setPlaying(false)
                player.scrub(0.24)
                let pausedAt=player.position
                model.showGuides=true
                await wait(0.25)
                check(view.displayedStatus.action == .both && player.action == .both && player.position==pausedAt,"双爪标注对应当前回放，保持暂停帧")
                await saveStudio("双爪原理")
                model.showGuides=false
                await wait(0.12)
                check(!player.playback.playing && player.position==pausedAt && view.frame==wide,"收起后保持逐帧位置与画布尺寸")
                await send("document.getElementById('nextMoves').click()",0.45)
                await saveStudio("下一组动作")
                await send("document.getElementById('prevMoves').click()",0.43)
                view.reset()
                self.studio?.setContentSize(NSSize(width:830,height:619))
                await wait(0.55)
                await saveStudio("最小主页")
                await send("document.getElementById('moves').children[5].click()",0.39)
                await saveStudio("最小主页播放")
                check(player.action == .meow,"窄窗口喵叫缩略图正确映射")
                model.showGuides=true
                model.showInspector=true
                model.guideOptions.details=true
                await wait(0.32)
                await saveStudio("最小窗口原理与设置")
                check(view.displaysReadings && player.action == .meow && view.displayedStatus.action == .meow,"最小窗口原理和设置可同时使用")
                model.showInspector=false
                model.showGuides=false
                model.guideOptions.details=false
                view.reset()
                self.studio?.setContentSize(NSSize(width:944,height:744))
                await wait(0.24)
                check(wide==view.frame && tabs.allSatisfy{PreviewGeometry.frames[$0.key]==$0.value},"播放与窗口缩放后布局可复原")
                self.studio?.orderOut(nil)
                exit(passed ? 0:1)
            }
            if !args.contains("--cadence") || args.contains("--with-settings") {
                model.showInspector=true
                await wait(0.27)
                check(launchButton != nil && PreviewGeometry.frames["settingsButton"]==launchButton,"设置入口位置固定")
            }
            await send("""
            window.$t=id=>document.getElementById(id);
            window.tap=id=>$t(id).click();
            window.selectClip=id=>$t('moves').querySelector('[data-action="'+id+'"]').click();
            window.slide=(id,x)=>{let el=$t(id);el.value=x;el.dispatchEvent(new Event('input'));el.dispatchEvent(new Event('change'))};
            window.see=id=>{const e=$t('sections'); e.value=id; e.dispatchEvent(new Event('change'))};
            window.atTarget=id=>{
              const target=$t(id).getBoundingClientRect(),s=$t('side').getBoundingClientRect();
              return target.top>=s.top-1 && target.bottom<=s.bottom+1 &&
                 (Math.abs(target.top-s.top)<1 || $t('side').scrollWidth<=$t('side').clientWidth+1 &&
                   $t('side').scrollHeight-$t('side').scrollTop-$t('side').clientHeight < 1);
            };
            window.fixedMenu=()=>{const e=$t('sections'),r=e.getBoundingClientRect(),s=$t('side').getBoundingClientRect();
              return r.top===0 && r.bottom<s.top && r.width===s.width && document.elementFromPoint(r.left+24,r.top+14)===e};

            window.here=id=>{const n=$t('sectionName'), e=$t('sections');
                return n.dataset.section===id && n.textContent===Array.from(e.options).find(o=>o.value===id).text &&
                    n.scrollWidth<=n.clientWidth+1 && e.selectedIndex===0};
            window.pageOK=(page,num)=>{
                const dots=[...$t('movePages').children].filter(b=>!b.hidden);
                const root=$t('classic');
                return !root.scrollTop && root.scrollHeight===root.clientHeight && dots.length===num && dots.every((b,i)=>{
                    const r=b.getBoundingClientRect();
                    return b.getAttribute('aria-current')===(page===i?'page':'false') &&
                        r.top>=$t('moves').getBoundingClientRect().bottom-0.5 &&
                        r.bottom<=$t('rail').getBoundingClientRect().bottom &&
                        document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===b;
                });
            };
            window.rectOf=id=>[...['x','y','width','height'].map(k=>$t(id).getBoundingClientRect()[k])].join();
            window.geometryOK=()=>{const s=$t('side');
                if($t('classic').dataset.side==='false'){
                    const rail=$t('rail'),track=$t('moves'),r=track.getBoundingClientRect();
                    return !s.clientWidth && rail.clientWidth<=innerWidth && rail.getBoundingClientRect().bottom<=innerHeight &&
                        track.children.length===16 && [...track.children].filter(b=>{
                            const rect=b.getBoundingClientRect();
                            return rect.left>=r.left-1 && rect.right<=r.right+1 && b.firstChild.width && b.scrollWidth<=b.clientWidth+1;
                        }).length===6;
                }
                return fixedMenu() && s.scrollHeight>s.clientHeight && s.scrollWidth<=s.clientWidth+1 &&
                [...s.querySelectorAll('article,label,.checks,.setting,button')].every(a=>a.clientWidth===0 || a.scrollWidth<=a.clientWidth+2) &&
                document.querySelectorAll('#moves button').length===16 };
            window.railRect=rectOf('moves');
            window.paletteOK=dark=>{
                const rgb=s=>s.match(/[0-9]+/g).slice(0,3).map(Number);
                const shade=s=>{const [r,g,b]=rgb(s);return 0.213*r+0.715*g+0.072*b};
                return matchMedia('(prefers-color-scheme:dark)').matches===dark &&
                  [...$t('moves').children,...document.querySelectorAll('#pets button')].every(el=>{
                     const style=getComputedStyle(el);
                     const ink=shade(style.color),paper=shade(style.backgroundColor);
                     return dark ? ink>paper+65 && paper<100 : ink+65<paper && paper>180;
                  });
            };
            """)
            await send("""
            window.startChecks=()=>{
              const side=$t('side'), marks=['x','y','width','height'];
              let max=0,bounds,checks=0,worst='',overflow='',lastTry='';
              function capture(){
                const sheet = [...side.querySelectorAll('article,footer,h2,label,input,button,select,canvas,output,.delay span,#summary span,.pair,.checks')];
                const rects={};
                sheet.forEach((el,i)=>{
                  let id=el.id||[el.parentElement.id,el.tagName,i].join(':');
                  if(el.tagName==='BUTTON' && el.parentElement.id==='pets')id='petButton'+i;
                  const r=el.getBoundingClientRect();
                  if(!r.width || !r.height)return;
                  rects[id]=[r.left,r.top+side.scrollTop,r.width,r.height];
                  if(!overflow && (el.scrollWidth>el.clientWidth+1 || (el.clientHeight>0 && el.scrollHeight>el.clientHeight+3)) && !el.matches('#summaryPet,select,canvas,input,article,footer'))overflow=id+': '+el.scrollWidth+'/'+el.clientWidth+' '+el.scrollHeight+'/'+el.clientHeight;
                  if(el.tagName==='LABEL' || el.tagName==='H2'){
                    const n=[...el.childNodes].find(t=>t.nodeType===3 && t.nodeValue.trim());
                    if(n){const q=document.createRange();q.selectNodeContents(n);const t=q.getBoundingClientRect();
                     if(t.height)rects['text '+id]=[t.left,t.top+side.scrollTop,t.width,t.height];}
                  }
                });
                for(const id of ['stage','rail','prevMoves','moves','nextMoves','movePages','jumpMenu','sections','sectionName','side']){
                  const r=$t(id).getBoundingClientRect();
                  rects[id]=[r.left,r.top,r.width,r.height];
                }
                [...$t('movePages').children].forEach((e,i)=>rects['page '+i]=[e.offsetLeft,e.offsetTop,e.clientWidth,e.clientHeight]);
                [...$t('moves').children].forEach((e,i)=>rects['action '+i]=[e.offsetLeft,e.offsetTop,e.clientWidth,e.clientHeight]);
                return rects;
              }
              bounds=capture();
              window.inspectUI=(where)=>{
                checks++;
                const cur=capture();
                if(Object.keys(cur).length!==Object.keys(bounds).length){max=1000;worst='controls count '+where}
                for(const [k,orig] of Object.entries(bounds)){
                  const now=cur[k];
                  if(!now){max=1000;worst='missing '+k+' '+where;continue}
                  for(let i=0;i<4;i++){
                    const delta=Math.abs(orig[i]-now[i]);
                    if(delta>max){max=delta;worst=k+' '+marks[i]+' '+orig[i]+' to '+now[i]+' '+where}
                  }
                }
                lastTry=where;
              }
              window.resultsUI=()=>({checks,count:Object.keys(bounds).length,max,worst,overflow,lastTry});
            };
            startChecks()
            """,0.04)
            @MainActor func audit(_ name:String) async {
                let value=try? await pane.evaluateJavaScript("inspectUI('"+name+"');JSON.stringify(resultsUI())")
                print("layout",value as? String ?? "ERROR")
                await test(pane,"resultsUI().max===0 && !resultsUI().overflow && geometryOK() && !window.catBootError","选项、文字与动作栏固定 · "+name)
            }
            check(model.config.choice=="black" && model.config.pet.id=="cat" && model.config.size==48,"默认黑色短毛猫 · 100%")
            if args.contains("--desktop-check") {
                guard let d=self.desktop else {check(false,"没有桌面控制器"); exit(1)}
                let ready=await until(seconds:7){d.drawn && d.panel.isVisible && d.onScreen==true}
                check(ready && d.rendererError==nil,"桌面宠物窗口完成绘制并上屏")
                check(d.installedMonitors==2 && d.panel.ignoresMouseEvents,"桌面输入已连接，宠物窗口不阻挡点击")
                let f=d.panel.frame
                if args.contains("--desktop-edges") {
                    guard let host=d.panel.contentView, #available(macOS 14.4, *) else {exit(1)}
                    let meter=PreviewWindowMeter()
                    let dx=min(220,f.width/4), yy=min(208,f.height/3)
                    let rolling=args.contains("--desktop-roll")
                    let offset=rolling ? 0 : dx
                    let region=CGRect(x:f.width/2-offset-110,y:yy-110,width:offset*2+220,height:220)
                    let layerOnly=args.contains("--desktop-layer-only")
                    let drag=args.contains("--desktop-drag")
                    if drag { model.config.dragBall=true }
                    if !layerOnly {
                        do {try await meter.start(d.panel,view:host,crop:args.contains("--desktop-crop") ? region : nil)} catch {
                            print("desktop sample error",error);exit(1)
                        }
                        check(meter.useGlyphRegion(region),"仅采样自检桌面宠物窗口")
                    }
                    if args.contains("--desktop-web-only") {
                        _=try? await d.web.evaluateJavaScript("window.muciBodyHz=0")
                    }
                    // Synthetic samples go only to this controller. The page
                    // records timing, never the user's pointer or other windows.
                    await test(d.web,"""
                    (()=>{
                        const paint=paintCat, log=window.edgeLog={list:[]};
                        paintCat=p=>{
                            const start=performance.now();
                            paint(p);
                            log.list.push([start,performance.now()-start,p.state,ratio,canvas.width,canvas.height]);
                        };
                        return CatRig.coat==='black' && muciDesktop && ratio===devicePixelRatio;
                    })()
                    ""","桌面黑色短毛猫、原生像素比例")
                    let start=CACurrentMediaTime()
                    var firstFrame=0, sampleAt=start
                    var lastImage:CGImage?
                    var changes=0, callbacks=0, pixelChanges=0
                    var lastLink=0.0, lastPose=0.0, linkGap=0.0, poseGap=0.0
                    var previousPixels:CFData?
                    for i in 0..<360 {
                        let elapsed=CACurrentMediaTime()-start
                        if rolling {
                            if i%6==0 {d.move("scroll",0,12,at:NSPoint(x:f.midX,y:f.maxY-yy),leftPressed:false)}
                        } else {
                            d.move(drag && i==0 ? "left" : "",at:NSPoint(x:f.midX+dx*sin(3.2*elapsed),y:f.maxY-yy+16*sin(5*elapsed)),leftPressed:drag)
                        }
                        if i==60 {
                            _=try? await d.web.evaluateJavaScript("edgeLog.list.length=0")
                            firstFrame=d.bodyFrames
                            sampleAt=CACurrentMediaTime()
                            d.onSelfCheckFrame={
                                callbacks+=1
                                let now=CACurrentMediaTime()
                                if lastLink>0 { linkGap=max(linkGap,now-lastLink) }
                                lastLink=now
                                if let img=d.shownBody, img !== lastImage {
                                    if lastPose>0 { poseGap=max(poseGap,now-lastPose) }
                                    lastPose=now
                                    changes+=1;lastImage=img
                                    if let bytes=img.dataProvider?.data {
                                        if previousPixels==nil || !CFEqual(previousPixels,bytes) {pixelChanges+=1}
                                        previousPixels=bytes
                                    }
                                }
                            }
                            if !layerOnly {meter.begin()}
                        }
                        let remaining=Double(i+1)/120-(CACurrentMediaTime()-start)
                        if remaining>0 {await wait(remaining)}
                    }
                    d.onSelfCheckFrame=nil
                    let duration=CACurrentMediaTime()-sampleAt
                    let delivered=Double(d.bodyFrames-firstFrame)/duration
                    print("bodyPresentation",Double(changes)/duration,"link",Double(callbacks)/duration,
                          "bitmapChanges",Double(pixelChanges)/duration,"peak",d.bodyCeiling)
                    print("bodyLayer",delivered,"target",d.bodyTarget,"scale",d.bodyDensity ?? 0)
                    print("desktopGaps linkMs",String(format:"%.2f",linkGap*1000),
                          "poseMs",String(format:"%.2f",poseGap*1000))
                    if !layerOnly {
                        check(meter.finish(rolling ? "桌面原地翻滚" : drag ? "桌面拖球" : "桌面跟随"),"桌面窗口持续更新")
                        await meter.end()
                    }
                    if d.bodyCeiling>60 && !args.contains("--desktop-web-only") {
                        let goal=Double(d.bodyCeiling)
                        check(delivered>=goal*0.85 && Double(changes)/duration>=goal*0.82 && d.bodyDensity==d.panel.backingScaleFactor,"高刷图层提交与原生像素密度")
                        if !drag {check(Double(pixelChanges)/duration>=goal*0.80,"独立身体位图内容实际更新")}
                    }
                    if drag {
                        await test(d.web,"!!held && !!yarn && !ballCanvas.hidden","桌面毛线球与宠物同步拖动")
                        d.move(at:NSPoint(x:f.midX,y:f.maxY-yy),leftPressed:false)
                    }
                    if rolling {await test(d.web,"edgeLog.list.every(p=>p[2]==='roll')","固定位置原地连续翻滚")}
                    let stats=try? await d.web.evaluateJavaScript("""
                    (()=>{
                      const r=edgeLog.list, n=r.length;
                      const costs=r.map(p=>p[1]).sort((a,b)=>a-b);
                      const gap=r.slice(1).map((p,i)=>p[0]-r[i][0]).sort((a,b)=>a-b);
                      return JSON.stringify({n,hz:(n-1)*1000/(r[n-1][0]-r[0][0]),states:[...new Set(r.map(p=>p[2]))],
                        density:[...new Set(r.map(p=>p[3]))],sizes:[...new Set(r.map(p=>p[4]+'x'+p[5]))],
                        p95:gap[Math.floor(.95*gap.length)],max:gap.at(-1),over25:gap.filter(x=>x>25).length,
                        cost95:costs[Math.floor(.95*costs.length)],costMax:costs.at(-1)});
                    })()
                    """)
                    print("desktopTiming",stats as? String ?? "error")
                    await test(d.web,"edgeLog.list.length>50 && edgeLog.list.every(p=>p[3]===devicePixelRatio && p[4]===canvas.width && p[5]===canvas.height)","连续移动未降低桌面像素密度或缩小画布")
                    if args.contains("--desktop-sleep") {
                        d.move(at:NSPoint(x:f.midX,y:f.maxY-yy),leftPressed:false)
                        var anchor:[Double]?
                        for _ in 0..<120 {
                            if let pos=try? await d.web.evaluateJavaScript("cat?.state==='sleep'&&sleepAnchor?[sleepAnchor.a,sleepAnchor.b,sleepAnchor.scale,ratio]:null") as? [Double],pos.count==4 {
                                anchor=pos;break
                            }
                            await wait(0.1)
                        }
                        guard let a=anchor else {check(false,"等待桌面自然入睡与原生睡眠提示");exit(1)}
                        let density=d.panel.backingScaleFactor, factor=a[2]
                        let roi=CGRect(x:a[0]+11*factor,y:a[1]-71*factor,width:34*factor,height:49*factor)
                        let outer=CGRect(x:a[0]-64,y:a[1]-72,width:152,height:128).integral
                        print("desktopSleep",factor,density)
                        let zMeter=PreviewWindowMeter()
                        do {
                            try await zMeter.start(d.panel,view:host,crop:args.contains("--desktop-crop") ? roi.insetBy(dx:-5,dy:-5) : nil)
                            check(zMeter.useGlyphRegion(roi),"定位桌面睡眠提示")
                            zMeter.begin()
                            await wait(1.52)
                            check(zMeter.finish("桌面Z"),"睡眠标记独立更新")
                            await zMeter.end()
                            let own=try await SCShareableContent.currentProcess
                            guard let win=own.windows.first(where:{$0.windowID==CGWindowID(d.panel.windowNumber)}),
                                  let folder=target else {exit(1)}
                            let filter=SCContentFilter(desktopIndependentWindow:win)
                            let cfg=SCStreamConfiguration()
                            cfg.showsCursor=false;cfg.capturesAudio=false;cfg.ignoreShadowsSingleWindow=true
                            cfg.sourceRect=outer;cfg.width=Int(outer.width*density);cfg.height=Int(outer.height*density)
                            for frame in 0..<3 {
                                let image=try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:cfg)
                                let png=NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:])
                                try png?.write(to:folder.appendingPathComponent("sleep-window-\(frame).png"))
                                check(png != nil && (png?.count ?? 0)>500,"自检桌面猫原生像素截取")
                                await wait(0.31)
                            }
                        } catch { print(error); check(false,"读取本进程的桌面猫窗口") }
                        d.move(at:NSPoint(x:f.midX+150,y:f.maxY-yy),leftPressed:false)
                        await wait(0.25)
                        await test(d.web,"!sleepAnchor && cat.state!=='sleep'","唤醒后正确移除桌面 Z")
                    }
                    if let folder=target {
                        for clip in ["walk","sleep","roll"] {
                            let snapshot=try? await d.web.evaluateJavaScript("""
                            (()=>{
                                const pose=CatClips.clips['\(clip)'].pose(.31,-.7);
                                pose.root.yaw-=.7;
                                paintCat({x:360,y:240,hotspot:{x:360,y:240},pose,scale:.64,state:'\(clip)'});
                                return canvas.toDataURL("image/png").split(',')[1];
                            })()
                            """)
                            guard let png=snapshot as? String, let bytes=Data(base64Encoded:png), bytes.count>100 else {
                                check(false,"桌面固定姿势 "+clip); continue
                            }
                            do { try bytes.write(to:folder.appendingPathComponent("desktop-"+clip+".png")) }
                            catch {check(false,"桌面图像保存")}
                        }
                    }
                    fflush(stdout);exit(passed ? 0:1)
                }
                for n in 0..<3 {
                    for i in 0..<24 {
                        let x=f.minX+f.width*(0.13+0.024*Double(i))
                        d.move(at:CGPoint(x:x,y:f.maxY-125),leftPressed:false)
                        await wait(0.009)
                    }
                    await test(d.web,"!!cat && !canvas.hidden && Math.abs(lastMove.x-innerWidth*.682)<2 && Math.abs(lastMove.y-125)<2 && window.devicePixelRatio===ratio && CatRig.coat==='black' && !!reported","桌面跟随移动、原生像素比例与黑猫同步")
                    self.updateBoundary(true)
                    await wait(0.09)
                    check(!d.panel.isVisible && !d.drawn && !d.mark.ready,"指针移入主页时收起桌面宠物")
                    await test(d.web,"!cat && !lastMove","窗口内不再保留桌面跟随目标")
                    if n==1 {
                        model.config.select("siamese")
                        model.config.size=60
                    }
                    self.updateBoundary(false)
                    let back=await until(seconds:3){d.drawn && d.onScreen==true}
                    check(back,"返回桌面重新绘制")
                    if n==1 {
                        await test(d.web,"CatRig.coat==='siamese' && Math.abs(window.muciScale-\(model.config.cursorScale))<0.0001","切换宠物与大小同步到桌面")
                        model.config.select("black")
                        model.config.size=48
                        d.move(at:CGPoint(x:f.midX+100,y:f.maxY-125),leftPressed:false)
                    }
                }
                d.applyExclusion(true)
                check(!d.panel.isVisible,"指定应用暂停")
                d.applyExclusion(false)
                let back=await until{d.drawn && d.onScreen==true}
                check(back,"结束暂停恢复")
                await send("see('systemCard')")
                await test(pane,"$t('desktopFollow').checked && !$t('desktopRow').hidden","桌面跟随开关可见且默认开启")
                await send("tap('desktopFollow')",0.24)
                check(self.desktop == nil && !d.panel.isVisible && !model.desktopEnabled,"关闭跟随后释放桌面窗口")
                await send("tap('desktopFollow')")
                let restarted=await until(seconds:5){self.desktop?.drawn==true && self.desktop?.onScreen==true}
                check(restarted && self.desktop !== d && !d.panel.isVisible,"开关重启后只存在一只桌面宠物")
                self.studio?.close()
                await wait(0.18)
                check(self.studio==nil && self.desktop?.drawn==true && self.desktop?.onScreen==true,"关闭主页仍可在桌面跟随")
                self.openStudio()
                await wait(0.55)
                check(self.studio != nil && self.desktop?.drawn==true && self.desktop?.onScreen==true,"重新打开主页不创建第二个桌面控制器")
                model.desktopEnabled=false
                self.studio?.orderOut(nil)
                exit(passed ? 0:1)
            }
            if args.contains("--tile-check") {
                guard let tile=pane.subviews.compactMap({$0 as? ActionThumbnail}).first,let win=self.studio else {
                    check(false,"未挂载缩略图显示层");exit(1)
                }
                model.showInspector=false
                await wait(0.32)
                model.config.soundEnabled=false
                await send("selectClip(15)",0.45)
                check(!player.showControls && player.action == .roll && player.playback.playing,"点击翻滚直接播放，默认无进度条或工具条")
                check(tile.active==15 && !tile.isHidden && tile.presented>3 && tile.hitTest(.zero)==nil,"选中缩略图与主画面共享同一帧，不拦截点击")
                print("tile",tile.frame,tile.active,tile.presented,"flipped",pane.isFlipped)
                if #available(macOS 14.4,*),args.contains("--window-samples"),!tile.isHidden {
                    let meter=PreviewWindowMeter()
                    do {
                        try await meter.start(win,view:view)
                        await wait(0.32)
                        let peak=FrameClock.target(FrameClock.motion,peak:win.screen?.maximumFramesPerSecond ?? 60,lowPower:ProcessInfo.processInfo.isLowPowerModeEnabled)
                        for id in [15,1,11] {
                            await send("selectClip(\(id))",0.32)
                            for (label,area) in [("主画面",view as NSView),("缩略图",tile as NSView)] {
                                guard meter.selectView(area,window:win) else { check(false,"取样区域缺失"); continue }
                                let start=ProcessInfo.processInfo.systemUptime,b=tile.presented,a=view.sprites.presented
                                meter.begin()
                                await wait(1.08)
                                let seconds=ProcessInfo.processInfo.systemUptime-start
                                let ok=meter.finish("\(id)"+label,minimumHz:id == 11 ? 0:Double(min(peak,60))*0.94)
                                let delivered=tile.presented-b
                                print("paired",id,label,"shared",delivered,"stage",view.sprites.presented-a,"fps",Double(delivered)/seconds)
                                check(delivered == view.sprites.presented-a && delivered>0 && tile.active==id && ok,"同次提交，核对窗口实际变化 · "+label)
                            }
                        }
                    } catch { check(false,error.localizedDescription) }
                    await meter.end()
                }
                await send("selectClip(15)",0.3)
                await saveStudio("主画面和缩略图")
                await send("tap('nextMoves')",0.48)
                check(tile.isHidden,"切换分页无残留缩略图")
                await send("tap('prevMoves')",0.49)
                check(tile.active==15 && !tile.isHidden,"回到原页恢复同步")
                model.showInspector=true
                await wait(0.37)
                check(tile.active==15 && !tile.isHidden && tile.frame.width>12,"切换侧栏后保持缩略图同步")
                await saveStudio("侧栏展开同步")
                var all=true
                for a in CatAction.railOrder {
                    await send("selectClip(\(a.id))",0.12)
                    let matched=await until(seconds:1){tile.active==a.id && !tile.isHidden}
                    if !matched {print("missing",a.id);all=false}
                }
                check(all,"全部 16 个动作可同步显示")
                player.step(-1)
                await wait(0.19)
                check(tile.isHidden && player.playback.playing==false,"逐帧查看交回静态缩略图")
                player.setPlaying(true)
                await wait(0.18)
                check(!tile.isHidden && tile.active==player.action?.id,"继续播放重新同步")
                view.reset()
                await wait(0.12)
                check(tile.isHidden && player.action==nil,"恢复试玩后清理缩略图")
                self.studio?.orderOut(nil)
                exit(passed ? 0:1)
            }
            if args.contains("--cadence") {
                let offline=PreviewGeometry.offline
                let peak = self.studio?.screen?.maximumFramesPerSecond ?? 60
                let saving=ProcessInfo.processInfo.isLowPowerModeEnabled
                let target=FrameClock.target(FrameClock.motion,peak:peak,lowPower:saving)
                print("clock",offline ? "OFFSCREEN TIMER":"VISIBLE DISPLAY LINK","peak",peak,"target",target,"powerSaving",saving)
                guard offline || self.studio?.occlusionState.contains(.visible)==true else {
                    print("screen unavailable");exit(2)
                }
                check(FrameClock.target(FrameClock.motion,peak:60,lowPower:false)==60 &&
                      FrameClock.target(FrameClock.motion,peak:90,lowPower:false)==90 &&
                      FrameClock.target(FrameClock.motion,peak:144,lowPower:false)==144 &&
                      FrameClock.target(FrameClock.motion,peak:120,lowPower:true)==60 &&
                      FrameClock.target(15,peak:120,lowPower:false)==15,"刷新率上限和低电量策略")
                @MainActor func evalPage(_ js:String) async -> String {
                    do {return try await screen.evaluateJavaScript("(()=>{"+js+"})()") as? String ?? ""}
                    catch {check(false,error.localizedDescription); return "invalid"}
                }
                model.config.soundEnabled=false
                if args.contains("--orange"){ model.config.select("orange") }
                if args.contains("--system-roll"){model.config.fullRoll=nil}
                if args.contains("--full-roll"){model.config.fullRoll=true}
                if args.contains("--with-guides"){
                    model.showGuides=true;model.guideOptions.details=args.contains("--with-data")
                }
                if args.contains("--max-size"){model.config.size=105}
                print("reduce-motion",NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,"full-roll",model.config.fullRoll == true)
                await wait(0.13)
                _ = await evalPage("""
                const rawPaint=paintCat,rawYarn=drawYarn;
                let start=0;
                const log=window.motionAudit={poses:[],since:0,refresh:[],watch:false};
                paintCat=function(p){start=performance.now();rawPaint(p)};
                drawYarn=function(p,dt,now){
                    rawYarn(p,dt,now);
                    if(log.poses.length<2000) log.poses.push([start,performance.now()-start,p.state,p.pose.root.pitch,p.pose.fx?.zzz||0]);
                    if(log.rest && p.state==='sleep' && !log.box) {
                        const h=CatRig.project(CatRig.solve(p.pose).head), s=p.scale;
                        log.box=[p.x+(h.x+10)*s,p.y+(h.y-58)*s,34*s,32*s];
                    }
                };
                log.restart=(watch=false)=>{
                    log.poses=[];log.refresh=[];log.since=performance.now();log.backups=muciPlay.backupCount;
                    const id=log.since;
                    log.watch=watch;
                    if(watch) requestAnimationFrame(function record(t){
                        if(log.watch && log.since===id){log.refresh.push(t);requestAnimationFrame(record)}
                    });
                };
                log.summary=()=>{
                    log.watch=false;
                    const rows=log.poses, stamps=rows.map(r=>r[0]);
                    const gaps=stamps.slice(1).map((v,i)=>v-stamps[i]).sort((a,b)=>a-b);
                    const costs=rows.map(r=>r[1]).sort((a,b)=>a-b);
                    const hz=a=>a.length<2?0:+(1000*(a.length-1)/(a[a.length-1]-a[0])).toFixed(2);
                    return JSON.stringify({n:rows.length,drawHz:hz(stamps),rafHz:hz(log.refresh),
                        firstMs:stamps.length?stamps[0]-log.since:null,
                        p95Ms:gaps[Math.floor(gaps.length*.95)],maxMs:gaps.at(-1),
                        over12:gaps.filter(g=>g>12.5).length,
                        over25:gaps.filter(g=>g>25).length,cost95:costs[Math.floor(costs.length*.95)],
                        maxCost:costs.at(-1),sub5:gaps.filter(g=>g<5).length,backups:muciPlay.backupCount-log.backups,
                        rollAngles:new Set(rows.filter(r=>r[2]==='roll').map(r=>Math.round(r[3]*10000))).size,
                        states:[...new Set(rows.map(r=>r[2]))]});
                };
                """)
                var sampler:AnyObject?
                if !offline && args.contains("--window-samples") {
                    if #available(macOS 14.4, *), let win=self.studio {
                        let meter=PreviewWindowMeter()
                        do { try await meter.start(win,view:view); sampler=meter; await wait(0.3) }
                        catch {check(false,"应用窗口取样不可用 "+error.localizedDescription)}
                    } else { check(false,"应用窗口取样需 macOS 14.4 或更高系统") }
                }
                var sourceTimes=[Double](), layerTimes=[Double]()
                view.sprites.sample={layerTimes.append($0)}
                defer {view.sprites.sample=nil}
                view.auditCallback={sourceTimes.append($0)}
                defer {view.auditCallback=nil}
                var lastSkips=view.skippedPulses
                @MainActor func begin(active:Bool=true) async {
                    lastSkips=view.skippedPulses
                    layerTimes.removeAll(keepingCapacity:true)
                    sourceTimes.removeAll(keepingCapacity:true)
                    if #available(macOS 14.4, *),active { (sampler as? PreviewWindowMeter)?.begin() }
                    _ = await evalPage("motionAudit.restart(\(active && !offline))")
                }
                @MainActor func record(_ name:String, _ expected:Int) async {
                    let stats=await evalPage("return motionAudit.summary()")
                    if #available(macOS 14.4, *),let meter=sampler as? PreviewWindowMeter,
                       expected==FrameClock.motion && name != "唤醒" {
                        check(meter.finish(name),"应用窗口取得有效变化 · "+name)
                    }
                    let sourceGaps=zip(sourceTimes.dropFirst(),sourceTimes).map{1000*($0-$1)}
                    if let a=layerTimes.first,let b=layerTimes.last,b>a {
                        let gaps=zip(layerTimes.dropFirst(),layerTimes).map{1000*($0-$1)}.sorted()
                        let speed=Double(layerTimes.count-1)/(b-a)
                        let ceiling=Double(min(target,expected))
                        print("layers",name,"fps",String(format:"%.1f",speed),"max",String(format:"%.1f",gaps.max() ?? 0))
                        check(speed>=ceiling*0.93 && gaps[gaps.count*95/100]<=1500/ceiling,"原生合成节奏 · "+name)
                    }
                    print("source",name,"maxMs",String(format:"%.2f",sourceGaps.max() ?? 0))
                    print("meter",name,"rate",view.effectiveRate,"skips",view.skippedPulses-lastSkips,stats)
                    let details=try? JSONSerialization.jsonObject(with:Data(stats.utf8)) as? [String:Any]
                    let measured=details?["drawHz"] as? Double ?? 0
                    let demand=min(expected,target)
                    let live=offline || self.studio?.occlusionState.contains(.visible)==true
                    let p95=details?["p95Ms"] as? Double ?? .infinity
                    let longest=details?["maxMs"] as? Double ?? .infinity
                    check(live && p95<=1500/Double(demand) && longest<=3000/Double(demand) &&
                          view.sceneRate==expected && measured>=Double(demand)*0.93 &&
                          measured<=Double(demand)*1.08,"目标档位与实际绘制 · "+name)
                }
                if args.contains("--quality") {
                    let baseline = args.contains("--before")
                    let backing = view.window?.backingScaleFactor ?? 0
                    var scales=[CGFloat]()
                    view.sprites.sample={ _ in
                        if let r=view.sprites.displayScale {scales.append(r)}
                    }
                    func verify(_ label:String) {
                        let lo=scales.min() ?? 0, hi=scales.max() ?? 0
                        print("pixelDensity",label,"count",scales.count,"layer",lo,hi,"display",backing)
                        check(scales.count>1 && (baseline || (abs(lo-backing)<0.001 && abs(hi-backing)<0.001)),label+" · 检查原生显示比例")
                        scales.removeAll(keepingCapacity:true)
                    }
                    view.reset()
                    view.run(.move)
                    await wait(0.9)
                    verify("连续移动")
                    view.run(.stretch)
                    await wait(0.74)
                    verify("拖动毛线球")
                    view.reset()
                    await wait(0.16)
                    scales.removeAll()
                    for _ in 0..<20 {
                        _ = await evalPage("muciPlay.scroll(innerWidth/2,innerHeight/2,0,10)")
                        await wait(0.04)
                    }
                    verify("滚动翻滚")
                    print("roll",await evalPage("return String(new Set(motionAudit.poses.filter(p=>p[2]==='roll').map(p=>p[3])).size)"))
                    view.reset()
                    let sit=await until(seconds:4){view.displayedStatus.action == .sit}
                    check(sit,"自然坐下")
                    await wait(0.66)
                    verify("坐下")
                    // Use a stable underlying scene, so its own natural
                    // descent cannot put the paused frame back in motion.
                    let settled=await until(seconds:6){view.sceneRate==15}
                    check(settled,"自然休息完成后再比较两档")
                    scales.removeAll()
                    // Match a single exact walking pose across the switch.
                    // Hold only the clip phase here, not the display clock.
                    _=await evalPage("""
                    window.clipStill=playing=>muciPlay.showPreview({
                       action:1,elapsed:0,rate:0,endHold:0,direction:5,playing
                    });
                    window.matchPixels=copy=>{
                        const buf=new Uint32Array(ctx.getImageData(0,0,canvas.width,canvas.height).data.buffer);
                        let mismatch=0;
                        if(copy)window.referencePose=buf;
                        if(buf.length!==referencePose.length)return 'different-size';
                        for(let j=0;j<buf.length;j++)if(buf[j]!==referencePose[j])mismatch++;
                        return String(mismatch)
                    };
                    clipStill(true);
                    """)
                    await wait(0.32)
                    let motion=await evalPage("matchPixels(true);return JSON.stringify([ratio,devicePixelRatio,canvas.width,canvas.height])")
                    print("walking",motion)
                    check(view.sceneRate==FrameClock.motion,"同一走路姿势 · 互动档")
                    await saveStudio("走路互动档")
                    _=await evalPage("clipStill(false)")
                    _=await until(seconds:3){view.sceneRate==15 || view.sceneRate==30}
                    await wait(0.20)
                    let still=await evalPage("return JSON.stringify([ratio,devicePixelRatio,canvas.width,canvas.height])")
                    let diff=await evalPage("return matchPixels(false)")
                    print("rest",still,"changedPixels",diff)
                    check(view.sceneRate==30 || view.sceneRate==15,"同一走路姿势 · 静止档")
                    if baseline {check(motion != still && diff=="different-size","对照版复现运动降采样")}
                    else {check(motion==still && diff=="0","切换档位不重采样，走路姿势逐像素一致")}
                    verify("回放与暂停")
                    await saveStudio("走路静止档")
                    if !baseline {
                        _=await evalPage("muciPlay.showPreview({action:15,elapsed:0.11,rate:0,endHold:0,direction:5,playing:true})")
                        await wait(0.21)
                        await saveStudio("翻滚原生画质")
                        verify("翻滚回放")
                    }
                    self.studio?.orderOut(nil);fflush(stdout);exit(passed ? 0:1)
                }
                if args.contains("--rest-study") {
                    let baseline=args.contains("--before")
                    let threshold=baseline ? 0 : Double(target)*0.90
                    _ = await evalPage("motionAudit.rest=true; motionAudit.restart()")
                    view.reset()
                    let lying=await until(seconds:5){view.displayedStatus.action == .lie}
                    check(lying,"实际自然进入趴下")
                    if #available(macOS 14.4, *),let meter=sampler as? PreviewWindowMeter {meter.begin()}
                    let settled=await until(seconds:4){view.displayedStatus.action == .sleep}
                    check(settled,"自然趴下结束进入睡眠")
                    if #available(macOS 14.4, *),let meter=sampler as? PreviewWindowMeter {
                        check(meter.finish("自然趴下",minimumHz:threshold),"趴下时窗口持续变化")
                    }
                    let result=await evalPage("""
                    const rows=motionAudit.poses.filter(p=>p[2]==='lieDown');
                    const gaps=rows.slice(1).map((r,i)=>r[0]-rows[i][0]).sort((a,b)=>a-b);
                    const firstZ=rows.filter(p=>p[4]>.01);
                    return JSON.stringify({frames:rows.length,span:rows.at(-1)[0]-rows[0][0],
                      p95:gaps[Math.floor(gaps.length*.95)],max:gaps.at(-1),over25:gaps.filter(g=>g>25).length,
                      firstZ:firstZ.length,box:motionAudit.box});
                    """)
                    print("lieDown",result)
                    let analysis=(try? JSONSerialization.jsonObject(with:Data(result.utf8))) as? [String:Any]
                    if !baseline {
                        let p95=analysis?["p95"] as? Double ?? 999
                        let n=analysis?["firstZ"] as? Int ?? 0
                        let count=analysis?["frames"] as? Int ?? 0
                        check(p95 < 1500/Double(target) && count>Int(1.32*Double(target)) && n>=max(2,target/10),"完成整段高刷趴下与首组 Z 淡入")
                    }
                    let sleeping=await until(seconds:2){view.sceneRate==15}
                    check(sleeping,"身体睡稳后回到省电档")
                    await wait(0.12)
                    if !baseline { check(view.sprites.animatingSleep,"睡眠图层独立运行") }
                    if #available(macOS 14.4, *),let meter=sampler as? PreviewWindowMeter {
                        if let b=analysis?["box"] as? [Double],b.count==4,
                           meter.useGlyphRegion(CGRect(x:b[0],y:b[1],width:b[2],height:b[3])){
                            meter.begin()
                            await wait(1.56)
                            check(meter.finish("Z区域",minimumHz:threshold),"仅睡眠字样区域可见更新")
                        } else {check(false,"定位睡眠字样的取样区域")}
                        await meter.end()
                    }
                    await saveStudio("睡眠标记")
                    _ = await evalPage("muciPlay.move(innerWidth*.7,innerHeight*.5)")
                    await wait(0.26)
                    check(!view.sprites.animatingSleep && view.displayedStatus.action != .sleep,"唤醒没有遗留的睡眠字样")
                    self.studio?.orderOut(nil);fflush(stdout);exit(passed ? 0:1)
                }
                if args.contains("--compare-layers") {
                    for mode in ["无标注","仅骨骼","带轨迹","含详细数据","关闭标注"] {
                        view.reset()
                        model.showGuides=(mode != "无标注" && mode != "关闭标注")
                        model.guideOptions.path=mode != "仅骨骼"
                        model.guideOptions.targets=model.guideOptions.path
                        model.guideOptions.details=mode=="含详细数据"
                        await wait(0.2)
                        view.run(.move);await wait(0.14)
                        await begin();await wait(1.36);await record(mode,FrameClock.motion)
                    }
                    if #available(macOS 14.4, *),let meter=sampler as? PreviewWindowMeter {await meter.end()}
                    self.studio?.orderOut(nil);fflush(stdout);exit(passed ? 0:1)
                }
                view.run(.move)
                await wait(0.14)
                await begin()
                await wait(1.4)
                await record("移动",FrameClock.motion)
                view.run(.stretch)
                await wait(0.09)
                await begin()
                await wait(0.94)
                await record("拖球",FrameClock.motion)
                view.reset()
                await wait(0.15)
                _ = await evalPage("muciPlay.scroll(innerWidth/2,innerHeight/2,0,9)")
                await wait(0.12)
                await begin()
                for i in 0..<36 {
                    _ = await evalPage("muciPlay.scroll(innerWidth/2,innerHeight/2,0,\((i/9)%2==0 ? 10:-10))")
                    await wait(0.038)
                }
                await record("翻滚",FrameClock.motion)
                await test(screen,"motionAudit.poses.some(p=>p[2]==='roll')","实际进入翻滚")
                if model.config.fullRoll == true {
                    await test(screen,"new Set(motionAudit.poses.filter(p=>p[2]==='roll').map(p=>p[3])).size>32","完整翻滚保持连续的角度变化")
                }
                // Leave room for an uninterrupted idle sample. Then restore
                // default timing and verify the complete sit-to-sleep cycle.
                let restDelay=model.config.rest
                model.config.rest=2
                await wait(0.1)
                view.reset()
                await wait(0.72)
                await begin(active:false)
                await wait(0.72)
                await record("静止",30)
                await test(screen,"motionAudit.poses.every(p=>p[2]==='idle')","静止采样不包含姿势过渡")
                model.config.rest=restDelay
                await wait(0.09)
                view.reset()
                await begin(active:false)
                let sleeping=await until(seconds:6){view.sceneRate==15}
                check(sleeping,"睡眠切换低频")
                await test(screen,"['sit','lieDown','sleep'].every(s=>motionAudit.poses.some(p=>p[2]===s))","坐下、趴下、睡着过渡均已绘制")
                await wait(0.18)
                await begin(active:false)
                await wait(1.26)
                await record("睡眠",15)
                await test(screen,"motionAudit.poses.every(p=>p[2]==='sleep')","睡眠动作稳定")
                lastSkips=view.skippedPulses
                layerTimes.removeAll(keepingCapacity:true)
                sourceTimes.removeAll(keepingCapacity:true)
                _ = await evalPage("motionAudit.restart();muciPlay.move(innerWidth*.75,innerHeight*.30)")
                await wait(0.34)
                await record("唤醒",FrameClock.motion)
                await test(screen,"motionAudit.poses.length>0 && motionAudit.poses[0][0]-motionAudit.since<20 && motionAudit.poses.some(p=>p[2]!=='sleep')","唤醒不等待睡眠定时器")
                if args.contains("--all-pets") {
                    var roster=Array(PetModel.all.enumerated())
                    if args.contains("--reverse-order") { roster.reverse() }
                    for (i,pet) in roster {
                        await send("$t('groups').children[\(i/3)].click();$t('pets').children[\(i%3)].click()",0.14)
                        check(model.config.pet.id == pet.id,"切换 "+pet.id)
                        view.run(.move)
                        await wait(0.13)
                        await begin()
                        await wait(0.73)
                        await record("移动-"+pet.id,FrameClock.motion)
                        await test(screen,"motionAudit.poses.some(s=>s[2]==='walk'||s[2]==='run') && !window.catBootError","运动姿势 "+pet.id)
                        view.reset()
                    }
                    await send("$t('groups').children[0].click();$t('pets').children[2].click()",0.16)
                }
                view.reset()
                await send("selectClip(2)",0.23)
                await begin()
                await wait(1.3)
                await record("动作回放",FrameClock.motion)
                if #available(macOS 14.4, *),let meter=sampler as? PreviewWindowMeter {await meter.end()}
                await audit("动态刷新")
                view.covered=true
                await wait(0.19)
                await begin(active:false)
                await wait(0.3)
                await test(screen,"sceneSuspended && motionAudit.poses.length===0","后台页停止绘制")
                view.covered=false
                await wait(0.23)
                await test(screen,"!sceneSuspended && motionAudit.poses.length>0 && !window.catBootError","重新显示后继续绘制")
                if !args.contains("--web-only"){check(view.sprites.presented>80 && !view.sprites.failed,"原生图层持续合成且未切回网页")}
                print("offscreen",offline,"missed-pulses",view.skippedPulses)
                fflush(stdout); self.studio?.orderOut(nil)
                exit(passed ? 0:1)
            }

            if args.contains("--pulse") {
                func time() -> Double { ProcessInfo.processInfo.systemUptime * 1000 }
                @MainActor func value(_ w:CursorWeb,_ expr:String) async -> String {
                    do {return try await w.evaluateJavaScript("JSON.stringify("+expr+")") as? String ?? "nil"}
                    catch {print("failed",error.localizedDescription);return "nil"}
                }
                var pageTimes=[Double](), inPlace=0
                print("mode",PreviewGeometry.offline ? "offscreen":"display","window",self.studio?.occlusionState.contains(.visible) as Any)
                await send("""
                window.changeCost=[],window.playCost=[],window.reverts=0,window.dragKey=null,window.intended=null;
                for(const [cmd,buf] of [['configure',changeCost],['playback',playCost]]){
                    const orig=muciClassic[cmd];muciClassic[cmd]=function(...args){
                        const start=performance.now();
                        orig(...args);
                        buf.push(performance.now()-start);
                        if(cmd==='configure' && dragKey && $t(dragKey).value!==intended) {
                            reverts++;
                            window.lastRevert=[dragKey,$t(dragKey).value,intended,args[0].rangeRevision];
                        }
                    };
                }
                window.st=(a)=>{let d=a.slice().sort((a,b)=>a-b);return {n:d.length,p50:d[Math.floor(d.length*.5)],p95:d[Math.floor(d.length*.95)],max:d[d.length-1]}};
                const clips=window.benchButtons=Array.from($t("moves").children);
                window.roll=(key,i)=>{
                    const e=$t(key);
                    if(!i) e.dispatchEvent(new Event("pointerdown"));
                    e.value=Number(e.min)+(e.max-e.min)*(i+1)/30;
                    dragKey=key;intended=e.value;
                    e.dispatchEvent(new Event("input"));
                    if(i===29){e.dispatchEvent(new Event("change"));e.dispatchEvent(new Event("pointerup"))}
                    inspectUI("drag "+key);
                }
                """)
                if !PreviewGeometry.offline {
                    guard self.studio?.occlusionState.contains(.visible)==true else {print("window occluded");exit(2)}
                    for page in [screen,pane] {
                        _ = try? await page.evaluateJavaScript("""
                        window.pulseFrames=[];window.pulseActive=true;
                        requestAnimationFrame(function collect(t){
                            if(pulseActive){pulseFrames.push(t);requestAnimationFrame(collect)}
                        });
                        """)
                    }
                }
                await send("tap('resetScene');selectClip(1)")
                player.setPlaying(false)
                for i in 0..<120 {
                    player.scrub(player.playback.duration * Double(i%40)/39)
                    await wait(0.008)
                }
                await wait(0.2)
                let stats=await value(pane,"st(playCost)")
                print("play/seek ms",stats);fflush(stdout)
                await send("tap('resetScene')")
                for id in ["size","distance","speed","sensitivity","volume","rest"] {
                    for n in 0..<30 { await send("roll('\(id)',\(n))",0.006) }
                    await wait(0.08)
                    await test(pane,"$t(dragKey).value===intended","滑块最终数值正确 "+id)
                    await send("dragKey=null",0.01)
                }
                print("configure ms",await value(pane,"st(changeCost)"),"out-of-order",await value(pane,"reverts"))
                print("last-revert",await value(pane,"window.lastRevert||null"))
                await test(pane,"reverts===0 && playCost.length>0","连续拖动期间未回弹且收到了播放指令")
                await audit("连续拖动")
                if !PreviewGeometry.offline {
                    for page in [screen,pane] {
                        let times=(try? await page.evaluateJavaScript("pulseActive=false;pulseFrames")) as? [NSNumber] ?? []
                        let intervals=zip(times,times.dropFirst()).map { $1.doubleValue - $0.doubleValue }.sorted()
                        if intervals.count>0 {
                            print("rAF",page.extra,"n",intervals.count,"median",intervals[intervals.count/2],"p95",intervals[intervals.count*95/100],"max",intervals.last!,"over50",intervals.filter{$0>50}.count)
                        }
                        check(intervals.count>30 && self.studio?.occlusionState.contains(.visible)==true,"可见窗口连续接收刷新回调")
                    }
                }
                await send("tap('resetInteraction');tap('amount');see('followCard');selectClip(3)")
                let expectedScroll=model.lastOffset
                var returned=0
                for pass in 0..<12 {
                    let home=pass%2==1
                    let before=time()
                    model.showGuides = !home
                    self.studio?.contentView?.layoutSubtreeIfNeeded()
                    var ok=false
                    while time()-before<2400 {
                        if let scene=child(self.studio?.contentView,LabCanvas.self),
                           scene.isDisplaying,
                           let live=child(scene,CursorWeb.self,matching:{$0.extra=="play"}),live.isReady {
                            let canvasOK=await value(live,"!!cat && !sceneSuspended && reported && !!yarn && (muciPlay.showingGuides===\(!home))")
                            if canvasOK=="true" {
                                if home, let right=child(self.studio?.contentView,CursorWeb.self,matching:{$0.extra=="classic"}),right.isReady {
                                    let offset=await value(right,"document.getElementById('side')?.scrollTop")
                                    if let y=Double(offset),abs(y-expectedScroll)<1 {
                                        if right===pane {inPlace+=1}
                                        if scene.player.action == .sit {returned+=1}
                                        ok=true
                                    }
                                } else if !home {ok=true}
                            }
                        }
                        if ok{break}
                        await wait(0.003)
                    }
                    pageTimes.append(time()-before)
                    print("page",pass,home ? "home":"mechanism",ok ? "ready":"timeout",Int(time()-before));fflush(stdout)
                    if !ok{passed=false}
                    await wait(0.15)
                }
                print("views reused",inPlace,"returned to active clip",returned,"ms",pageTimes.map(Int.init))
                check(inPlace==6 && returned==6 && player.playback.playing,"反复开关动作原理后保留当前回放、设置位置和宠物")
                player.setPlaying(false)
                player.scrub(0.4)
                await wait(0.12)
                let stopped=player.position
                model.showGuides=true
                await wait(0.18)
                await test(screen,"!sceneSuspended && muciPlay.showingGuides && !!yarn","开启原理时继续绘制当前场景")
                model.showGuides=false
                await wait(0.18)
                check(!player.playback.playing && player.action == .sit && abs(player.position-stopped)<0.001,"手动暂停的动作返回后仍在原位置")
                await send("""
                window.scanned=new Set();
                window.scanPage=()=>{
                    const track=$t('moves'), r=track.getBoundingClientRect();
                    let items=0;
                    for(let i=0;i<benchButtons.length;i++){
                       const b=benchButtons[i],box=b.getBoundingClientRect(),x=box.left+box.width/2;
                       if(x<r.left || x>r.right)continue;
                       const c=b.querySelector('canvas');
                       if(!c || !c.width || !c.height) return false;
                       const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
                       if(!pixels.some((v,j)=>j%4===3 && v>120))return false;
                       scanned.add(i);items++;
                    }
                    return items===4||items===6;
                };
                tap('prevMoves')
                """,0.3)
                for compact in [false,true] {
                    if compact {
                        self.studio?.setContentSize(NSSize(width:830,height:619))
                        await wait(0.28)
                    }
                    await send("scanned.clear()",0.03)
                    for n in 0..<(compact ? 4:3) {
                        if n>0 {await send("tap('nextMoves')",0.42)}
                        await test(pane,"scanPage() && pageOK(\(n),\(compact ? 4:3))","缩略图实际绘制及页码 · \(compact ? 4:6) 列第 \(n+1) 页")
                    }
                    print("seen",await value(pane,"[...scanned]"))
                    await test(pane,"scanned.size===16 && $t('nextMoves').disabled","全部动作翻页可见")
                    for _ in 0..<(compact ? 3:2) {await send("tap('prevMoves')",0.4)}
                    await test(pane,"scanPage() && $t('prevMoves').disabled","返回首组无空白")
                    let pages=compact ? 4:3
                    await send("for(let i=0;i<12;++i)$t('movePages').children[i%\(pages)].click();$t('movePages').children[0].click()",0.38)
                    await test(pane,"scanPage() && pageOK(0,\(pages)) && $t('moves').scrollLeft<1","快速连续切换分页无空白或错页")
                    await send("$t('movePages').children[\(pages-1)].click()",0.28)
                    await test(pane,"scanPage() && pageOK(\(pages-1),\(pages)) && $t('nextMoves').disabled","点页码直达末组且无空白")
                    await send("$t('movePages').children[0].click()",0.24)
                    await test(pane,"scanPage() && pageOK(0,\(pages)) && $t('prevMoves').disabled","点页码返回第一组")
                }
                fflush(stdout)
                self.studio?.orderOut(nil)
                exit(passed ? 0:1)
            }
            let base=view.frame
            await test(pane,"geometryOK() && $t('side').scrollTop===0 && !$t('classic').textContent.includes('试玩')","无模式字样，右侧可独立滚动，16 个动作可用")
            await test(screen,"!!yarn && !ballCanvas.hidden && !window.catBootError","直接进入自由桌面")
            if args.contains("--sweep") {
                screen.send("""
                (()=>{const orig=drawYarn;window.samples=[];
                  drawYarn=function(p,d,n){if(samples.length<240)samples.push([p.x,p.y,p.scale]);orig(p,d,n)};
                  window.motionStats=()=>{const span=i=>Math.max(...samples.map(s=>s[i]))-Math.min(...samples.map(s=>s[i]));
                  return {n:samples.length,x:span(0),y:span(1),scale:span(2)}};})()
                """)
                await wait(0.12)
                for value in [49,52,58,64,56,43,35,39,47,48] {
                    await send("slide('size',\(value));inspectUI('size-drag')",0.045)
                }
                await wait(0.18)
                let stats=try? await screen.evaluateJavaScript("JSON.stringify(motionStats())")
                print("anchor",stats as? String ?? "?")
                await test(screen,"motionStats().n>6 && motionStats().scale>0 && motionStats().x<=0.5 && motionStats().y<=0.5","连续调整大小时宠物位置保持稳定")
            }
            await test(screen, "reported && !sceneSuspended && canvas.width>0 && yarn && !ballCanvas.hidden","宠物与毛线球已绘制")
            await test(pane, "fixedMenu() && $t('playbackOptions').tagName==='ARTICLE' && ['resetScene','playAll','direction','immersive','controls'].every(i=>$t('playbackOptions').contains($t(i))) && ['volume','meow','purr','audio','mark'].every(i=>$t('cursorCard').contains($t(i)))","画面与播放独立成组，原有光标与音效项目齐全")
            let inspectorBounds = try? await pane.evaluateJavaScript("""
                JSON.stringify([innerHeight,...['petCard','cursorCard','playbackOptions'].map(id=>$t(id).getBoundingClientRect().bottom)])
                """)
            print("Inspector height and first three card edges", inspectorBounds as? String ?? "unavailable")
            await test(pane,"$t('playbackOptions').getBoundingClientRect().bottom<innerHeight+1","标准窗口能完整显示宠物、光标与音效、画面与播放")
            await test(pane,"here('petCard') && pageOK(0,3) && !$t('volume').disabled","首屏目录与六列分页")
            await saveStudio("设置复测")
            if let demo=view.volumeDemo {
                let fixed = view.frame, anchor = demo.frame.origin
                let beforeVolume = model.config.volume
                let beforeAudio = model.config.soundEnabled
                check(beforeVolume == 0.5,"音效默认音量为 50%")
                await test(pane,"Number($t('volume').value)===0.5 && $t('volumeOut').value==='50%'","光标与音效的滑块与百分比均为 50%")
                @MainActor func hits(_ child:NSView) -> Bool {
                    let point=child.convert(NSPoint(x:child.bounds.midX,y:child.bounds.midY),to:view.superview)
                    guard let hit=view.hitTest(point) else { print("unhandled",point);return false }
                    print("hit",type(of:child),type(of:hit),hit.isDescendant(of:child))
                    return hit === child || hit.isDescendant(of:child)
                }
                check(!demo.expanded && demo.slider.isHidden && demo.frame.width==36 && hits(demo.button),"主页音量演示仅显示可点击的扬声器")
                demo.button.performClick(nil)
                await wait(0.15)
                let openSize=demo.frame.size
                check(demo.expanded && !demo.slider.isHidden && demo.slider.integerValue==50,"音量键演示初始为 50%")
                check(hits(demo.slider),"点击模拟音量轨道能命中滑块")
                check(demo.frame.origin==anchor && view.bounds.contains(demo.frame) && view.frame==fixed,"图标原地展开，不改变试玩画布")
                await saveStudio("展开音量演示")
                var good=true
                for value in [0,1,27,50,54,99,100,73] {
                    demo.slider.integerValue=value
                    let sent=demo.slider.sendAction(demo.slider.action,to:demo.slider.target)
                    good = good && sent && demo.slider.integerValue==value &&
                        demo.frame.size==openSize && demo.frame.origin==anchor && view.frame==fixed
                }
                check(good && model.config.volume==beforeVolume && model.config.soundEnabled==beforeAudio,"拖动模拟音量不改变音效设置及画布位置")
                demo.button.performClick(nil)
                await wait(0.08)
                check(!demo.expanded && demo.slider.isHidden && hits(demo.button),"再次点击收起模拟音量")
                demo.button.performClick(nil)
                check(demo.expanded && demo.slider.integerValue==73,"展开后保留上次模拟值")
                view.reset()
                await wait(0.12)
                check(!demo.expanded && demo.slider.integerValue==50 && view.frame==fixed,"重置场景恢复 50% 模拟音量并收起图标")
                if args.contains("--volume-check") { self.studio?.orderOut(nil); exit(passed ? 0:1) }
            } else {check(false,"音量演示已挂载")}
            await send("see('playbackOptions')")
            await test(pane,"atTarget('playbackOptions') && fixedMenu()","目录直达画面与播放，标题未被遮住")
            await send("$t('mark').children[1].click(); selectClip(2)")
            await wait(0.12)
            await saveStudio("画面与播放")
            await send("$t('mark').children[0].click();see('petCard')")
            await send("tap('resetScene');tap('playAll')")
            await send("inspectUI('controls open')",0.06)
            check(player.playback.playing && !player.showControls,"默认播放不弹出工具条")
            await send("tap('controls');tap('immersive');$t('direction').value='2';$t('direction').dispatchEvent(new Event('change'));")
            check(player.showControls && player.direction == 2,"按需打开播放控制与调整方向")
            await test(pane,"$t('immersive').checked && $t('controls').checked","隐藏指针和控制条状态同步")
            await send("tap('immersive');selectClip(1)")
            check(player.action == .walk && player.showControls && player.playback.playing,"动作缩略图仍直接播放")
            await wait(0.23)
            await saveStudio("动作播放")
            player.step(1)
            check(!player.playback.playing && player.showControls,"逐帧时控制条保留")
            await send("tap('resetScene')")
            check(!player.showControls && player.action==nil && !player.playback.playing,"复位停止动作并收起播放条")
            screen.send("if(yarn){let p=yarn.center();muciPlay.down(p.x,p.y,'yarn');muciPlay.move(p.x+10,p.y-6,true);muciPlay.up(p.x+10,p.y-6)}")
            await wait(0.13)
            await test(screen,"!!yarn && !held && !window.catBootError","毛线球可拖动和释放")
            check(model.config.choice=="black" && !model.config.outlineBlack && !model.config.stripe(for:"black").on,"黑色短毛猫的默认条纹与描边关闭")
            await test(pane,"!$t('stripeOn').checked && !$t('outlineBlack').checked","黑色短毛猫的初始外观开关")
            await send("tap('stripeOn');tap('outlineBlack');$t('mark').children[1].click();tap('avoidText');slide('volume',0.42);tap('audio');slide('size',60)")
            check(model.config.size==60 && model.config.mark == .paw && model.config.avoidText && !model.config.soundEnabled && abs(model.config.volume-0.42)<0.001,"大小、光标、文字避让和音效音量")
            check(model.config.outlineBlack && model.config.stripe(for:"black").on,"黑色短毛猫的条纹和描边可以同时开启")
            await test(pane,"$t('stripeOn').checked && $t('outlineBlack').checked && $t('meow').disabled && $t('purr').disabled","外观和试听按钮联动")
            await send("see('cursorCard');$t('movePages').children[1].click();slide('volume',0.92)",0.48)
            await test(pane,"here('cursorCard') && pageOK(1,3) && $t('volume').disabled && $t('volumeOut').value==='42%' && $t('volume').value==='0.42'","关闭音效保留原音量，禁用音量和试听")
            await saveStudio("分页与静音")
            await send("tap('amount');tap('audio');$t('mark').children[0].click();see('followCard');$t('movePages').children[0].click()",0.43)
            await test(pane,"!$t('volume').disabled && !$t('meow').disabled && !$t('purr').disabled && $t('volumeOut').value==='42%' && pageOK(0,3)","重新启用音效恢复原音量和试听")
            await send("slide('volume',0)")
            await test(pane,"!$t('volume').disabled && $t('meow').disabled && $t('purr').disabled && $t('volumeOut').value==='0%'","音量为零时仍可调高")
            await send("slide('volume',0.42)")
            await test(pane,"atTarget('followCard') && fixedMenu()","滚至跟随设置时目录仍固定在顶部")
            await saveStudio("互动设置")
            await test(pane,"(()=>{const a=$t('react-scroll'),b=$t('fullRoll');return $t('rollOptions').contains(a) && $t('rollOptions').contains(b) && $t('reactionCard').contains(b) && !$t('restCard').contains(b) && Math.abs(a.getBoundingClientRect().top-b.getBoundingClientRect().top)<1 && !b.disabled})()","两项翻滚设置位于互动开关同一行")
            await send("inspectUI('switches')",0.03)
            await send("$t('follow').children[1].click();slide('distance',37);slide('speed',1.45);slide('sensitivity',1.3);slide('rest',2.5);tap('dragBall');tap('debug');tap('launchReaction');tap('busyCursor')")
            await test(pane,"$t('fullRoll').checked","默认开启完整翻滚")
            await send("tap('fullRoll')")
            check(model.config.fullRoll != true,"关闭完整翻滚可跟随系统")
            await send("tap('fullRoll')")
            let cfg=model.config
            check(cfg.size==48 && cfg.chase && cfg.distance==37 && abs(cfg.speed-1.45)<0.001 && abs(cfg.sensitivity-1.3)<0.001 && cfg.rest==2.5,"跟随、摇晃及休息参数")
            check(cfg.dragBall && cfg.fullRoll==true && cfg.debug && !cfg.launchReaction && !cfg.busyCursor,"拖动、翻滚、落爪、加载和忙碌光标")
            await send("window.rollRect=rectOf('fullRoll');tap('react-scroll')",0.16)
            await test(pane,"$t('fullRoll').disabled && $t('fullRoll').checked && rectOf('fullRoll')===rollRect","关闭翻滚后保留完整翻滚的选择，原位置灰")
            await send("tap('fullRoll');tap('react-scroll')",0.16)
            await test(pane,"!$t('fullRoll').disabled && $t('fullRoll').checked && rectOf('fullRoll')===rollRect","重新启用翻滚恢复原选择且未移位")
            check(model.config.enabled(.scroll) && model.config.fullRoll==true,"滚动开关和完整翻滚偏好彼此独立")
            await send("for(const e of document.querySelectorAll('#reactions input[id^=react-]'))e.click()",0.25)
            check(model.config.disabledActions.count==7,"逐项关闭七个互动动作")
            await test(pane,"$t('fullRoll').disabled && $t('fullRoll').checked","批量关闭后保留完整翻滚偏好")
            await test(pane,"$t('dragBall').disabled && $t('rest').disabled && !$t('enableActions').disabled","依赖选项随互动开关联动")
            await send("slide('size',60)")
            await send("tap('enableActions');tap('resetInteraction');$t('mark').children[2].click();$t('side').scrollTop=10000")
            await test(pane,"!$t('fullRoll').disabled && $t('fullRoll').checked","重置互动后默认完整翻滚")
            check(model.config.disabledActions.isEmpty && model.config.distance==9 && !model.config.chase && !model.config.debug && model.config.rest==1,"全部启用和恢复互动默认值")
            check(model.config.size==60 && model.config.soundEnabled && abs(model.config.volume-0.42)<0.001 && !model.config.busyCursor,"重置跟随与互动不影响外观大小、音量与光标")
            await send("see('summary')")
            await test(pane,"here('summary') && $t('amount').textContent.includes('125%')","底部目录标题及自设大小")
            await saveStudio("重置范围")
            await send("$t('swatches').children[2].click();tap('summary')")
            check(model.config.ink["dot"] != nil && model.config.mark == .dot,"圆点颜色")
            await test(pane,"!$t('details').hidden && $t('preset').getBoundingClientRect().bottom <= innerHeight+1 && rectOf('moves')===railRect && geometryOK()","摘要可展开，底部可达，左侧动作栏未移动")
            await saveStudio("光标与摘要")
            await audit("音效、开关、滚动和摘要")
            await send("tap('summary');tap('autoInk');slide('distance',28)")
            await send("tap('preset')")
            check(model.config.size==48 && !model.config.soundEnabled && model.config.distance==28 && abs(model.config.volume-0.42)<0.001,"恢复宠物、光标与音效默认值时保留跟随参数和音量")
            check(model.config.ink["dot"]==nil && model.config.choice=="black" && model.config.mark == .paw,"跟随毛色及恢复默认")
            await send("for(let i=0;i<9;i++){$t('side').scrollTop=(i%2)*900};$t('side').scrollTop=0;$t('groups').children[1].click();$t('pets').children[0].click()")
            check(model.config.pet.id == "dog" && view.frame==base,"滚动及换宠物后画布边界稳定")
            await audit("切换动物")
            if args.contains("--sweep") {
                await send("tap('resetScene');$t('side').scrollTop=0;startChecks()")
                var sampled=0, ok=true
                for (groupIndex,row) in PetModel.all.enumerated(){
                    await send("$t('groups').children[\(groupIndex/3)].click();$t('pets').children[\(groupIndex%3)].click()",0.06)
                    for coat in row.variants {
                        await send("const el=$t('variant');el.value='\(coat.id)';el.dispatchEvent(new Event('change'));",0.035)
                        if model.config.choice != coat.id {let _ = await until(seconds:1){model.config.choice == coat.id}}
                        guard model.config.choice == coat.id else {print("没有切换",coat.id);ok=false;continue}
                        let before=model.config.stripe(for:coat.id)
                        let outline=coat.id=="black" ? model.config.outlineBlack : (before.outline ?? true)
                        await send("inspectUI('\(coat.id)');tap('stripeOn');tap('outlineBlack')",0.034)
                        let flipped=await until(seconds:1){
                            let stripe=model.config.stripe(for:coat.id)
                            return stripe.on != before.on && (coat.id=="black" ? model.config.outlineBlack : (stripe.outline ?? true)) != outline
                        }
                        if !flipped {ok=false;print("外观开关未响应",coat.id)}
                        await send("inspectUI('style-\(coat.id)');tap('stripeOn');tap('outlineBlack')",0.026)
                        let returned=await until(seconds:1){
                            let stripe=model.config.stripe(for:coat.id)
                            return stripe.on==before.on && (coat.id=="black" ? model.config.outlineBlack : (stripe.outline ?? true))==outline
                        }
                        if !returned {ok=false;print("外观开关未复原",coat.id)}
                        sampled+=1
                    }
                }
                check(ok && sampled==PetModel.all.flatMap(\.variants).count,"\(PetModel.all.count) 种宠物、\(sampled) 种毛色，条纹和描边开合")
                await audit("宠物及毛色")
                model.config.select("black")
                await wait(0.2)
                var moves=0
                for action in CatAction.railOrder {
                    let i=action.id
                    await send("selectClip(\(i))",0.065)
                    let got=await until(seconds:1){ player.action?.rawValue==i && player.playback.playing }
                    if got {
                        player.setPlaying(false)
                        player.scrub(player.playback.duration/2)
                        player.step(1)
                        player.step(-1)
                        moves+=1
                    }
                    await send("inspectUI('action\(i)')",0.036)
                }
                check(moves==16,"全部 16 个动作播放、暂停与前后逐帧")
                await send("tap('resetScene');tap('prevMoves')",0.45)
                await test(pane,"$t('moves').scrollLeft<780","动作栏返回前一组")
                await send("tap('prevMoves')",0.45)
                await test(pane,"$t('moves').scrollLeft<2 && $t('prevMoves').disabled","动作栏回首页")
                var directions=true
                for i in 0..<8 {
                    await send("$t('direction').value='\(i)';$t('direction').dispatchEvent(new Event('change'));inspectUI('heading')",0.055)
                    if player.direction != i {directions=false}
                }
                check(directions,"八个动作朝向")
                await send("tap('resetScene');$t('side').scrollTop=0")
                await wait(0.35)
                await saveStudio("全部动作")
                await send("if(!$t('audio').checked)tap('audio')")
                for key in ["distance","speed","sensitivity","rest","volume","size"] {
                    await send("const t=$t('\(key)');t.scrollIntoView({block:'center'});",0.055)
                    for i in [0,1,5,9,10,4,0,10,2] {
                        await send("const e=$t('\(key)');slide('\(key)',Number(e.min)+(e.max-e.min)*\(i)/10);inspectUI('\(key) \(i)')",0.032)
                    }
                }
                await test(pane,"!$t('classic').scrollTop && $t('classic').scrollHeight===$t('classic').clientHeight && fixedMenu()","控件自动滚入视野时外层滚动值为零")
                await audit("滑块边界与动作播放")
                await send("""
                for(const s of ['audio','avoidText','busyCursor','dragBall','fullRoll','debug','launchReaction','immersive','controls','login','stripeOn','outlineBlack']){
                  const el=$t(s);el.scrollIntoView({block:'center'});tap(s);inspectUI(s+' on');tap(s);inspectUI(s+' off');
                }
                """,0.42)
                await send("see('inkCard');$t('mark').children[1].click()")
                for j in 0..<8 {
                    await send("$t('swatches').children[\(j)].click();inspectUI('ink')",0.052)
                }
                await saveStudio("光标细节")
                await send("tap('autoInk');$t('mark').children[0].click();tap('resetInteraction');tap('resetScene')")
                await audit("颜色与各开关")
                await send("""
                window.dirFailed=[];
                const dest=Array.from($t('sections').options,o=>o.value).filter(Boolean);
                for(const id of [...dest,...dest.slice().reverse()]){
                   see(id);inspectUI('menu '+id);
                   if(!atTarget(id)||!fixedMenu()||!here(id))dirFailed.push(id);
                }
                """)
                await test(pane,"dirFailed.length===0 && $t('sections').options.length===11","正反向检查目录的全部 10 个目标")
                await send("for(let y=0;y<=2600;y+=24){$t('side').scrollTop=y;if(!fixedMenu())dirFailed.push('scroll'+y);inspectUI('scroll '+y)}")
                await test(pane,"dirFailed.length===0 && rectOf('moves')===railRect","连续滚动时目录与底部动作栏固定")
                await audit("设置目录定位")
                await send("muciClassic.jump('petCard')")
                await wait(0.22)
                await send("""
                window.liveScroll=true;
                for(const y of [120,570,1030,1350,590,0]){
                   $t('side').scrollTop=y;
                   $t('side').dispatchEvent(new Event('scroll'));
                   const side=$t('side'), top=side.getBoundingClientRect().top;
                   const last=side.scrollHeight-side.clientHeight-side.scrollTop<=1;
                   const which=last?'summary':[...side.querySelectorAll('article')].filter(a=>a.getBoundingClientRect().top<=top+24).pop().id;
                   liveScroll=liveScroll && fixedMenu() && rectOf('moves')===railRect && here(which);
                }
                """,0.15)
                await test(pane,"liveScroll && $t('side').scrollTop===0","上下滚动时自动指示当前分组，回到顶部自动复原")
                check(model.lastOffset==0,"滚动位置已同步至窗口")
                self.studio?.appearance=NSAppearance(named:.darkAqua)
                await wait(0.38)
                await test(pane,"paletteOK(true)","深色模式下动作缩略图和宠物卡片的底色与文字同步切换")
                await saveStudio("深色主页")
                await audit("深浅外观切换")
                self.studio?.appearance=NSAppearance(named:.aqua)
                await wait(0.26)
                await test(pane,"paletteOK(false)","回到浅色模式后所有缩略图均可读")
                await audit("恢复浅色")
                model.config = CatConfig()
                model.config.select("black")
                await wait(0.3)
            }
            model.showInspector=false
            await wait(0.16)
            await test(pane,"$t('side').offsetWidth===0","侧栏可收起")
            model.showInspector=true
            self.studio?.setContentSize(NSSize(width:830,height:619))
            await wait(0.33)
            await test(pane,"geometryOK() && pageOK(0,4)","最小窗口无横向溢出，分页同步变为四组")
            await saveStudio("窄窗口")
            if let demo = view.volumeDemo {
                demo.button.performClick(nil)
                await wait(0.12)
                check(demo.expanded && view.bounds.contains(demo.frame),"最小窗口放得下展开后的模拟音量")
                demo.button.performClick(nil)
            }
            await send("see('playbackOptions')")
            await test(pane,"atTarget('playbackOptions') && fixedMenu()","最小窗口内目录不遮盖任何播放选项")
            await send("see('petCard')")
            await send("startChecks()")
            await send("tap('preset');$t('groups').children[3].click()")
            check(model.lastGroup==3,"浏览小宠分类")
            await send("tap('preset')")
            check(model.lastGroup==0 && model.config.choice=="black","恢复默认同步更新宠物分类")
            model.config.select("black")
            await wait(0.15)
            model.revealInspector(system:true)
            await wait(0.42)
            await saveStudio("系统选项")
            await test(pane,"$t('systemCard').getBoundingClientRect().bottom<=innerHeight+1 && $t('systemCard').getBoundingClientRect().top>0","快捷键直接定位通用设置")
            await send("tap('login')")
            check(model.loginEnabled,"在隔离环境检查启动开关")
            model.config.excluded=["test-a":"模拟应用一","test-b":"模拟应用二"]
            await wait(0.14)
            await test(pane,"!$t('manageApps').disabled && $t('manageApps').textContent.includes('2') && !$t('side').innerText.includes('模拟应用') && geometryOK()","暂停名单计数与隐私")
            model.config.excluded=[:]
            await send("tap('login');see('followCard');window.expectedScroll=$t('side').scrollTop")
            await wait(0.14)
            let savedOffset=model.lastOffset
            print("scroll anchor",savedOffset)
            model.showInspector=false
            await wait(0.14)
            model.showInspector=true
            await wait(0.22)
            await test(pane,"Math.abs($t('side').scrollTop-expectedScroll)<1","折叠再展开保持滚动位置")
            check(savedOffset>100 && abs(model.lastOffset-savedOffset)<1,"滚动位置已保留")
            await audit("最小窗口和滚动位置")
            let tabs = PreviewGeometry.frames.filter{["guideButton","settingsButton"].contains($0.key)}
            model.showGuides=true
            await wait(0.48)
            await saveStudio("窄窗口动作原理")
            if let mechanism=child(self.studio?.contentView,LabCanvas.self) {
                let usable=await until(seconds:3){mechanism.isDisplaying && child(self.studio?.contentView,CursorWeb.self,matching:{ $0.extra=="play" })?.isReady==true}
                check(usable,"开启动作原理时画布保持可用")
                await wait(0.12)
                check(!model.guideOptions.details && !mechanism.displaysReadings && mechanism.volumeDemo != nil && mechanism === view && mechanism.guideVisible,"标注默认精简，与主页共用同一个画布和音量控件")
                let snapshot=PreviewGeometry.frames
                PreviewGeometry.changed.removeAll()
                PreviewGeometry.tracking = true
                var stable=snapshot.count>=11 && tabs.count==2 && tabs.allSatisfy{ snapshot[$0.key]==$0.value }
                func compareFrames() {
                    for (name,rect) in snapshot where PreviewGeometry.frames[name] != rect {
                        print("moved",name,rect,PreviewGeometry.frames[name] as Any)
                        stable=false
                    }
                }
                mechanism.toggleSlowWalk()
                await wait(0.26)
                compareFrames()
                check(mechanism.hasActiveDemo, "慢走示范启动")
                model.guideOptions.details=true
                await wait(0.19);compareFrames()
                check(mechanism.hasActiveDemo && mechanism.displaysReadings,"展开详细数据时慢走持续，四爪数据可用")
                model.guideOptions.details=false
                await wait(0.14);compareFrames()
                check(mechanism.hasActiveDemo && !mechanism.displaysReadings,"收起详细数据时慢走持续，画布大小固定")
                mechanism.toggleSlowWalk()
                for _ in 0..<2 {
                    model.guideOptions.details.toggle()
                    await wait(0.09);compareFrames()
                    model.guideOptions.joints.toggle()
                    await wait(0.09);compareFrames()
                    model.guideOptions.targets.toggle()
                    await wait(0.09);compareFrames()
                    model.guideOptions.path.toggle()
                    await wait(0.09);compareFrames()
                    model.guideOptions.conditions.toggle()
                    await wait(0.09);compareFrames()
                }
                await wait(0.10)
                compareFrames()
                mechanism.toggleSlowWalk()
                await wait(0.35)
                compareFrames()
                mechanism.resetGuidePose()
                await wait(0.2)
                compareFrames()
                PreviewGeometry.tracking = false
                if !PreviewGeometry.changed.isEmpty {print("moved at intermediate frame",PreviewGeometry.changed)}
                check(stable && PreviewGeometry.changed.isEmpty,"主页与动作原理导航、开关和状态栏 \(snapshot.count) 处布局稳定")
                mechanism.reset()
                check(!mechanism.hasActiveDemo,"停止慢走和复位")
                await wait(0.2)
                if let live=child(self.studio?.contentView,CursorWeb.self,matching:{ $0.extra=="play" }){
                    await test(live,"reported && !sceneSuspended && !window.catBootError","动作原理画布绘制正常")
                }
                if args.contains("--sweep") {
                    self.studio?.setContentSize(NSSize(width:944,height:744))
                    await wait(0.4)
                    await saveStudio("动作原理")
                    model.guideOptions.details=true
                    await wait(0.3)
                    await saveStudio("动作原理详细数据")
                    model.guideOptions.details=false
                    await wait(0.18)
                    self.studio?.appearance=NSAppearance(named:.darkAqua)
                    await wait(0.4)
                    await saveStudio("深色动作原理")
                    model.guideOptions.details=true
                    await wait(0.22)
                    await saveStudio("深色动作原理详细数据")
                    model.guideOptions.details=false
                    self.studio?.appearance=NSAppearance(named:.aqua)
                    self.studio?.setContentSize(NSSize(width:830,height:619))
                    await wait(0.35)
                }
            } else {check(false,"动作原理载入")}
            let wantedDirection=model.lastDirection
            let currentPet=model.config.choice
            model.showGuides=false
            await wait(0.6)
            if let later=child(self.studio?.contentView,CursorWeb.self,matching:{ $0.extra=="classic" }) {
                await test(later,"Math.abs(document.querySelector('#side').scrollTop-\(savedOffset))<1 && document.querySelector('#direction').value==='\(wantedDirection)'", "收起原理后保留滚动位置与朝向")
            } else {check(false,"主页重载")}
            check(child(self.studio?.contentView,LabCanvas.self) != nil && model.config.choice==currentPet,"收起原理保留宠物")
            if args.contains("--sweep"), let live=child(self.studio?.contentView,LabCanvas.self),
               let liveWeb=child(self.studio?.contentView,CursorWeb.self,matching:{ $0.extra=="play" }) {
                let running=await until(seconds:4){live.isDisplaying && liveWeb.isReady}
                check(running,"主页桌面恢复交互")
                model.config = CatConfig()
                model.config.soundEnabled=false
                model.config.select("black")
                model.revealInspector(system:false)
                await wait(0.28)
                var demosOK=true
                for item in LabDemo.allCases where item != .loading && item != .change {
                    live.run(item)
                    await wait(0.13)
                    if !live.hasActiveDemo { print("demo",item);demosOK=false }
                    if item == .stretch { await wait(1.1) }
                    live.reset()
                    await wait(0.06)
                    if live.hasActiveDemo { demosOK=false }
                }
                check(demosOK,"自由移动、左右键、中键、拖球、滚动、模拟音量、轻摇、猛摇与休息均可触发和复位")
                await test(liveWeb,"!!yarn && !held && !window.catBootError","连续互动后毛线球已释放，渲染器正常")
                live.run(.loading)
                let opened=await until(seconds:3){live.documentOpen}
                check(opened,"虚拟文档从加载到打开")
                if opened {await saveStudio("虚拟文档")}
                live.reset()
                check(!live.documentOpen,"复位关闭文档")
                if let restored=child(self.studio?.contentView,CursorWeb.self,matching:{ $0.extra=="classic" }) {
                    await test(restored,"document.querySelector('#side').scrollTop<1 && document.querySelector('#petCard').getBoundingClientRect().top>=0 && !window.catBootError","回到首组设置")
                }
            }
            self.studio?.orderOut(nil)
            exit(passed ? 0:1)
        }
    }
}
