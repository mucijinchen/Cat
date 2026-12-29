import Foundation

/// 模拟图鉴的拖动、暂停和步进，不启动窗口。
func testSheetStep(_ check: (Bool,String) -> Void) {
    testLabPointerCapture(check)
    testDetailPlayback(check)
    func equal(_ a: Double, _ b: Double) -> Bool { abs(a-b) < 1e-9 }
    var endpoints = true, adjacent = true, middle = true, counter = true
    var loops = true, backwards = true, interpolation = true, changingRate = true
    for action in CatAction.allCases {
        let duration = action.duration, count = action.frames
        let player = SheetPlayback(playing:true,rate:0.25,origin:13,offset:0,duration:duration)
        func start(_ frame: Int) -> Double { Double(frame)*duration/Double(count) }
        func step(_ time: Double, _ delta: Int) -> Double {
            player.stepped(time,by:delta,action:action)
        }
        for value in [duration.nextDown,duration,duration+1] {
            let last = player.scrubbed(value,action:action)
            endpoints = endpoints && equal(last,start(count-1)) &&
                SheetPlayback.frameIndex(last,action:action) == count-1
            adjacent = adjacent && equal(step(last,1),0) && equal(step(last,-1),start(count-2))
        }
        endpoints = endpoints && player.scrubbed(-1,action:action) == 0
        adjacent = adjacent && equal(step(0,-1),start(count-1)) && equal(step(0,1),start(1))
        for i in 0..<count {
            let between = (Double(i)+0.63)*duration/Double(count)
            let current = player.elapsed(at:13+4*(between+27*duration))
            let paused = step(current,0)
            middle = middle && equal(paused,start(i)) && equal(player.scrubbed(between,action:action),start(i)) &&
                equal(step(current,-1),start((i+count-1)%count)) && equal(step(current,1),start((i+1)%count))
            counter = counter && SheetPlayback.frameIndex(paused,action:action) == i
            interpolation = interpolation && equal(player.position(current),between) && !equal(between,paused)
            let half = SheetPlayback(playing:true,rate:0.5,origin:50,offset:current,duration:duration)
            changingRate = changingRate && equal(half.position(half.elapsed(at:50)),between) &&
                equal(half.elapsed(at:50.17)-current,0.085)
        }
        var forward = 0.0, back = 0.0
        for i in 1...(20*count) {
            forward = step(forward,1)
            back = step(back,-1)
            loops = loops && equal(forward,start(i%count))
            backwards = backwards && equal(back,start((count-i%count)%count))
        }
        for lap in 1...40 {
            loops = loops && equal(step(Double(lap)*duration,0),0)
        }
        backwards = backwards && equal(step(start(1),-3*count-2),start(count-1))
    }
    check(endpoints, "图鉴 · 16 项拖到最右均显示最后一帧姿势，最左显示首帧")
    check(adjacent, "图鉴 · 首尾双向步进不重复末帧或跳过首帧")
    check(middle, "图鉴 · 帧内暂停和拖动对齐当前帧，前后步进各移动一帧")
    check(counter, "图鉴 · 暂停时每一帧的姿势与帧号相符")
    check(loops, "图鉴 · 逐帧前进 20 轮不累积误差，整圈播放回到首帧")
    check(backwards, "图鉴 · 连续倒退 20 轮和多圈负向步进")
    check(interpolation, "图鉴 · 0.25 倍正常播放保留帧间插值")
    check(changingRate, "图鉴 · 切换 0.25 到 0.5 倍时保留子帧进度")
    let player = SheetPlayer()
    for action in CatAction.allCases {
        player.choose(action)
        let start = player.playback.origin
        player.step(1)
        player.choose(action)
        check(player.action == action && player.playback.playing && player.playback.offset == 0 &&
              player.playback.origin >= start && player.playback.duration == action.duration,
              "原位播放和重播 · " + action.title)
    }
    player.choose(nil,play:false)
    check(!player.playback.playing && player.action == nil, "返回试玩场后停止特写")
    let grid = SheetPlayback(playing:false,rate:1,origin:0,offset:0,duration:4)
    let end = grid.scrubbed(4,action:nil)
    check(equal(grid.stepped(0,by:-1,action:nil),end) &&
          equal(grid.position(grid.stepped(end,by:1,action:nil)),0) &&
          equal(grid.stepped(12,by:-1,action:nil),12-1/60) &&
          equal(grid.stepped(12,by:1,action:nil),12+1/60),
          "图鉴 · 总览按 1/60 秒步进，跨过四秒时不重启其他动作")
}

