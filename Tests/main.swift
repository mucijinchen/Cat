import AppKit

// Run the actual macOS gesture classifier on a recorded stream without
// installing event monitors or creating any user preferences.
if CommandLine.arguments.contains("--gesture-trace") {
    struct TracePoint: Decodable {
        enum Target: String, Decodable { case pointer, ball, tail }
        let x, y, now: Double
        let action: String
        let down, allowDrag: Bool
        let hit: Target
    }
    do {
        let events = try JSONDecoder().decode([TracePoint].self,from:FileHandle.standardInput.readDataToEndOfFile())
        var gesture = DesktopGesture()
        let commands = events.map { item -> String in
            let target: DesktopGesture.Target
            switch item.hit {
            case .pointer: target = .pointer
            case .ball: target = .ball
            case .tail: target = .tail
            }
            return gesture.sample(item.action,at:CGPoint(x:item.x,y:item.y),down:item.down,
                                  now:item.now,hit:target,allowDrag:item.allowDrag)
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(commands))
        exit(0)
    } catch { exit(1) }
}

var count = 0
var failed = 0
func check(_ passed: Bool, _ label: String) {
    count += 1
    if !passed { failed += 1 }
    print(passed ? "✓" : "✕",label)
}
// Use the production panel without showing a window or moving the pointer.
do {
    _ = NSApplication.shared
    let pet = overlay(NSRect(x:0, y:0, width:128, height:128), level:-1)
    check(pet.level.rawValue > NSWindow.Level.floating.rawValue &&
          pet.level.rawValue < Int(CGWindowLevelForKey(.cursorWindow)) &&
          !pet.hidesOnDeactivate && !pet.canHide, "桌面猫高于普通和浮动窗口，应用切换不隐藏")
    check(pet.collectionBehavior.contains([.canJoinAllSpaces,.fullScreenAuxiliary,.canJoinAllApplications]) &&
          pet.styleMask.contains(.nonactivatingPanel) && pet.ignoresMouseEvents,
          "桌面猫跨空间及全屏辅助显示，不激活也不拦截点击")
    pet.close()
}
// Both literal and repeated spans cross row boundaries. Check every pixel,
// including transparent borders, as the backing store grows and shrinks.
do {
    let view = PlaygroundSprites(frame:NSRect(x:0,y:0,width:600,height:300))
    view.resolvedCanvas = true
    let colors: [UInt32] = [0xff102030,0xff203040,0xff304050,0xff405060]
    let words: [UInt32] = [3,3,0,4] + colors + [4,0x80000005,0xff556677]
    let packet = words.withUnsafeBytes { Data($0).base64EncodedString() }
    let expected = colors + [UInt32](repeating:0xff556677,count:5)
    func intact(_ layer: CALayer, at x: CGFloat, _ y: CGFloat, _ scale: CGFloat) -> Bool {
        guard let raw = layer.contents, CFGetTypeID(raw as CFTypeRef) == CGImage.typeID else {return false}
        let image = raw as! CGImage
        guard let bytes = image.dataProvider?.data else {return false}
        let mx = (image.width-3)/2, my = (image.height-3)/2
        guard mx>0, my>0, layer.contentsScale==scale,
              layer.frame.minX+CGFloat(mx)/scale==x,
              view.bounds.height-layer.frame.maxY+CGFloat(my)/scale==y else {return false}
        return (bytes as Data).withUnsafeBytes { buffer in
            let pixels = buffer.bindMemory(to:UInt32.self)
            for i in pixels.indices {
                let sx = i%image.width-mx, sy = i/image.width-my
                let inside = (0..<3).contains(sx) && (0..<3).contains(sy)
                if pixels[i] != (inside ? expected[3*sy+sx] : 0) {return false}
            }
            return true
        }
    }
    for scale: CGFloat in [1,2] {
        view.clear()
        let overlaps = [false,true].allSatisfy { desktop in
            view.resolvedCanvas = desktop
            return [true,false].allSatisfy { legacyFront in
                let at: CGFloat = 42
                let message: [Any] = [scale,at,at,packet,at,at,packet,legacyFront]
                guard view.update(message), let layers = view.layer?.sublayers, layers.count>=2 else {return false}
                return layers[0].frame.intersects(layers[1].frame) && layers[1].zPosition<layers[0].zPosition
            }
        }
        check(overlaps,"主页和桌面上猫与球完全重叠时猫始终在前 " + String(describing:scale))
        view.resolvedCanvas = true
        view.clear()
        var widths = [CGFloat]()
        let positions: [CGFloat] = [42,150,118] + [CGFloat](repeating:118,count:12)
        let preserved = positions.allSatisfy { x in
            let y: CGFloat = 25
            let message: [Any] = [scale,x,y,packet,y,x,packet,false]
            guard view.update(message), let layers = view.layer?.sublayers, layers.count>=2 else {return false}
            widths.append(layers[0].frame.width)
            return view.displayScale==scale && intact(layers[0],at:x,y,scale) &&
                intact(layers[1],at:y,x,scale) && layers[1].zPosition<layers[0].zPosition
        }
        check(preserved && widths[1]>widths[0] && widths.last==widths.first,
              "快速移动、反向和停止时猫和球原像素、锚点与前后关系不变 " + String(describing:scale))
        let count=view.presented
        let aligned=[CGPoint(x:0.6,y:-1.6),CGPoint(x:5.2,y:9.8),.zero].allSatisfy { delta in
            guard let layers=view.layer?.sublayers,layers.count>=2 else {return false}
            view.placeCarry(delta)
            let dx=(delta.x*scale).rounded()/scale, dy=(delta.y*scale).rounded()/scale
            return intact(layers[0],at:118+dx,25-dy,scale) &&
                   intact(layers[1],at:25+dx,118-dy,scale) && layers[1].zPosition<layers[0].zPosition
        }
        check(aligned && view.presented==count,
              "迟帧时猫和球在原像素网格上同步移动，位置更新不计作新绘制 " + String(describing:scale))
        let a: CGFloat = 54, b: CGFloat = 39
        let walk: [Any] = [scale,a,b,packet,a,b,"",false,1,"follow"]
        check(view.update(walk) && view.canFollow, "桌面走路可沿用完整位图 " + String(describing:scale))
        check(view.followCenter == CGPoint(x:a+1.5/scale,y:view.bounds.height-b-1.5/scale),
              "计算身体中心时排除透明边距，保留屏幕比例 " + String(describing:scale))
        let still=view.presented
        let moved=[CGPoint(x:1.75,y:-5.5),CGPoint(x:-9.3,y:2.2),.zero].allSatisfy { delta in
            view.placeCarry(delta)
            guard let layers=view.layer?.sublayers,layers.count>=2 else {return false}
            return intact(layers[0],at:a+(delta.x*scale).rounded()/scale,
                          b-(delta.y*scale).rounded()/scale,scale) && layers[1].contents==nil
        }
        check(moved && still==view.presented,"走路迟帧补位不改变位图、像素密度和绘制计数 " + String(describing:scale))
        check(view.update(Array(walk.dropLast())) && !view.canFollow,
              "新姿势立即撤销走路补位 " + String(describing:scale))
        view.clear()
        check(!view.canFollow,"隐藏桌面清空走路坐标 " + String(describing:scale))
    }
}
do {
    for hz in [120,144,240,360] {
        func sample(_ x:CGFloat,_ time:Double)->CarryMotion.Sample {
            .init(point:CGPoint(x:x,y:-x),time:time)
        }
        var carry=CarryMotion()
        let lag=2/Double(hz)
        let initial=carry.accept(sample(5,0),at:lag)
        let early=carry.advance(sample(7,lag+1/Double(hz)),hz:hz)
        let late=carry.advance(sample(14,0.05877),hz:hz)
        let steady=carry.advance(sample(14,0.069),hz:hz)
        let reversed=carry.advance(sample(3,0.076),hz:hz)
        let stale=carry.accept(sample(9,0.051),at:0.078)
        let fresh=carry.accept(sample(3,0.080),at:0.086)
        check(initial==nil && early==nil && late==CGPoint(x:9,y:-9) && steady==nil &&
              reversed==CGPoint(x:-2,y:2) && stale==CGPoint(x:-6,y:6) && fresh==nil,
              "拖球迟帧、停止和反向只使用实测位置，旧回包不回跳 " + String(hz))
        let expired=carry.advance(sample(30,0.250),hz:hz)
        _=carry.accept(nil,at:0.254)
        let reset=carry.advance(sample(80,0.264),hz:hz)
        check(expired==nil && reset==nil,"中断或松手后不沿用旧拖球位移 " + String(hz))
        func walk(_ x:CGFloat,_ time:Double)->CarryMotion.Sample {
            .init(point:CGPoint(x:x,y:20),time:time,carryingBall:false)
        }
        _=carry.accept(walk(5,1),at:1.004)
        let shift=carry.advance(walk(18,1.05817),hz:hz)
        let ball=carry.advance(sample(55,1.061),hz:hz)
        let lateWalk=carry.accept(walk(12,1.021),at:1.062)
        let old=CGPoint(x:17,y:4), next=CGPoint(x:12,y:1)
        var released=carry
        _=released.accept(nil,at:1.063)
        let ahead=carry.rejoin(from:next,to:old,pointer:CGPoint(x:18,y:20),at:1.063)
        check(ahead==nil && carry.rejoining(at:1.063),"迟到首帧已补位，下一帧才交接 " + String(hz))
        let join=carry.rejoin(from:old,to:next,pointer:CGPoint(x:18,y:20),at:1.064)
        check(join==CGPoint(x:5,y:0) && !carry.rejoining(at:1.114) && !released.rejoining(at:1.064),
              "只消除迟到姿势的反向间隙，停止后按时收敛，松手立即清除 " + String(hz))
        let turn=carry.rejoin(from:old,to:next,pointer:CGPoint(x:16,y:20),at:1.0645)
        check(turn==nil && !carry.rejoining(at:1.0646),"真实折返不被切窗补位吸住 " + String(hz))
        let caught=carry.accept(walk(18,1.063),at:1.065)
        check(shift==CGPoint(x:13,y:0) && ball==nil && lateWalk==CGPoint(x:6,y:0) && caught==nil,
              "切窗迟帧 58.17 毫秒只校正走路位置，拖球不串位 " + String(hz))
    }
    for hit in [DesktopGesture.Target.pointer, .tail, .ball] {
        var g=DesktopGesture()
        _=g.sample("left",at:.zero,down:true,now:1,hit:hit)
        _=g.sample("",at:CGPoint(x:14,y:0),down:true,now:1.1)
        let eligible=g.carryingBall
        _=g.cancel()
        check(eligible == (hit == .ball) && !g.carryingBall, "只对抓住球体的手势补位 " + String(describing:hit))
    }
}
// Inject completion times only. The display clock and real frame counts
// must remain unchanged, including after a switch to a slower display.
do {
    for hz in [120,144,240,360] {
        let period=1.0/Double(hz)
        var pacing=DragPacing()
        let ordinary=(0..<60).allSatisfy { i in
            pacing.delay(at:Double(i)*period,hz:hz,late:false)==0
        }
        check(ordinary,"正常拖球即时显示 " + String(hz))
        var previous = -Double.infinity
        var spaced = true
        for i in 0..<90 {
            // One late response, followed by two faster ones.
            let seconds=Double(i/3)*3 + [1.32,1.94,2.59][i%3]
            let t=seconds*period
            let delay=pacing.delay(at:t,hz:hz,late:i%3==0)
            let displayed=t+delay
            spaced = spaced && delay>=0 && delay<=0.007 && delay<period &&
                displayed-previous > period*0.93
            previous=displayed
        }
        check(spaced,"拖球晚帧与随后的帧错开提交，延迟有界 " + String(hz))
        let recovered=(0..<30).map { i in
            pacing.delay(at:(92.0+Double(i))*period,hz:hz,late:false)
        }
        check(recovered.last==0,"拖球追上进度后恢复即时提交 " + String(hz))
        _=pacing.delay(at:5,hz:hz,late:true)
        check(pacing.delay(at:5.001,hz:60,late:true)==0,"刷新率改变会清理前一屏的节奏 " + String(hz))
    }
}
// The rates above the physical test panel are deterministic clock inputs.
do {
    var budget = MotionBudget()
    for peak in [0, 48, 60, 75, 90, 120, 144, 165, 180, 240, 300, 360, 480, 540, 720, 120, 60] {
        let top = peak > 0 ? peak : 60
        let base = min(60,top)
        let desired = FrameClock.target(FrameClock.motion,peak:peak,lowPower:false)
        budget.reset(desired)
        var t = 0.0
        func feed(_ seconds:Double, busy:Bool) {
            let end = t+seconds
            while t<end {
                t += 1/Double(max(1,budget.rate))
                _ = budget.observe(now:t,busy:busy)
                precondition(budget.rate>=base && budget.rate<=top)
            }
        }
        check(desired == top && FrameClock.target(FrameClock.motion,peak:peak,lowPower:true)==base &&
              FrameClock.target(30,peak:peak,lowPower:false)==30 &&
              FrameClock.target(15,peak:peak,lowPower:false)==15,"换屏、供电与静止档位 " + String(peak))
        feed(0.50,busy:true)
        feed(1.2,busy:false)
        check(budget.rate==top,"单个忙碌区间不降速 " + String(peak))
        feed(4.5,busy:true)
        check(budget.rate==base,"过载时守住互动下限 " + String(peak))
        feed(45,busy:false)
        check(budget.rate==top,"持续恢复后再次请求最高档 " + String(peak))
    }
    budget.reset(360)
    for i in 0...600 { _ = budget.observe(now:Double(i)/120,busy:false) }
    check(budget.rate==120,"实际回调只能稳定在 120 时，按可持续速度请求")
    budget.reset(120)
    for i in 0...240 { _ = budget.observe(now:Double(i)/60,busy:false,desktop:true) }
    check(budget.rate==120,"系统合并回调时，空闲的桌面渲染器不应自行限帧")
    for i in 241...360 { _ = budget.observe(now:Double(i)/60,busy:true,desktop:true) }
    check(budget.rate==60,"持续渲染过载时桌面仍可主动降档")
    for i in 361...600 { _ = budget.observe(now:Double(i)/60,busy:false,desktop:true) }
    check(budget.rate==120,"过载结束后桌面恢复高刷")
    for hz in [120,144,240,360] {
        budget.reset(hz)
        for i in 0...hz*3 {
            let now=Double(i)/Double(hz)
            // A slightly late callback every third tick is caught up by the
            // already existing pending redraw. No request needs replacing.
            _ = budget.desktopTick(now:now,drawing:i%3==0,pending:false,started:now-1.1/Double(hz))
        }
        check(budget.rate==hz,"拖动时仍能完成的待绘帧不会触发降档 " + String(hz))
        var dragBudget = MotionBudget()
        dragBudget.reset(hz)
        for i in 0...hz*3 {
            let t=Double(i)/Double(hz)
            _ = dragBudget.desktopTick(now:t,drawing:true,pending:i%5==0,started:t-2/Double(hz),dragging:true)
        }
        check(dragBudget.rate==hz,"拖球仍可持续完成八成请求时不应减半 " + String(hz))
        for i in hz*3+1...hz*6 {
            let t=Double(i)/Double(hz)
            _ = dragBudget.desktopTick(now:t,drawing:true,pending:i%2==0,started:t-0.1,dragging:true)
        }
        check(dragBudget.rate<hz && dragBudget.rate>=60,"拖球长时间只能完成一半仍主动保护 " + String(hz))
        for i in 1...hz*4 {
            let now=3+Double(i)/Double(hz)
            _ = budget.desktopTick(now:now,drawing:true,pending:true,started:now-0.1)
        }
        check(budget.rate==60,"拖动时持续丢失请求仍会退至节能保护档 " + String(hz))
        for i in 1...hz*20 {
            let now=7+Double(i)/Double(hz)
            _ = budget.desktopTick(now:now,drawing:false,pending:false,started:now)
        }
        check(budget.rate==hz,"拖动负载恢复后重新请求面板刷新率 " + String(hz))
    }
    budget.reset(0)
    check(budget.rate == 0 && budget.limit==0,"隐藏后清空负载记录")
}
for (tag,expected) in [("v1.10.0",true),("1.9.0",false),("v1.8.2",false),("2.0.0",true),("v1.9.1-beta",false),("1..10.2",false)] {
    check(CatRelease(tag_name:tag,draft:false,prerelease:false,assets:[.init(name:"Cat.zip")]).newer(than:"1.9.0")==expected,"更新比较 "+tag)
}
check(!CatRelease(tag_name:"2.0.0",draft:false,prerelease:false,assets:[]).newer(than:"1.9.0"),"缺少安装包时不推荐升级")
check(!CatRelease(tag_name:"2.0.0",draft:false,prerelease:true,assets:[.init(name:"Cat.zip")]).newer(than:"1.9.0"),"跳过预发布")
check(CatRelease.publicTag(URL(string:"https://github.com/mucijinchen/Cat/releases/tag/v1.9.1"))=="v1.9.1","公开发布页版本")
for bad in ["https://example.com/mucijinchen/Cat/releases/tag/v2.0.0","https://github.com/mucijinchen/Cat/releases/tag/v1.9.2-beta","https://github.com/mucijinchen/Other/releases/tag/v2.0.0"] {
    check(CatRelease.publicTag(URL(string:bad))==nil,"忽略非目标发布页")
}
for flipped in [true,false] {
    for mode in ["corner","run","spin"] {
        let size = CGSize(width:1512,height:982)
        let centre = DesktopController.testClockCentre(mode,size:size,flipped:flipped)
        let lower: CGFloat = mode == "corner" ? 354.0 : (mode == "run" ? 747.0 : 635.0)
        let y = flipped ? centre?.y : centre.map { size.height-$0.y }
        let x: CGFloat = mode == "corner" ? 1302.0 : 756.0
        check(centre?.x==x && y==lower+8,"窗口独立参照线在取样框之外且位于底板内")
    }
}
check(DesktopController.testClockCentre("none",size:CGSize(width:1600,height:900),flipped:false) == nil &&
      DesktopController.testClockCentre("corner",size:CGSize(width:280,height:300),flipped:true) == nil,
      "无效测试类型与过小窗口不添加参照线")
