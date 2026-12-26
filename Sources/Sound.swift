import Foundation
import CoreAudio
import AudioToolbox

/// nil 表示设备不提供该控制项。没有可读音量的 HDMI 仍可播放手动试听。
struct OutputReading: Equatable {
    let level: Float?
    let muted: Bool?

    var silent: Bool { muted == true || level == 0 }

    // -1 is an animation only. Zero is the existing soft, audible meow.
    func voice(after previous: OutputReading?) -> Int {
        if silent { return -1 }
        return (level ?? 0) >= (previous?.level ?? 0) ? 1 : 0
    }
}

/// 纯状态机。设备的数字 ID 即使再次被使用，也不能接受前一次绑定发来的回调。
struct VolumeGate {
    private(set) var generation = 0
    private(set) var reading: OutputReading?
    private var readyAt: TimeInterval = 0
    private var lastSignal = -Double.infinity
    static let interval: TimeInterval = 0.76

    mutating func bind(_ initial: OutputReading?, at now: TimeInterval, switching: Bool) {
        generation &+= 1
        // 部分蓝牙设备在接通后才恢复记忆音量。这段时间内仍更新基准值。
        readyAt = now + (switching ? 0.45 : 0)
        resume(initial)
    }

    // Changes while hidden must not consume the first user action on resume.
    // Retain the device token and any outstanding device-switch grace period.
    mutating func resume(_ initial: OutputReading?) {
        reading = initial
        lastSignal = -.infinity
    }

    mutating func update(_ value: OutputReading?, from token: Int, at now: TimeInterval) -> Bool {
        // A transient HAL read failure must not erase a known mute or volume.
        guard token == generation, let value else { return false }
        let previous = reading
        reading = value
        guard let previous, now >= readyAt else { return false }
        var changed = false
        if let old = previous.level, let new = value.level {
            changed = abs(old - new) > 0.0001 || (old == 0) != (new == 0)
        }
        if let old = previous.muted, let new = value.muted, old != new { changed = true }
        guard changed else { return false }
        if value.silent { return !previous.silent }
        guard now - lastSignal >= Self.interval || previous.silent else { return false }
        lastSignal = now
        return true
    }
}

// Fall back only when one of the optional HAL notifications is unavailable.
// An unsupported HDMI control is probed less often than a readable slider.
struct OutputWatch {
    let hasRoute: Bool
    let hasLevel: Bool
    let allListeners: Bool
    func shouldRefreshControls(readable: Bool, retry: Bool) -> Bool {
        // One failed read can be transient. After a second failure even a
        // stable device ID can represent a changed Bluetooth/USB profile.
        !hasLevel || (!readable && retry)
    }
    func interval(readable: Bool, retry: Bool) -> TimeInterval? {
        if !readable { return retry ? 2 : 0.25 }
        if !allListeners { return 0.35 }
        if !hasLevel { return retry ? 4 : 0.8 }
        return hasRoute ? nil : 1
    }
}

private typealias Address = AudioObjectPropertyAddress

/// 仅读取公开 HAL 输出属性，按实际类型解码 32 位的音量、静音或设备 ID。
private func property(_ id: AudioObjectID, _ key: Address) -> UInt32? {
    var key = key
    var value: UInt32 = 0
    var bytes = UInt32(MemoryLayout.size(ofValue: value))
    guard id != kAudioObjectUnknown,
          AudioObjectHasProperty(id, &key),
          AudioObjectGetPropertyData(id, &key, 0, nil, &bytes, &value) == noErr,
          bytes == MemoryLayout.size(ofValue: value) else { return nil }
    return value
}

/// 必须用原 block、队列和地址解除注册。
private final class OutputObserver {
    private let id: AudioObjectID
    private var key: Address
    private let block: AudioObjectPropertyListenerBlock

    init?(_ id: AudioObjectID, _ key: Address, _ action: @escaping () -> Void) {
        self.id = id
        self.key = key
        self.block = { _, _ in action() }
        guard AudioObjectHasProperty(id, &self.key),
              AudioObjectAddPropertyListenerBlock(id, &self.key, .main, block) == noErr else { return nil }
    }

    deinit { AudioObjectRemovePropertyListenerBlock(id, &key, .main, block) }
}

private struct OutputDevice {
    static let system = AudioObjectID(kAudioObjectSystemObject)
    static let output = Address(mSelector: kAudioHardwarePropertyDefaultOutputDevice,
                                mScope: kAudioObjectPropertyScopeGlobal,
                                mElement: kAudioObjectPropertyElementMain)

    static var current: AudioObjectID {
        property(system, output) ?? AudioObjectID(kAudioObjectUnknown)
    }

    let id: AudioObjectID
    let levels: [Address]
    let mutes: [Address]

    init(_ id: AudioObjectID) {
        self.id = id
        func key(_ selector: AudioObjectPropertySelector, _ channel: UInt32 = 0) -> Address {
            Address(mSelector: selector, mScope: kAudioDevicePropertyScopeOutput, mElement: channel)
        }
        // 优先设备主控；部分接口只有虚拟主控或左右声道。
        func controls(_ selector: AudioObjectPropertySelector, fallback: [Address] = []) -> [Address] {
            for address in [key(selector)] + fallback where property(id, address) != nil {
                return [address]
            }
            return [key(selector, 1), key(selector, 2)].filter { property(id, $0) != nil }
        }
        levels = controls(kAudioDevicePropertyVolumeScalar,
                          fallback: [key(kAudioHardwareServiceDeviceProperty_VirtualMainVolume)])
        mutes = controls(kAudioDevicePropertyMute)
    }