private func testDetailPlayback(_ check: (Bool,String) -> Void) {
    func near(_ a: Double, _ b: Double) -> Bool { abs(a-b) < 1e-8 }
    let singles: [CatAction] = [.lie,.wake,.left,.right,.both,.spin,.purr,.meow]
    var timings = true, boundaries = true, counter = true, resume = true
    for action in CatAction.allCases {
        let oneShot = singles.contains(action)
        let d = action.duration, n = action.frames, hold = action.previewEndHold
        let span = d + hold
        let p = SheetPlayback(playing:true,rate:1,origin:0,offset:0,duration:d,endHold:hold)
        timings = timings && hold == (oneShot ? 0.6 : 0)
        func frameTime(_ i: Int) -> Double {
            Double(i) * d / Double(oneShot ? n-1 : n)
        }
        func frame(_ t: Double) -> Int {
            SheetPlayback.frameIndex(p.position(t), action:action, endHold:hold)
        }
        for i in 0..<n {
            let t = frameTime(i)
            counter = counter && frame(t) == i && near(p.scrubbed(t, action:action),t)
            boundaries = boundaries && near(p.stepped(t, by:1, action:action),frameTime((i+1)%n)) &&
                near(p.stepped(t, by:-1, action:action),frameTime((i+n-1)%n))
        }
        for lap in 1...40 {
            timings = timings && near(p.position(Double(lap)*span),0)
        }
        if !oneShot {
            timings = timings && near(p.position(d),0)
            continue
        }
        let interval = d / Double(n-1)
        counter = counter && frame(0.49*interval) == 0 && frame(0.51*interval) == 1
        for t in [d,d+0.1,d+0.599,17*span+d+0.42] {
            timings = timings && near(p.position(t),d) && frame(t) == n-1
            boundaries = boundaries && near(p.stepped(t,by:1,action:action),0) &&
                near(p.stepped(t,by:-1,action:action),d-interval)
        }
        for speed in SheetPlayback.rates {
            let paused = p.pausedOffset(d+0.4, action:action)
            let next = SheetPlayback(playing:true,rate:speed,origin:10,offset:paused,duration:d,endHold:hold)
            resume = resume && near(next.position(next.elapsed(at:10+0.19/speed)),d) &&
                near(next.position(next.elapsed(at:10+0.21/speed)),0.01)
        }
    }
    check(timings, "图鉴特写 · 八个单次动作末帧停留 0.6 秒，循环动作与总览不延长")
    check(boundaries, "图鉴特写 · 动作结束和停留期间双向步进，首尾不重复")
    check(counter, "图鉴特写 · 每帧采样、拖动和帧号一致，单次动作按最近帧对齐")
    check(resume, "图鉴特写 · 停留中暂停，再按三种倍速继续保留剩余时间")
}

/// Exercise ownership independently of real user input. The native display
/// link samples the button mask on a different schedule from mouseUp.
private func testLabPointerCapture(_ check: (Bool,String) -> Void) {
    var config = CatConfig()
    let original = config.pet.id
    config.select("cat-grey")
    check(LabDemo.allCases.allSatisfy { $0.canContinue(from: original, in: config) },
          "试玩场 · 同物种换毛色保留演示")
    config.select("dog")
    check(LabDemo.allCases.filter { $0.canContinue(from: original, in: config) } == [.change],
          "试玩场 · 换物种停用旧按压和演示，保留主动切换宠物")
    config.setEnabled(false, for: .scroll)
    check(!LabDemo.roll.canContinue(from: config.pet.id, in: config),
          "试玩场 · 途中关闭反应时停止对应演示")
    var pointer = LabPointerCapture()
    check(!pointer.begin(-1) && !pointer.begin(3) && !pointer.active,
          "试玩场 · 非主键、副键和中键不参与抓取")
    for button in 0...2 {
        let bit = 1 << button
        let first = pointer.begin(button)
        let stillHeld = pointer.held(in: bit) && pointer.held(in: 7)
        let other = (button + 1) % 3
        let conflict = pointer.begin(other)
        let wrongUp = pointer.end(other)
        check(first && stillHeld && !conflict && !wrongUp && pointer.owner == button,
              "试玩场 · 其他按键不会接管或放开按键 \(button) 的拖动")
        let firstGap = pointer.missedRelease(buttons: 0, at: 1)
        let shortGap = pointer.missedRelease(buttons: 0, at: 1.06)
        let recovered = pointer.missedRelease(buttons: bit, at: 1.09)
        let nextGap = pointer.missedRelease(buttons: 7 ^ bit, at: 1.12)
        let confirmed = pointer.missedRelease(buttons: 7 ^ bit, at: 1.22)
        check(!firstGap && !shortGap && !recovered && !nextGap && confirmed,
              "试玩场 · 短时不同步不误抛，持续漏松按键 \(button) 能检测")
        pointer.cancel()
        let stale = pointer.end(button)
        let restart = pointer.begin(button)
        let released = pointer.end(button)
        check(!stale && restart && released && !pointer.active && !pointer.end(button),
              "试玩场 · 取消后拒绝过期松键并可正常重新抓取 \(button)")
    }
}
