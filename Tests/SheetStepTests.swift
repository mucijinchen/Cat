import Foundation

/// 模拟图鉴的拖动、暂停和步进，不启动窗口。
func testSheetStep(_ check: (Bool,String) -> Void) {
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
    let grid = SheetPlayback(playing:false,rate:1,origin:0,offset:0,duration:4)
    let end = grid.scrubbed(4,action:nil)
    check(equal(grid.stepped(0,by:-1,action:nil),end) &&
          equal(grid.position(grid.stepped(end,by:1,action:nil)),0) &&
          equal(grid.stepped(12,by:-1,action:nil),12-1/60) &&
          equal(grid.stepped(12,by:1,action:nil),12+1/60),
          "图鉴 · 总览按 1/60 秒步进，跨过四秒时不重启其他动作")
}