check(ScreenMap.spinRate(peak:60,lowPower:false) == 60 &&
      ScreenMap.spinRate(peak:90,lowPower:false) == 90 &&
      ScreenMap.spinRate(peak:144,lowPower:false) == 120 &&
      ScreenMap.spinRate(peak:120,lowPower:true) == 60, "转晕预绘随屏幕刷新率和低电量模式调整")
do {
    let shown = CGPoint(x:10,y:-10), last = CGPoint(x:12,y:-11), target = CGPoint(x:17,y:-13)
    let step = DesktopController.followStep(from:shown,previous:last,to:target,hz:120)
    let start = (step?.fromValue as? NSValue)?.caTransform3DValue
    let end = (step?.toValue as? NSValue)?.caTransform3DValue
    check(start?.m41==shown.x && start?.m42==shown.y && end?.m41==target.x && end?.m42==target.y,
          "减少动态效果时只从可见位置走到已确认的位置")
    check(step?.duration == 0.025 && step?.isRemovedOnCompletion == true &&
          step?.preferredFrameRateRange.preferred == 120,"位置衔接有限时长，不保留过期动画")
    check(DesktopController.followStep(from:shown,previous:last,to:last,hz:60) == nil &&
          DesktopController.followStep(from:target,previous:shown,to:last,hz:60) == nil &&
          DesktopController.followStep(from:shown,previous:last,to:.init(x:80,y:0),hz:120) == nil &&
          DesktopController.followStep(from:.init(x:-80,y:0),previous:last,to:target,hz:120) == nil,
          "停步、反向、跨屏跳变及过期显示位置不续走")
}
let presentationTimes = (0...216).map { i in
    SpinPlayback.frameTime(start:0,clipTime:Double(i)/60)
}
check(presentationTimes.first == 0 && presentationTimes.last == 3.6, "转晕启停时间不变")
check(zip(presentationTimes,presentationTimes.dropFirst()).allSatisfy {
    $1 > $0 && $1-$0 < 0.020
}, "转晕播放时钟单调且平滑")
check(zip(0...216,presentationTimes).allSatisfy { abs(Double($0)/60 - $1) < 1e-8 },
      "转晕预绘不增加显示延迟")
