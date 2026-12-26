import Foundation

func testSound(_ check: (Bool, String) -> Void) {
    func sample(_ v: Float?, _ muted: Bool? = false) -> OutputReading {
        OutputReading(level: v, muted: muted)
    }
    check(sample(0).voice(after: sample(0.2)) == -1 && sample(0.5, true).voice(after: sample(0.5)) == -1,
          "音量 · 静音与零音量只发送动画指令")
    check(sample(0.2).voice(after: sample(0.4)) == 0 && sample(0.6).voice(after: sample(0.4)) == 1,
          "音量 · 正常调低轻叫与调高响叫保留")
    check(sample(0.5).voice(after: sample(0.5, true)) == 1, "音量 · 同音量恢复时可发声")
    var gate = VolumeGate()
    gate.bind(sample(0.4), at: 0, switching: false)
    let speaker = gate.generation
    check(!gate.update(sample(0.4), from: speaker, at: 0.01), "音量 · 首次同步安静")
    check(!gate.update(sample(0.400001), from: speaker, at: 0.05), "音量 · 忽略浮点抖动")
    check(gate.update(sample(0.5), from: speaker, at: 0.3), "音量 · 调高触发")
    check(!gate.update(sample(0.6), from: speaker, at: 0.6), "音量 · 连续按键不叠音")
    check(!gate.update(sample(0.6), from: speaker, at: 1.2), "音量 · 限频期间更新基准值")
    check(gate.update(sample(0.5), from: speaker, at: 1.4), "音量 · 调低触发")
    gate.bind(sample(0.9), at: 2, switching: true)
    let headset = gate.generation
    check(!gate.update(sample(0.7), from: headset, at: 2.1), "音量 · 蓝牙初始恢复安静")
    check(!gate.update(sample(0.5), from: speaker, at: 2.6) && gate.reading == sample(0.7),
          "音量 · 丢弃旧设备延迟回调")
    check(!gate.update(sample(0.7), from: headset, at: 2.7), "音量 · 切换设备后基准正确")
    check(gate.update(sample(0), from: headset, at: 2.9) && gate.reading?.silent == true,
          "音量 · 音量为零只触发动画")
    check(gate.update(sample(0.3), from: headset, at: 3.1), "音量 · 从零恢复可立即播放")
    check(gate.update(sample(0.3, true), from: headset, at: 4) && gate.reading?.silent == true,
          "音量 · 静音只触发动画")
    check(!gate.update(sample(0.3, true), from: headset, at: 5), "音量 · 重复静音通知安静")
    check(gate.update(sample(0.3), from: headset, at: 5.1), "音量 · 取消静音发送可听事件")
    check(gate.update(sample(0.3, true), from: headset, at: 5.2) &&
          !gate.update(sample(0.5, true), from: headset, at: 5.25) &&
          gate.update(sample(0.5), from: headset, at: 5.4),
          "音量 · 静音中变化不重复触发，200 毫秒恢复不被拦截")
    gate.bind(nil, at: 6, switching: true)
    let hdmi = gate.generation
    check(!gate.update(sample(nil, nil), from: hdmi, at: 7) && !sample(nil, nil).silent,
          "音量 · 无音量设备允许手动试听")
    check(!gate.update(sample(0.6), from: hdmi, at: 8), "音量 · 延迟获得的初始读数安静")
    gate.bind(sample(0.6,true), at:9, switching:false)
    let muteToken = gate.generation
    check(!gate.update(nil, from:muteToken, at:9.1) && gate.reading == sample(0.6,true) &&
          gate.update(sample(0.6,false), from:muteToken, at:9.2),
          "音量 · 硬件读取中断不丢失上次静音状态，下一次取消静音仍可识别")
    var resumed = true
    for i in 0..<101 {
        let t = 10 + Double(i)
        gate.bind(sample(0.2), at:t, switching:false)
        let token = gate.generation
        let suppressed = gate.update(sample(0.4), from:token, at:t+0.05)
        gate.resume(sample(0.5))
        let baseline = gate.update(sample(0.5), from:token, at:t+0.10)
        let first = gate.update(sample(0.6), from:token, at:t+0.15)
        let repeated = gate.update(sample(0.7), from:token, at:t+0.20)
        resumed = resumed && suppressed && !baseline && first && !repeated
    }
    check(resumed, "音量 · 连续 101 次暂停或静音后恢复，第一次音量变化不受旧限频影响")
    gate.bind(sample(0.2), at:120, switching:true)
    let route = gate.generation
    gate.resume(sample(0.3))
    check(!gate.update(sample(0.6), from:route, at:120.1) &&
          gate.update(sample(0.7), from:route, at:120.6),
          "音量 · 恢复互动仍遵循设备切换后的安静期")
    let good = OutputWatch(hasRoute:true,hasLevel:true,allListeners:true)
    let weakRoute = OutputWatch(hasRoute:false,hasLevel:true,allListeners:true)
    let polling = OutputWatch(hasRoute:true,hasLevel:true,allListeners:false)
    let waiting = OutputWatch(hasRoute:true,hasLevel:false,allListeners:true)
    check(!good.shouldRefreshControls(readable:true,retry:true) &&
          !good.shouldRefreshControls(readable:false,retry:false) &&
          good.shouldRefreshControls(readable:false,retry:true) &&
          waiting.shouldRefreshControls(readable:true,retry:false),
          "音量 · 单次读取异常不重绑，持续失联或无音量时重新探测同一设备的控制项")
    check(good.interval(readable:true,retry:false) == nil &&
          good.interval(readable:false,retry:false) == 0.25 &&
          good.interval(readable:false,retry:true) == 2,
          "音量 · 正常监听不轮询，读取失败时短暂重试再退避")
    check(weakRoute.interval(readable:true,retry:false) == 1 &&
          polling.interval(readable:true,retry:false) == 0.35 &&
          waiting.interval(readable:true,retry:true) == 4,
          "音量 · 默认设备、音量通知或控制项缺失时按需回退")
}

func testMacUpdateState(_ check: (Bool, String) -> Void) {
    let release = CatRelease(tag_name:"v1.10.2",draft:false,prerelease:false,assets:[.init(name:"Cat.zip")])
    check(release.shouldNotify(previous:nil) && release.shouldNotify(previous:"1.9.9") &&
          !release.shouldNotify(previous:"1.10.2") && !release.shouldNotify(previous:"v1.10.3"),
          "更新 · 标签前缀变化和回退的版本不产生重复自动提醒")
    check(UpdateCheck.due(now:200_000,checked:300_000) && UpdateCheck.due(now:200_000,checked:.nan) &&
          UpdateCheck.due(now:200_000,checked:113_600) && !UpdateCheck.due(now:200_000,checked:113_601),
          "更新 · 异常时间不会永久阻止检查，正常检查间隔为 24 小时")
}
