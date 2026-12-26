import Foundation

func testSound(_ check: (Bool, String) -> Void) {
    func sample(_ v: Float?, _ muted: Bool? = false) -> OutputReading {
        OutputReading(level: v, muted: muted)
    }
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
    gate.bind(nil, at: 6, switching: true)
    let hdmi = gate.generation
    check(!gate.update(sample(nil, nil), from: hdmi, at: 7) && !sample(nil, nil).silent,
          "音量 · 无音量设备允许手动试听")
    check(!gate.update(sample(0.6), from: hdmi, at: 8), "音量 · 延迟获得的初始读数安静")
}