check(abs(SpinPlayback.frameTime(start:123,clipTime:3.6*0.57) - 125.052) < 0.000001,
      "转晕着地时间与原动作一致")
// Contact occurs on the first sampled pose at or beyond the 57% key.
// Match its original frame and keep the extra poses evenly spaced.
let highRates = 90...120
check(highRates.allSatisfy { rate in
    let first = ceil(3.6*0.57*Double(rate))/Double(rate)
    let due = SpinPlayback.frameTime(start:123,clipTime:first,rate:rate)
    return abs(due - 123 - 124.0/60) < 1e-7
}, "高刷首个侧身落地画面保持原音效对应的时间")
check(highRates.allSatisfy { rate in
    let hz = Double(rate)
    let samples = (0...Int(ceil(3.6*hz))).map {
        SpinPlayback.frameTime(start:0,clipTime:min(3.6,Double($0)/hz),rate:rate)
    }
    return samples.first == 0 && samples.last == 3.6 &&
        zip(samples,samples.dropFirst()).allSatisfy { a,b in
            b > a && (b == 3.6 || abs((b-a)*hz-1)<0.025)
        }
}, "高刷动作启停不变，落地前后连续推进且帧间速度变化小于 2.5%")
// Exercise the compositor without a display or a capture filter.
do {
    let host = NSView(frame:NSRect(x:0,y:0,width:800,height:600))
    host.wantsLayer = true
    var descent = BodyDescent()
    check(descent.correction(height:31,time:0,pixel:0.5) == nil &&
          descent.correction(height:31,time:0.008,pixel:0.5) == nil &&
          descent.correction(height:32,time:0.016,pixel:0.5) == nil,
          "静止、起身和第一帧不添加位移")
    check(descent.correction(height:30,time:0.024,pixel:0.5) == 0.5 &&
          descent.correction(height:29,time:0.032,pixel:0.5) == 0.45,
          "趴下仅平滑已发生的动作，最多移动一个物理像素")
    check(descent.correction(height:26,time:0.14,pixel:0.5) == nil &&
          descent.correction(height:nil,time:0.15,pixel:0.5) == nil &&
          descent.correction(height:18,time:0.16,pixel:0.5) == nil,
          "中断、丢失或停止后不连接过期姿势")
    let ground = CATransform3DMakeTranslation(52,93,0)
    check([-450.0,0.0,450.0].allSatisfy { pivot in
        let a = BodyDescent.from(ground,pivot:pivot,delta:0.5/176)
        return abs(pivot*a.m22+a.m42 - (pivot+93)) < 0.000001 &&
            abs((pivot+176)*a.m22+a.m42 - (pivot+176+93.5)) < 0.000001 &&
            a.m41 == 52 && a.m11 == 1
    }, "趴下保持脚底不动，窗口锚点不改变原有平移或水平尺寸")
    var pulse = RestPulse()
    pulse.arm(17,at:0,phase:.transition)
    check(pulse.take(at:0.0055) == nil && pulse.take(at:0.007) == 17 &&
          pulse.take(at:0.008) == nil, "唤醒时显示回调与计时器只接手同一个请求一次")
    pulse.arm(18,at:1,phase:.asleep)
    check(pulse.take(at:1.0166) == nil && pulse.take(at:1+pulse.deadline) == 18,
          "原生睡眠符号独立播放时给身体保留正常绘制时间")
    pulse.arm(181,at:1.1,phase:.asleep)
    pulse.arm(182,at:1.1+1.0/60,phase:.asleep)
    check(pulse.take(at:1.118) == nil && pulse.take(at:1.135) == 182,
          "正常的 60 Hz 呼吸帧先完成，旧期限不会抢走下一帧")
    pulse.arm(19,at:2,phase:.asleep)
    pulse.arm(20,at:2.01,phase:.transition)
    check(pulse.take(at:2.014) == nil && pulse.take(at:2.018) == 20,
          "首次唤醒覆盖旧睡眠期限，晚到的回调不能取走新请求")
    pulse.arm(21,at:3,phase:.transition)
    pulse.cancel()
    check(pulse.take(at:3.016) == nil, "暂停后撤销绘制请求")
    var handoff = DesktopHandoff()
    check(handoff.begin(at:0,space:true,activation:false,nativeSleep:true).request,
          "真实桌面切换立即保护绘制")
    let exit = handoff.begin(at:1.23,space:false,activation:true,nativeSleep:true)
    check(!exit.request && !exit.extended && handoff.until == 2.5,
          "前台进程退出时不打断已受保护的睡眠动画")
    check(handoff.begin(at:1.24,space:true,activation:false,nativeSleep:true).request,
          "退出后的真实空间切换仍能立即接管")
    check(handoff.begin(at:1.5,space:false,activation:true,nativeSleep:false).request,
          "唤醒或缺失原生动画时保留网页恢复")
    check(handoff.begin(at:4.0,space:false,activation:true,nativeSleep:true).request,
          "保护期结束后的新焦点恢复绘制检查")
    var resting = DesktopHandoff()
    check(resting.extend(to:2.1) && !resting.extend(to:1) && resting.until == 2.1,
          "趴下动画只提前保护一次，不缩短现有保护期")
    check(resting.begin(at:0.1,space:true,activation:false,nativeSleep:false).request &&
          resting.until == 2.6,"提前保护不吞掉真实切屏，也不提前结束保护")
    let sleep = SleepMarks()
    let begin = SleepMarks.mark(0), middle = SleepMarks.mark(0.5), end = SleepMarks.mark(1)
    check(begin.2==0 && middle.2==1 && end.2==0 && begin.1==1.5 && end.1==2.2,
          "睡眠符号升起后渐隐，回到起点时完全透明")
    check(abs(begin.0.boundingBox.midY-end.0.boundingBox.midY-30)<1e-6,
          "睡眠符号保持原版的上升距离")
    sleep.update("sleep 318 205 0.64 0.98 3.6 0.6 0.168",in:host,hz:120)
    let fading = host.layer?.sublayers?.first
    let entry = fading?.animation(forKey:"settle")
    sleep.update("sleep 318 206 0.64 0.99 3.6 0.9 0.168",in:host,hz:120)
    check(entry?.duration == 0.168 && fading?.opacity == 1 &&
          fading?.animation(forKey:"settle")?.beginTime == entry?.beginTime,
          "趴下的淡入由原生时钟完成，头部移动不重启淡入")
    sleep.stop()
    check(fading?.animation(forKey:"settle") == nil, "中途唤醒会撤销淡入")
    sleep.update("sleep 318 205 0.64 0.25 3.6 1 0",in:host,hz:120)
    let group = host.layer?.sublayers?.first
    let strokes = group?.sublayers ?? []
    let animations = strokes.compactMap { $0.animation(forKey:"rise") as? CAAnimationGroup }
    check(animations.count == 3 && animations.allSatisfy {
        $0.duration == 3.6 && $0.animations?.count == 3 && $0.preferredFrameRateRange.preferred == 120
    },"三个睡眠符号与描边使用真实睡眠周期")
    check(animations.count == 3 && abs(animations[0].beginTime-animations[1].beginTime-1.2)<0.0001,
          "三个睡眠符号相隔三分之一个周期")
    let sequence = animations.first?.animations?.first as? CAKeyframeAnimation
    let motion = animations.first?.animations?.compactMap { $0 as? CAKeyframeAnimation }
        .first { $0.keyPath == "transform" }
    let poses = motion?.values as? [NSValue] ?? []
    check(poses.count == 61 && strokes.allSatisfy { $0.position == .zero } &&
          poses.enumerated().allSatisfy { i, value in
        let t = Double(i)/60
        let a = value.caTransform3DValue
        let original = SleepMarks.mark(t).0.boundingBox
        let angle = -0.14+0.1*sin(6*t)
        return abs(a.m41-original.midX) < 0.0001 && abs(a.m42-original.midY) < 0.0001 &&
               abs(a.m11-cos(angle)*(2.4+3*t)/4) < 0.0001 &&
               abs(a.m12-sin(angle)*(2.4+3*t)/4) < 0.0001
    },"合并位移后逐帧核对三个睡眠符号的中心、倾角及缩放")
    let rects = sequence?.values as? [NSValue] ?? []
    let atlas = strokes[0].contents as! CGImage
    let tiles = rects.compactMap { value -> CGImage? in
        let box = value.rectValue
        return atlas.cropping(to:box.applying(CGAffineTransform(scaleX:CGFloat(atlas.width),y:CGFloat(atlas.height))))
    }
    check(tiles.count == 61 && atlas.width == 1024 && atlas.height == 1024 &&
          strokes.allSatisfy { ($0.contents as AnyObject?) === atlas } &&
          sequence?.keyPath == "contentsRect" && sequence?.calculationMode == .discrete &&
          tiles.allSatisfy { $0.width == 128 && $0.height == 128 },
          "睡眠符号共享小纹理，描边和笔画一次合成")
    check(Set(rects).count == 61 && strokes.allSatisfy {
        $0.contentsScale * $0.bounds.width == 128 && $0.minificationFilter == .trilinear
    },"睡眠标记使用独立的高清单元和多级缩小滤波")
    // Sample in layer-local coordinates before the host flips canvas Y.
    // The diagonal must join (+3.2,-4) to (-3.2,+4), not its mirror.
    func hasInk(_ glyph:CGImage, x:CGFloat, y:CGFloat) -> Bool {
        var rgba = [UInt8](repeating:0,count:4)
        rgba.withUnsafeMutableBytes { bytes in
            let one = CGContext(data:bytes.baseAddress,width:1,height:1,bitsPerComponent:8,
                                bytesPerRow:4,space:CGColorSpaceCreateDeviceRGB(),
                                bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
            let s = CGFloat(glyph.width)/16
            one.draw(glyph,in:CGRect(x:0.5-s*(8+x),y:0.5-s*(8+y),width:16*s,height:16*s))
        }
        return rgba[3]>200 && rgba[0]<100
    }
    check(!tiles.isEmpty && tiles.allSatisfy {
        hasInk($0,x:1.6,y:-2) && hasInk($0,x:-1.6,y:2) &&
        !hasInk($0,x:1.6,y:2) && !hasInk($0,x:-1.6,y:-2)
    },"睡眠 Z 的斜线与原始笔画一致，防止纹理二次翻转")
    check(animations.allSatisfy { $0.preferredFrameRateRange.minimum == 120 },
          "睡眠动画持续请求当前高刷屏的刷新率")
    // Desktop optimizes the coverage of the same three glyphs. Do not
    // retime or move them: overlaps, rotation and fade must all match.
    let deskZ = SleepMarks(desktop:true)
    let target = CALayer()
    target.bounds = CGRect(x:0,y:0,width:1000,height:700)
    deskZ.update(x:318,y:205,scale:0.64,phase:0.25,period:3.6,alpha:1,fade:0,in:target,hz:120)
    let small=target.sublayers?.first?.sublayers ?? []
    let motionKeys=small.compactMap { $0.animation(forKey:"rise") as? CAAnimationGroup }
    let originalKeys=animations[0].animations as? [CAKeyframeAnimation] ?? []
    check(motionKeys.count==3 && originalKeys.count==3 && motionKeys.allSatisfy { group in
        guard let keys=group.animations as? [CAKeyframeAnimation], keys.count==3 else{return false}
        return group.duration==3.6 && group.preferredFrameRateRange.preferred == 120 &&
          zip(keys,originalKeys).allSatisfy { a,b in
            a.keyPath==b.keyPath && a.values?.count==61 && (a.values as NSArray?) == (b.values as NSArray?)
          }
    },"桌面三个 Z 与上一版全部 61 个关键帧的位置、大小、旋转、叠放和透明度一致")
    if let image=small.first?.contents, CFGetTypeID(image as CFTypeRef)==CGImage.typeID {
        let smallAtlas=image as! CGImage
        // Padding is transparent. Measure the original path coordinates
        // in the wider domain, with the same centre and slope.
        func eye(_ x:CGFloat,_ y:CGFloat)->(UInt8,UInt8) {
            let px=Int((x+12)*128/24)+6*128, py=Int((12-y)*128/24)+3*128
            let imageData = smallAtlas.dataProvider!.data!
            defer { withExtendedLifetime(imageData) {} }
            let bytes=CFDataGetBytePtr(imageData)!
            let i=py*smallAtlas.bytesPerRow+px*4
            return (bytes[i],bytes[i+3])
        }
        let ink=eye(1.6,-2), mirror=eye(1.6,2)
        check(ink.1>240 && ink.0<110 && (mirror.1<160 || mirror.0>120) &&
            eye(11,11).1==0 && small.allSatisfy { ($0.contents as AnyObject?) === smallAtlas },
            "桌面睡眠笔画方向、中心对比度与透明留边")
    } else {check(false,"桌面睡眠纹理生成")}
    deskZ.stop()
    let anchor = animations.first?.beginTime
    sleep.update("sleep 318 205 0.64 0.26 3.6 1 0",in:host,hz:120)
    check(group?.sublayers?.first?.animation(forKey:"rise")?.beginTime == anchor,
          "重复的睡眠锚点不重排关键帧")
    sleep.update("sleep 320 204 0.7 0.26 3.6 0.9 0",in:host,hz:120)
    check(group?.position.x == 320 && group?.sublayers?.first?.animation(forKey:"rise")?.beginTime == anchor,
          "头部移动不重置原生睡眠动作")
    check(sleep.isAnimating,"三个符号同时运行时才可省略重复恢复")
    strokes.last?.removeAnimation(forKey:"rise")
    check(!sleep.isAnimating,"单个符号失去动画时保留恢复请求")
    sleep.update("sleep 320 204 0.7 0.27 3.6 0.9 0",in:host,hz:120)
    check(strokes.allSatisfy { $0.animation(forKey:"rise") != nil },
          "非首个睡眠符号丢失后能与完整周期重新同步")
    sleep.update("sleep 320 204 0.7 0.28 3.6 1 0",in:host,hz:60)
    check(group?.sublayers?.first?.animation(forKey:"rise")?.preferredFrameRateRange.preferred == 60,
          "低电量模式跟随显示刷新率")
    sleep.update("sleep 320 204 0.7 0.4 4.1 1 0",in:host,hz:60)
    let revised = strokes.first?.animation(forKey:"rise") as? CAAnimationGroup
    check(revised?.duration == 4.1 && revised?.animations?.allSatisfy { $0.duration == 4.1 } == true,
          "复用的睡眠轨道跟随新的动作周期")
    sleep.update("sleep off",in:host,hz:60)
    check(group?.superlayer == nil && group?.sublayers?.isEmpty != false,
          "醒来后移除全部睡眠符号")
    check(!sleep.isAnimating,"退出睡眠立即恢复正常调度")
    check(strokes.allSatisfy { $0.animationKeys()?.isEmpty != false && $0.superlayer == nil },
          "唤醒时清除所有离屏动画")
    sleep.update("sleep 320 204 0.7 0.2 3.6 1 0",in:host,hz:120)
    check(group?.sublayers == strokes && strokes.allSatisfy { $0.animation(forKey:"rise") != nil },
          "再次入睡复用图层并从新的相位启动")
    sleep.stop()
    sleep.update("sleep nan 205 1 0.5 3.6 1 0",in:host,hz:120)
    check(host.layer?.sublayers?.isEmpty != false,"无效睡眠坐标不会复活图层")
}
// Drive a real, detached Core Animation layer on a deterministic clock.
// No screen or audio resources are needed for this test.
do {
    let host = NSView(frame:NSRect(x:0,y:0,width:64,height:64))
    let web = NSView(frame:host.bounds)
    host.wantsLayer = true
    web.wantsLayer = true
    host.addSubview(web)
    let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil, pixelsWide:2,pixelsHigh:2,
        bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,
        bytesPerRow:0,bitsPerPixel:0)!
    // Use the bitmap's own RGB space. Without a display profile, converting
    // NSColor.red can silently leave this animation fixture transparent.
    bitmap.setColor(NSColor(deviceRed:1,green:0,blue:0,alpha:1),atX:0,y:0)
    var pixel = [Int](repeating:0,count:4)
    bitmap.getPixel(&pixel,atX:0,y:0)
    check(pixel == [255,0,0,255],"转晕测试图包含不透明的红色像素")
    let png = bitmap.representation(using:.png,properties:[:])!.base64EncodedString()
    let now = CACurrentMediaTime()
    var progress = 0.0
    let spin = SpinPlayback(clock:{now+progress},wall:{1000+progress})
    spin.accept("spin begin 0 1000000",in:web)
    for i in 0...10 {
        spin.accept("spin \(Double(i)/60) 10 20 1 \(png)",in:web)
        if i == 3 {
            let layer = host.layer?.sublayers?.first { $0 !== web.layer }
            let first = layer?.animation(forKey:"Cat.spin.poses") as? CAKeyframeAnimation
            check(first?.values?.count == 4, "开头 50 毫秒的四个姿势立即交给合成器")
        }
    }
    spin.display(web,now:now+0.0167)
    let surface = host.layer?.sublayers?.first { $0 !== web.layer }
    let motion = surface?.animation(forKey:"Cat.spin.poses") as? CAKeyframeAnimation
    check(motion?.calculationMode == .discrete && motion?.fillMode == .forwards &&
          motion?.isRemovedOnCompletion == false && web.layer?.opacity == 0,
          "预绘结束后保持末帧，避免恢复旧图")
    // Two final 60 Hz poses arrive after the preceding batch was scheduled.
    // Even if the UI thread stops just before the last two frames, both
    // must already be available to the compositor at their original times.
    progress = 0.080
    for i in 11...12 {
        spin.accept("spin \(Double(i)/60) 10 20 1 \(png)",in:web)
    }
    progress = 0.101
    spin.display(web,now:now+progress)
    let extended = surface?.animation(forKey:"Cat.spin.poses") as? CAKeyframeAnimation
    let originalStart: Double = (extended?.beginTime ?? 0) - now
    let originalSpan: Double = extended?.duration ?? 0
    let deadlines: [Double] = (extended?.keyTimes ?? []).map { originalStart + $0.doubleValue * originalSpan }
    check([11,12].allSatisfy { frame in
        deadlines.contains { abs($0 - Double(frame)/60) < 1e-6 }
    }, "最后一两帧也提前交给合成器，保留原时间戳")
    check(deadlines.count == extended?.values?.count && !deadlines.isEmpty &&
          zip(deadlines,deadlines.dropFirst()).allSatisfy { $0 < $1 },
          "追加末帧时不重复或倒放已提交的姿势")
    spin.display(web,now:now+0.215)
    check(surface?.contents != nil && surface?.animation(forKey:"Cat.spin.poses") == nil &&
          web.layer?.opacity == 0, "主线程恢复即取最新姿势并清除已播放动画")
    spin.display(web,now:now+0.41)
    check(web.layer?.opacity == 1 && surface?.superlayer == nil && surface?.contents == nil,
          "预绘超时恢复实时画布并释放图像")
    // Rejoin at 1.5 s after a 68 ms delay on the WebKit bridge. The pose
    // at 1.55 s is due already. The next one must not be shown too early.
    progress = 0.5
    spin.accept("spin begin 1.5 1000432",in:web)
    spin.accept("spin 1.55 10 20 1 \(png)",in:web)
    check(web.layer?.opacity == 0, "转晕恢复按已播时长和桥接延迟选择当前帧")
    spin.stop(web)
    for stamp in ["1000600","900000"] {
        spin.accept("spin begin 1.5 \(stamp)",in:web)
        spin.accept("spin 1.55 10 20 1 \(png)",in:web)
        check(web.layer?.opacity == 1,"墙钟异常不能提前播放预绘姿势")
        spin.display(web,now:now+0.56)
        check(web.layer?.opacity == 0,"墙钟异常仍按单调时钟推进动作")
        spin.stop(web)
    }
    spin.accept("spin begin 0 1000500 120",in:web)
    for i in 0...21 { spin.accept("spin \(Double(i)/120) 10 20 1 \(png)",in:web) }
    spin.display(web,now:now+progress+0.09)
    let high = surface?.animation(forKey:"Cat.spin.poses") as? CAKeyframeAnimation
    let firstDeadline: Double = (high?.beginTime ?? 0) - now - progress
    let span: Double = high?.duration ?? 0
    let times: [Double] = (high?.keyTimes ?? []).map { firstDeadline + $0.doubleValue * span }
    check(high?.preferredFrameRateRange.preferred == 120 &&
          (11...21).allSatisfy { i in times.contains { abs($0-Double(i)/120)<1e-6 } },
          "高刷合成器按原时间收到完整预绘队列，末帧不被截断")
    spin.stop(web)
    for cancel in [false,true] {
        spin.accept("spin begin 0 1000500 120",in:web)
        for i in 0...48 { spin.accept("spin \(Double(i)/120) 10 20 1 \(png)",in:web) }
        spin.display(web,now:now+progress+0.17)
        let batch = surface?.animation(forKey:"Cat.spin.poses") as? CAKeyframeAnimation
        let offset: Double = (batch?.beginTime ?? 0) - now - progress
        let duration: Double = batch?.duration ?? 0
        let tail: Double = offset + (batch?.keyTimes?.last?.doubleValue ?? 0) * duration
        check(abs(tail-0.4) < 0.00001, "提前交给系统的末帧保持原始显示时间")
        if cancel {
            let before = surface?.contents as AnyObject?
            spin.display(web,now:now+progress+0.19)
            check(before != nil && (surface?.contents as AnyObject?) === before,
                  "合成器正在播放的同一段动作无需逐帧重交位图")
            surface?.removeAnimation(forKey:"Cat.spin.poses")
            spin.display(web,now:now+progress+0.195)
            let resumed = surface?.animation(forKey:"Cat.spin.poses") as? CAKeyframeAnimation
            let first = (resumed?.beginTime ?? 0) - now - progress
            let end = first + (resumed?.keyTimes?.last?.doubleValue ?? 0) * (resumed?.duration ?? 0)
            check((surface?.contents as AnyObject?) !== before && abs(first-0.195)<0.00001 &&
                  abs(end-0.4)<0.00001 && web.layer?.opacity == 0,
                  "系统移除动画后立即恢复到当前姿势并保持原截止时间")
        }
        spin.display(web,now:now+progress+0.32)
        check(surface?.superlayer != nil && web.layer?.opacity == 0,
              "短暂失去网页回调时继续播放已有姿势")
        if cancel { spin.stop(web) }
        else { spin.display(web,now:now+progress+0.45) }
        check(surface?.superlayer == nil && surface?.contents == nil && web.layer?.opacity == 1,
              cancel ? "明确取消时立即卸下未播放的姿势" : "预绘耗尽后自动回退并释放图像")
    }
    for anchor in ["spin begin nan 1000500","spin begin -1 1000500","spin begin 1 inf",
                   "spin begin 0 1000500 0","spin begin 0 1000500 121","spin begin 0 1000500 nan"] {
        spin.accept(anchor,in:web)
        spin.accept("spin 0 10 20 1 \(png)",in:web)
        check(web.layer?.opacity == 1,"无效时间锚点保持实时画面")
    }
}
let releases = [
    CatRelease(tag_name:"v1.9.4",draft:false,prerelease:false,assets:[.init(name:"Cat-Windows-x64.zip")]),
    CatRelease(tag_name:"v1.9.3",draft:false,prerelease:false,assets:[.init(name:"Cat.zip")]),
    CatRelease(tag_name:"v2.0.0",draft:true,prerelease:false,assets:[.init(name:"Cat.zip")]),
    CatRelease(tag_name:"v1.10.0-beta",draft:false,prerelease:false,assets:[.init(name:"Cat.zip")]),
    CatRelease(tag_name:"3.0.0",draft:false,prerelease:true,assets:[.init(name:"Cat.zip")])
]
check(CatRelease.latestMac(in: releases)?.tag_name == "v1.9.3", "更新 · 仅 Windows 的新发布不会遮住 Mac 升级")
let mac110 = CatRelease(tag_name:"v1.10.0",draft:false,prerelease:false,assets:[.init(name:"Cat.zip")])
check(CatRelease.latestMac(in: [mac110] + releases)?.tag_name == "v1.10.0", "更新 · 独立于发布顺序的数字版本排序")
check(CatRelease.latestMac(in: [releases[0]]) == nil && CatRelease.latestMac(in: []) == nil,
      "更新 · 无有效 Mac 版本时不推断已是当前版本")