    func controlsChanged() -> Bool {
        let fresh = OutputDevice(id)
        func same(_ a: [Address], _ b: [Address]) -> Bool {
            a.elementsEqual(b) {
                $0.mSelector == $1.mSelector && $0.mScope == $1.mScope && $0.mElement == $1.mElement
            }
        }
        return !same(levels, fresh.levels) || !same(mutes, fresh.mutes)
    }

    func read() -> OutputReading? {
        let scalars = levels.compactMap { property(id, $0).map(Float.init(bitPattern:)) }
            .filter { $0.isFinite && (0...1).contains($0) }
        let muteFlags = mutes.compactMap { property(id, $0) }
        // A missing channel on a known device is an incomplete sample. A
        // device that never exposed mute/level can still use the other one.
        guard scalars.count == levels.count, muteFlags.count == mutes.count else { return nil }
        return OutputReading(level: scalars.max(), muted: muteFlags.isEmpty ? nil : !muteFlags.contains(0))
    }
}

/// 所有入口和 HAL 通知都在主线程执行。音量通知仅发送一次动作信号，
/// 调用方决定是否还处于可互动状态，再同步触发动作与 meow()。
final class CatSound {
    var onVolumeChange: ((Int) -> Void)?
    var onStatus: ((String) -> Void)?
    private(set) var status = "等待连接默认输出设备"
    private var started = false
    private var run = 0
    private var route: OutputObserver?
    private var observers: [OutputObserver] = []
    private var device: OutputDevice?
    private var gate = VolumeGate()
    private var pending: DispatchWorkItem?
    private var fallback: DispatchWorkItem?
    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    func start() {
        guard !started else { return }
        started = true
        run &+= 1
        let token = run
        route = OutputObserver(OutputDevice.system, OutputDevice.output) { [weak self] in
            guard let self, self.started, self.run == token else { return }
            // Bluetooth can reconnect with the same numeric device ID.
            self.bind(switching: true)
        }
        bind(switching: false)
    }

    func stop() {
        started = false
        run &+= 1
        pending?.cancel()
        pending = nil
        fallback?.cancel()
        fallback = nil
        observers.removeAll()
        route = nil
        device = nil
        gate.bind(nil, at: now, switching: false)
    }

    func resumeReactions() {
        guard started, let device else { return }
        guard device.id == OutputDevice.current else { bind(switching:true); return }
        pending?.cancel()
        pending = nil
        let current = device.read()
        gate.resume(current)
        observe(device, readable:current != nil, retry:false)
    }

    private func report(_ value: String) {
        guard status != value else { return }
        status = value
        onStatus?(value)
    }

    private func bind(switching: Bool) {
        let id = OutputDevice.current
        pending?.cancel()
        pending = nil
        fallback?.cancel()
        fallback = nil
        observers.removeAll()
        let output = OutputDevice(id)
        device = output
        gate.bind(output.read(), at: now, switching: switching)
        let token = gate.generation
        func listen(_ key: Address) -> OutputObserver? {
            OutputObserver(id, key) { [weak self] in self?.scheduleRead(token) }
        }
        observers = output.levels.compactMap(listen)
        observers += output.mutes.compactMap(listen)
        observe(output, readable:gate.reading != nil, retry:false)
    }

    private func observe(_ output: OutputDevice, readable: Bool, retry: Bool) {
        let watch = OutputWatch(hasRoute: route != nil, hasLevel: !output.levels.isEmpty,
                                allListeners: observers.count == output.levels.count + output.mutes.count)
        if !readable {
            report("暂时无法读取输出设备，正在重试。")
        } else if !watch.hasLevel {
            let id = output.id
            report(id == kAudioObjectUnknown
                ? "未连接默认输出设备，仍可模拟音量动作"
                : "当前设备没有可读音量，仍可手动试听。连接后会自动重试。")
        } else if !watch.allListeners {
            report("设备音量通知不完整，已改用定时读取。")
        } else {
            report(watch.hasRoute ? "已连接默认输出，正在监听音量变化。" : "已监听音量，正在定时检查默认输出设备。")
        }
        guard fallback == nil, let delay = watch.interval(readable:readable, retry:retry) else { return }
        let token = gate.generation
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.started, self.gate.generation == token else { return }
            self.fallback = nil
            let id = OutputDevice.current
            if id != output.id ||
                (watch.shouldRefreshControls(readable:readable, retry:retry) && output.controlsChanged()) {
                self.bind(switching:true)
                return
            }
            self.read(output, token:token, retry:true)
        }
        fallback = work
        DispatchQueue.main.asyncAfter(deadline:.now() + delay, execute:work)
    }

    private func read(_ device: OutputDevice, token: Int, retry: Bool) {
        let reading = device.read()
        let before = gate.reading
        if gate.update(reading, from: token, at: now), let reading {
            onVolumeChange?(reading.voice(after: before))
        }
        if started && gate.generation == token {
            observe(device, readable:reading != nil, retry:retry)
        }
    }

    private func scheduleRead(_ token: Int) {
        guard started, gate.generation == token, pending == nil else { return }
        // 左右声道和静音会在相邻时刻分别发通知。固定窗口合并，持续按键也能及时响应。
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.started, self.gate.generation == token, let device = self.device else { return }
            self.pending = nil
            guard device.id == OutputDevice.current else {
                self.bind(switching: true)
                return
            }
            self.read(device, token:token, retry:false)
        }
        pending = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.026, execute: work)
    }

}