let releaseConfig = UpdateCheck.publicReleaseConfiguration()
check(!releaseConfig.httpShouldSetCookies && releaseConfig.httpCookieStorage == nil &&
      releaseConfig.urlCredentialStorage == nil && releaseConfig.urlCache == nil,
      "更新 · 公共版本查询不使用 Cookie、凭据库或本地缓存")
testMacUpdateState(check)
var classic = DesktopGesture()
_ = classic.sample("left",at:.zero,down:true,now:1,temporary:true)
check(classic.sample("",at:CGPoint(x:6,y:0),down:true,now:1.1) == "drag" &&
      classic.sample("",at:CGPoint(x:6,y:0),down:false,now:1.2) == "drop", "兼容模式保留普通拖动带出毛线球")
check(CatConfig().sizeLabel == "100%" && CatConfig.defaultSize == 48, "宠物默认大小为 100%")
let migrated = CatConfig.recover(Data(#"{"petting":true,"size":48}"#.utf8))
check(migrated.config.dragBall && !migrated.backup && !CatConfig().dragBall,"已有设置保留原拖动，新安装采用抓握")
testSound(check)
testSheetStep(check)
let c = CatConfig()
check(abs(c.cursorScale - 0.64) < 0.0001, "默认尺寸与 CatCursor 一致")
check(abs(c.sitDelay-1) < 0.001 && abs(c.lieDelay-2.2) < 0.001 && abs(c.sleepDelay-3.71725) < 0.001, "设置页反映上游休息时间")
let a = CGRect(x:0,y:0,width:1440,height:900)
let b = CGRect(x:-1280,y:120,width:1280,height:800)
check(ScreenMap.frame(for:CGPoint(x:-3,y:680),in:[a,b]) == b, "负原点外接屏")
check(ScreenMap.frame(for:CGPoint(x:0,y:680),in:[a,b]) == a, "主屏边缘")
check(ScreenMap.frame(for:CGPoint(x:-40,y:8),in:[a,b]) == a, "屏幕缝隙选择最近一侧")
check(ScreenMap.frame(for:.zero,in:[]) == nil, "无屏幕")
let invalid = [CGRect.zero, CGRect(x:10,y:10,width:-10,height:11)]
check(ScreenMap.frame(for:.zero,in:invalid) == nil &&
      ScreenMap.frame(for:CGPoint(x:-10,y:0),in:invalid+[a]) == a, "切屏时跳过无效区域")
let above = a.offsetBy(dx:0,dy:a.height)
let seam = CGPoint(x:120,y:a.maxY)
check(ScreenMap.contains(seam,in:a) && !ScreenMap.contains(seam,in:above) &&
      ScreenMap.frame(for:seam,in:[above,a]) == a, "纵向接缝的缓存与实际屏幕一致")
do {
    var input=DragFrameInput()
    let first=input.append("a",epoch:"e;",at:1)
    let duplicate=input.append("a",epoch:"e;",at:1.001)
    let changed=input.append("b",epoch:"e;",at:1.015625)
    check(first==nil && duplicate==nil && changed==nil,"普通拖球等候同一帧绘制，只合并相同坐标")
    let last=input.take(at:1.03125), empty=input.take()
    check(last=="e;input(a,31.25);input(b,15.625);" && empty==nil,"每个拖球点保留实际时间差且只发送一次")
    var burst=[String]()
    for i in 0..<1000 {
        if let batch=input.append(String(i),epoch:"a;",at:Double(i)/1000) {burst.append(batch)}
    }
    if let tail=input.append("end",epoch:"b;",at:1) {burst.append(tail)}
    let sequence=burst.flatMap{$0.components(separatedBy:"input(").dropFirst().compactMap{Int($0.prefix(while:{$0 != ","}))}}
    check(burst.count==32 && sequence==Array(0..<1000) && input.take(at:1)=="b;input(end,0.0);",
          "千次拖球坐标顺序完整，批次有界，切换手势前发送尾点")
    _=input.append("c",epoch:"e;",at:2)
    input.cancel()
    let cancelled=input.take()
    check(cancelled==nil,"切屏、取消手势或隐藏宠物后不重放旧拖动坐标")
}
var wheel = ScrollBatch()
let packets = (0..<1000).map { "input(32,88,'black',0.64,'scroll',\($0),\(10-$0%20))" }
var batches = packets.compactMap { wheel.append($0) }
if let remainder = wheel.drain() { batches.append(remainder) }
check(batches.first == packets[0] && batches.count < 70 &&
      batches.joined(separator:";") == packets.joined(separator:";"), "千次滚轮输入保持首包即时且顺序、幅度和方向完整")
check(wheel.drain() == nil && wheel.append("next") == "next", "下一帧无残留滚轮输入")
check(CatConfig().volume == 0.5 && CatConfig.recover(Data("{}".utf8)).config.volume == 0.5, "新配置和缺少音量的旧配置默认 50%")
check(CatConfig.recover(Data(#"{"volume":0.65}"#.utf8)).config.volume == 0.65, "已有音量不被默认值覆盖")
var settings = CatConfig(black:true,variant:"dog",speed:1.8,soundEnabled:false,volume:0.23,excluded:["test":"App"])
settings.size = 60
settings.resetInteraction()
check(settings.size == 60 && settings.speed == 1 && settings.black && settings.variant == "dog" &&
      !settings.soundEnabled && settings.volume == 0.23 && settings.excluded["test"] == "App",
      "重置跟随与互动时保留宠物、大小、声音与排除列表")
let stacked = CGRect(x: 0, y: a.maxY, width: a.width, height: 900)
let joint = CGPoint(x: 80, y: a.maxY)
check(ScreenMap.contains(joint, in:a) && !ScreenMap.contains(joint, in:stacked) &&
      ScreenMap.frame(for:joint,in:[stacked,a]) == a, "纵向拼接屏的缓存、定位和点击热区使用相同边界")
check(ScreenMap.contains(CGPoint(x:80, y:a.maxY+0.25), in:stacked) &&
      !ScreenMap.contains(CGPoint(x:a.maxX,y:80), in:a), "分数坐标进入上屏，右缘归右屏")
check(ScreenMap.cocoaPoint(CGPoint(x:-620,y:80),primary:a) == CGPoint(x:-620,y:820), "跨屏按下时取事件热点")
check(ScreenMap.viewport(for:a,backingScale:2) == "{width:1440.0,height:900.0,dpr:2.0}" &&
      ScreenMap.viewport(for:b,backingScale:1) == "{width:1280.0,height:800.0,dpr:1.0}" &&
      ScreenMap.viewport(for:.zero,backingScale:2) == "null" &&
      ScreenMap.viewport(for:a,backingScale:.nan) == "null", "换屏按目标屏幕尺寸和倍率等待 WebKit 首帧")
check(RendererStatus.current(["generation":"3","text":"drawn"],generation:3) == "drawn" &&
      RendererStatus.current(["generation":"1","text":"error:outdated"],generation:3) == nil &&
      RendererStatus.current(["generation":"2","text":"drawn"],generation:3) == nil &&
      RendererStatus.current("drawn",generation:3) == nil &&
      RendererStatus.current(["generation":"3"],generation:3) == nil,
      "旧页面的异常、首帧与不完整消息不能影响重载后的新页面")
var power = DesktopPowerState()
power.screensAsleep = true
power.systemAsleep = true
power.screensAsleep = false
check(power.sleeping, "屏幕先唤醒时继续等待系统唤醒")
power.screensAsleep = true
power.systemAsleep = false
check(power.sleeping, "系统先唤醒时继续等待屏幕唤醒")
power.screensAsleep = false
check(!power.sleeping, "系统和屏幕都唤醒后恢复桌面")
var watch = DesktopFrameWatch()
check(!watch.expired(at: 50), "桌面 · 视图未启动时不计时")
watch.observe(at: 50)
check(!watch.expired(at:59.9) && watch.expired(at:60), "桌面 · 10 秒没有首帧或绘制报告才超时")
watch.observe(at:60)
check(!watch.expired(at:65), "桌面 · 报告到达后重新计时")
watch.suspend()
check(!watch.expired(at:200), "桌面 · 暂停、遮挡或切换显示器时不误报")
let ballRect = CGRect(x:-120,y:20,width:20,height:20)
let corners = [CGPoint(x:-119,y:21),CGPoint(x:-101,y:21),CGPoint(x:-119,y:39),CGPoint(x:-101,y:39)]
check(corners.allSatisfy { !ToyHitArea.contains($0,in:ballRect) &&
      ToyHitArea.passesThrough($0,in:ballRect,pressed:false) }, "毛线球 · 透明四角在鼠标按下前开启穿透")
let ballCenter = CGPoint(x:-110,y:30)
check(ToyHitArea.contains(ballCenter,in:ballRect) &&
      !ToyHitArea.passesThrough(ballCenter,in:ballRect,pressed:false) &&
      ToyHitArea.passesThrough(ballCenter,in:ballRect,pressed:true), "毛线球 · 球心允许按下，其他窗口开始的拖动可穿过")
var gesture = DesktopGesture()
let tap = gesture.sample("left",at:.zero,down:true,now:0,allowDrag:false)
let continued = gesture.sample("",at:ballCenter,down:true,now:0.5,allowDrag:true)
check(tap == "left" && continued.isEmpty && !gesture.pressed,
      "抓握 · 按下时禁用拖动，途中开启仍只触发点按")
_ = gesture.sample("left",at:ballCenter,down:true,now:1,hit:.ball,allowDrag:false)
let pull = gesture.sample("",at:.zero,down:true,now:1.1,allowDrag:false)
check(pull == "drag" && gesture.dragging, "抓握 · 禁用一般拖动不影响拖球")
let wheelDrop = gesture.commands("scroll",at:.zero,down:false,now:1.3,hit:.pointer,allowDrag:false)
check(wheelDrop == ["drop","scroll"] && !gesture.pressed, "拖球松开与滚轮同一采样仍按顺序传递")
_ = gesture.sample("left",at:.zero,down:true,now:1)
let pressWheel = gesture.commands("scroll",at:.zero,down:true,now:1.22,hit:.pointer,allowDrag:true)
let releaseMiddle = gesture.commands("both",at:.zero,down:false,now:1.24,hit:.pointer,allowDrag:true)
check(pressWheel == ["hold","scroll"] && releaseMiddle == ["release","both"] && !gesture.pressed,
      "长按边界的滚轮、松手时的中键均不会丢失")
_ = gesture.sample("left",at:.zero,down:true,now:2)
_ = gesture.sample("",at:ballCenter,down:true,now:2.1)
let disabledHold = gesture.sample("",at:ballCenter,down:true,now:2.2,allowDrag:false)
let resumed = gesture.sample("",at:ballCenter,down:true,now:2.7,allowDrag:true)
check(disabledHold == "release" && resumed.isEmpty && !gesture.pressed, "关闭拖动立即释放，重新开启不认领旧按压")
_ = gesture.sample("left",at:ballCenter,down:true,now:3,hit:.tail)
_ = gesture.sample("",at:.zero,down:true,now:3.1)
let lost = gesture.sample("cancel",at:.zero,down:false,now:3.2)
check(lost == "cancel" && !gesture.pressed, "拉线中断时传递取消，不产生抛球")
let user = AppModel(defaults:nil)
user.config.black = true
user.config.volume = 0.33
user.config.fullRoll = true
let roundTrip = try JSONDecoder().decode(CatConfig.self,from:JSONEncoder().encode(user.config))
check(roundTrip == user.config && roundTrip.volume == 0.33, "保留现有设置和声音参数")
let oldPreferences = CatConfig.recover(Data(#"{"black":true,"volume":0.33,"soundEnabled":false}"#.utf8))
check(oldPreferences.config.choice == "black" && oldPreferences.config.volume == 0.33 &&
      !oldPreferences.config.soundEnabled && !oldPreferences.config.outlineBlack &&
      oldPreferences.config.fullRoll == nil && !oldPreferences.backup, "设置 · 旧版缺字段仍保留用户选择")
let damaged = Data(#"{"variant":"dog","size":1024,"speed":"bad","excluded":{"app":"App"},"rest":0,"outlineBlack":true,"soundEnabled":false}"#.utf8)
let recovered = CatConfig.recover(damaged)
check(recovered.backup && recovered.config.choice == "dog" && recovered.config.size == 105 &&
      recovered.config.rest == 0.5 && recovered.config.speed == 1 && !recovered.config.soundEnabled &&
      recovered.config.excluded == ["app":"App"] && recovered.config.outlineBlack,
      "设置 · 仅修复有问题的字段并限制到界面允许的范围")
check(CatConfig.recover(Data("broken".utf8)).backup, "设置 · 语法损坏应保留原始内容")
check(recovered.config.cursorOptions.contains("\"outlineBlack\":true"), "设置 · 描边偏好传到画布")
check(CatConfig.recover(Data(#"{"black":0}"#.utf8)).backup, "设置 · 数字零误写为布尔值时保留备份")
let numericStripe = CatConfig.recover(Data(#"{"stripes":{"black":{"on":0},"orange":{"on":1}}}"#.utf8))
check(numericStripe.backup && !numericStripe.config.stripe(for:"black").on &&
      numericStripe.config.stripe(for:"orange").on, "设置 · 条纹开关误写成数字时备份原值并恢复各自默认值")
let partial = CatConfig.recover(Data(#"{"off":["click",8,null,{},"scroll","spin","purr","meow"],"excluded":{"org.a":"A","org.b":8,"org.c":"C"}}"#.utf8))
check(partial.backup && partial.config.disabledActions == ["click","scroll","purr","meow"] &&
      partial.config.excluded == ["org.a":"A","org.c":"C"], "动作与排除列表逐项恢复，单项错误不清除其他有效项")
let partialSaved = CatConfig.recover(try JSONEncoder().encode(partial.config))
check(!partialSaved.backup && partialSaved.config == partial.config, "恢复后的动作和排除列表可正常保存再读")
let blockedDemos: [LabDemo] = [.left,.right,.both,.roll,.meow,.purr]
check(LabDemo.allCases.filter { !$0.available(in:partial.config) } == blockedDemos,
      "关闭模拟输入后相应试玩按钮不可触发，其他演示可用")
var allOff = CatConfig()
for action in CursorAction.allCases { allOff.setEnabled(false,for:action) }
let freeDemos: [LabDemo] = [.move,.stretch,.loading,.change]
check(LabDemo.allCases.filter { $0.available(in:allOff) } == freeDemos && CatAction.allCases.count == 16,
      "关闭所有自动反应后仍保留移动、玩具、加载、切换与完整图鉴")
var custom = CatConfig()
check(custom.mark == .system && custom.disabledActions.isEmpty, "保持既有指针和默认互动")
check(custom.markerPreviewScript(displayScale:2) == nil, "系统指针不生成标记位图")
check(PetModel.all[0].variants.filter { custom.stripe(for: $0.id).on }.map(\.id) == ["orange", "cat-brown"],
      "条纹 · 只在橘色和棕色短毛猫上默认开启")
for action in CursorAction.allCases {
    custom.setEnabled(false, for: action)
    custom.setEnabled(false, for: action)
    check(custom.disabledActions == [action.rawValue], "动作单独关闭且去重 · " + action.rawValue)
    custom.setEnabled(true, for: action)
}
custom.select("cat-grey")
custom.select("dog-golden")
let remembered = custom.choice(for: PetModel.all[0])
custom.select(remembered)
custom.select("unknown")
check(custom.choice == "cat-grey" && custom.choice(for: PetModel.all[3]) == "dog-golden",
      "切换物种恢复上次毛色并忽略未知选择")
custom.mark = .paw
custom.ink = ["paw":"#1133AF","dot":"#00aa88"]
custom.stripes = ["cat-grey":CatStripe(on:true, ink:"#112233"),"orange":CatStripe(on:false)]
custom.setEnabled(false, for: .drag)
custom.setEnabled(false, for: .purr)
custom.excluded = ["private.app":"Private"]
let previewRequest = custom.markerPreviewScript(displayScale:2) ?? ""
check(previewRequest.contains("muciMarkPreview") && previewRequest.contains("#1133AF") &&
      !previewRequest.contains("private.app") && !previewRequest.contains("#00aa88") &&
      custom.markerPreviewScript(displayScale:0) == nil,
      "预览仅使用当前标记及毛色，不传排除表或其他样式的颜色")
let savedCustom = CatConfig.recover(try JSONEncoder().encode(custom))
check(!savedCustom.backup && savedCustom.config == custom &&
      savedCustom.config.disabledActions == ["drag","purr"], "上次毛色、条纹、两个标记颜色和互动设置保存后重载")
let options = try JSONSerialization.jsonObject(with:Data(custom.cursorOptions.utf8)) as? [String:Any]
let swatches = try JSONDecoder().decode([String:CatStripe].self, from:Data(custom.stripeJSON.utf8))
check(options?["excluded"] == nil && options?["last"] == nil && options?["mark"] as? String == "paw" &&
      options?["off"] as? [String] == ["drag","purr"] && options?["ink"] as? [String:String] == custom.ink &&
      swatches == custom.stripes, "仅将绘制和动作配置传给页面，图鉴使用相同的条纹值")
custom.enableAll()
check(custom.disabledActions.isEmpty && custom.petting, "全部启用包含旧版抚摸开关")
let repaired = CatConfig.recover(Data(##"{"size":-1,"petting":false,"off":["drag","drag","bad"],"mark":"bad","last":{"cat":"dog","dog":"dog-grey"},"ink":{"dot":"bad","paw":"#00Bc98"},"stripes":{"cat-grey":{"on":true,"ink":"#FF00zz"},"dog":{"on":true,"outline":false},"unknown":{"on":true},"black":{"on":true,"ink":"#112233"},"orange":{"on":3}}}"##.utf8))
check(repaired.backup && repaired.config.mark == .system && repaired.config.size == 30 &&
      abs(repaired.config.cursorScale - 0.4) < 0.0001 && repaired.config.last == ["dog":"dog-grey"] &&
      repaired.config.ink == ["paw":"#00Bc98"] && repaired.config.disabledActions == ["drag","purr"] &&
      repaired.config.stripes["unknown"] == nil && repaired.config.stripe(for:"dog") == CatStripe(on:true,outline:false) && repaired.config.stripe(for:"cat-grey") == CatStripe(on:true) &&
      repaired.config.stripe(for:"orange").on && repaired.config.stripe(for:"black").ink == "#112233",
      "独立修复无效标记、毛色、颜色和开关，保留其他外观")
let testSuite = "Cat.Test." + UUID().uuidString
if let store = UserDefaults(suiteName:testSuite) {
    defer { store.removePersistentDomain(forName:testSuite) }
    let key = "MuciCat.Settings.v1"
    let fresh = AppModel(defaults:store)
    check(fresh.config.choice == "black" && fresh.config.volume == 0.5 && fresh.desktopEnabled, "首次启动 · 黑色短毛猫、音量 50%、桌面跟随")
    fresh.desktopEnabled = false
    fresh.config.select("orange")
    fresh.config.volume = 0.37
    let saved = AppModel(defaults:store)
    check(!saved.desktopEnabled && saved.config.choice == "orange" && saved.config.volume == 0.37, "重新启动 · 记住跟随开关、毛色和音量")
    saved.desktopEnabled = true
    store.set(damaged,forKey:key)
    let local = AppModel(defaults:store)
    check(store.data(forKey:key) == damaged && store.data(forKey:key+".recovery") == damaged,
          "设置 · 首次读取损坏数据时不覆盖原始记录")
    local.config.speed = 1.5
    let reopened = AppModel(defaults:store)
    check(reopened.config.speed == 1.5 && reopened.config.choice == "dog" &&
          reopened.config.outlineBlack && store.data(forKey:key+".recovery") == damaged,
          "设置 · 编辑后重新加载并保留原始备份")
} else { check(false, "创建独立测试偏好失败") }
do {
    // Marker selection is authoritative, including on upgrade from the old
    // two-control UI. Existing settings must not trigger a recovery warning.
    for (name,replace) in [("paw",true),("dot",true),("system",false)] {
        let old = Data("{\"mark\":\"\(name)\",\"replaceArrow\":\(!replace),\"speed\":1.25}".utf8)
        let decoded = CatConfig.recover(old)
        let opts = try! JSONSerialization.jsonObject(with:Data(decoded.config.cursorOptions.utf8)) as! [String:Any]
        check(!decoded.backup && decoded.config.speed == 1.25 && decoded.config.replaceArrow == replace &&
              opts["replaceArrow"] as? Bool == replace, "旧设置用光标样式决定替换 \(name)")
    }
    let denied = PointerLease(hide:{false},show:{fatalError("未隐藏的指针不需要恢复")})
    denied.renew(1);denied.update(1.1,eligible:true);denied.release()
    check(!denied.hidden,"不支持替换时保留系统指针")
    var hides=0, shows=0
    let lease=PointerLease(hide:{hides+=1;return true},show:{shows+=1;return true})
    lease.update(1,eligible:true)
    check(!lease.hidden && hides==0,"未收到有效标记时保留箭头")
    lease.renew(1);lease.update(1.1,eligible:true);lease.renew(1.2);lease.update(1.4,eligible:true)
    check(lease.hidden && hides==1,"更新绘制反馈不会叠加隐藏计数")
    lease.update(1.81,eligible:true);lease.release()
    check(!lease.hidden && shows==1,"中断反馈后恢复一次箭头")
    lease.renew(2);lease.update(2.1,eligible:true);lease.update(2.11,eligible:false)
    check(!lease.hidden && shows==2,"切出普通箭头立即恢复")
    var c=CatConfig()
    c.distance=32;c.dragBall=true;c.excluded=["keep":"保留"]
    c.classicEdit(##"{"coat":"cat-grey","mark":"dot","size":62.5,"off":["purr","meow"],"ink":{"paw":"#abcdef"},"audio":false,"avoidText":true,"distance":5,"excluded":{}}"##)
    check(c.choice=="cat-grey" && c.size==62.5 && c.mark == .dot && c.avoidText && c.replaceArrow &&
        c.disabledActions==["purr","meow"] && !c.soundEnabled && c.ink["paw"]=="#abcdef","经典页更新指定字段")
    check(c.excluded==["keep":"保留"] && c.distance==32 && c.dragBall,"经典页保留桌面扩展")
    c.classicEdit(#"{"mark":"paw","ink":{"paw":null},"off":[]}"#)
    check(c.replaceArrow && c.ink["paw"]==nil && c.disabledActions.isEmpty,"经典模式切换爪印与清空颜色")
    let recovered=try! JSONDecoder().decode(CatConfig.self,from:JSONEncoder().encode(c))
    check(c==recovered && recovered.mark == .paw && recovered.replaceArrow,"经典模式跨启动保留")
    c.classicEdit(#"{"mark":"system","replaceArrow":true}"#)
    check(!c.replaceArrow && c.mark == .system,"系统样式始终恢复指针")
    var styles = CatConfig()
    for id in PetModel.all.flatMap(\.variants).map(\.id) where id != "black" {
        styles.classicEdit(##"{"stripes":{"\##(id)":{"on":true,"ink":"#112233"}}}"##)
        styles.classicEdit(#"{"stripes":{"\#(id)":{"outline":false}}}"#)
    }
    let savedStyles = CatConfig.recover(try! JSONEncoder().encode(styles)).config
    check(savedStyles.stripes.count == 65 && savedStyles.stripes.values.allSatisfy {
        $0 == CatStripe(on:true,ink:"#112233",outline:false)
    }, "所有非黑猫外观独立保存条纹、颜色和描边")
    c.stripes["orange"] = CatStripe(on:true, ink:"#1C7FC4")
    c.classicEdit(##"{"coat":"black","outlineBlack":true,"stripes":{"black":{"on":true,"ink":"#AA22BB"}}}"##)
    check(c.outlineBlack && c.stripe(for:"black") == CatStripe(on:true, ink:"#AA22BB") &&
        c.stripe(for:"orange") == CatStripe(on:true, ink:"#1C7FC4"), "试玩场外观细节 · 保留其他毛色和已有配色")
    c.classicEdit(#"{"stripes":{"black":{"on":false}},"outlineBlack":false}"#)
    check(!c.outlineBlack && c.stripe(for:"black") == CatStripe(on:false, ink:"#AA22BB"), "仅切换条纹时保留该毛色保存的条纹色")
    c.classicEdit(#"{"coat":"black","size":48,"mark":"paw","audio":false,"avoidText":true,"busyCursor":true}"#)
    check(c.choice=="black" && c.sizeLabel=="100%" && c.avoidText && c.mark == .paw && !c.soundEnabled &&
          c.dragBall && c.distance==32 && c.excluded==["keep":"保留"] && c.stripe(for:"black").ink=="#AA22BB",
          "恢复默认保留自定义颜色、互动参数和应用设置")
}
do {
    // Source pixels are premultiplied RGBA. A shift of the same edge by an
    // integral number of pixels must never change its AA or leave a trail.
    func raster(_ f: (Int,Int) -> UInt32) -> [UInt32] {
        (0..<81).map { f($0 % 9,$0 / 9) }
    }
    func smooth(_ image:[UInt32]) -> [UInt32] {
        var result=image
        result.withUnsafeMutableBufferPointer { SpriteCoverage.smooth($0,width:9,height:9) }
        return result
    }
    let base:UInt32=0xff050505, eye:UInt32=0xff1dbbee
    let edge=raster { x,y in x>=y ? base : 0 }
    let aa=smooth(edge)
    let shifted=smooth(raster { x,y in x>y ? base : 0 })
    check(aa[40]>>24 < 255 && aa[40]>>24 > 190 && aa[39]>>24 > 0 &&
          (aa[40]>>24)+(aa[39]>>24)==255, "斜边两侧平滑且总覆盖率不变")
    check(aa[40]==shifted[41] && aa[39]==shifted[40] && aa==smooth(edge),
          "轮廓随原图整像素平移，重复绘制不会产生残影")
    let dark=raster { x,y in x>=y ? eye : base }
    let iris=smooth(dark)
    check(iris[40] != eye && iris[39] != base && iris[42]==eye && iris[37]==base &&
          iris.allSatisfy{$0>>24 == 255}, "眼圈边缘平滑，纯色区域与不透明度保持原样")
    let axis=raster { x,_ in x==4 ? eye : base }
    check(smooth(axis)==axis, "单像素直线与实色区域不被模糊")
    let diagonal=raster { x,y in x==y ? eye : base }
    check(smooth(diagonal)[40]==eye && aa[39]&255 <= aa[39]>>24, "保留单像素斜线中心和预乘透明边")
    let flip=smooth(Array(edge.reversed()))
    check(Array(aa.reversed())==flip, "边缘结果不依赖像素扫描顺序")
}
print("Swift",count-failed,"/",count)
exit(failed == 0 ? 0 : 1)
