import AppKit
import CoreFoundation
import SwiftUI

enum CatAction: Int, CaseIterable, Identifiable {
    case idle, walk, run, sit, loading, lie, sleep, wake
    case left, right, both, spin, purr, stretch, meow, roll
    var id: Int { rawValue }
    var title: String {
        ["站立","走路","奔跑","坐下","加载","趴下","睡觉","醒来","左爪","右爪","双爪","转晕摔倒","呼噜转身","拉伸","喵叫","翻滚"][rawValue]
    }
    var english: String {
        ["Idle","Walk","Run","Sit","Loading","Lie down","Sleep","Wake up","Left paw","Right paw","Both paws","Spin and fall","Purr and turn","Stretch","Meow","Roll"][rawValue]
    }
    var duration: Double {
        [4,0.72,0.44,4,3.2,2.1,3.6,2.8,0.42,0.42,0.52,3.6,2.6,2.8,1.1,0.64][rawValue]
    }
    var frames: Int { [32,16,12,32,32,32,32,42,16,16,20,48,40,24,28,24][rawValue] }
    var hasPaw: Bool { self == .left || self == .right || self == .both || self == .stretch }
}

// IDs shared with the desktop and playground input adapters.
enum CursorAction: String, CaseIterable {
    case click, drag, scroll, shake, purr, rest, meow
    var title: String {
        switch self {
        case .click: return "点击时挥爪"
        case .drag: return "长按或拖动时抓握、拉伸"
        case .scroll: return "滚动时翻滚"
        case .shake: return "快速摇晃时转晕摔倒"
        case .purr: return "轻轻抚摸时呼噜转身"
        case .rest: return "静止时坐下、趴下和睡觉"
        case .meow: return "音量变化时叫一声"
        }
    }
}

enum CursorMark: String, Codable, CaseIterable {
    case system, paw, dot
}

struct CatStripe: Codable, Equatable {
    var on: Bool
    var ink: String? = nil
    // Absent on older profiles. Non-black coats originally used a sticker edge.
    var outline: Bool? = nil
}

private struct PreferenceKey: CodingKey {
    let stringValue: String
    var intValue: Int? { nil }
    init(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { return nil }
}

// A malformed element must not silently re-enable every disabled reaction.
private struct StoredReaction: Decodable {
    let action: CursorAction?
    init(from decoder: Decoder) throws {
        action = (try? String(from: decoder)).flatMap { CursorAction(rawValue: $0) }
    }
}

struct CatConfig: Codable, Equatable {
    var black = false
    var outlineBlack = false
    var variant: String?
    static let defaultSize: CGFloat = 48
    var size = CatConfig.defaultSize
    var sizeLabel: String { "\(Int((size * 100 / Self.defaultSize).rounded()))%" }
    var distance: CGFloat = 9
    var speed: CGFloat = 1
    var chase = false
    var sensitivity: CGFloat = 1
    var rest: Double = 1
    var petting = true
    var dragBall = false
    private(set) var off: [String] = []
    var mark = CursorMark.system
    var replaceArrow: Bool { mark != .system }
    var avoidText = false
    var busyCursor = true
    var ink: [String:String] = [:]
    var stripes: [String:CatStripe] = [:]
    var last: [String:String] = [:]
    var debug = false
    var soundEnabled = true
    var volume: Double = 0.5
    var launchReaction = true
    // Missing in 1.0 preferences. Nil follows the system accessibility setting.
    var fullRoll: Bool? = true
    var excluded: [String:String] = [:]
    mutating func resetInteraction() {
        let defaults = CatConfig()
        // Appearance has its own reset, including pet size.
        distance = defaults.distance
        speed = defaults.speed
        chase = defaults.chase
        sensitivity = defaults.sensitivity
        rest = defaults.rest
        dragBall = defaults.dragBall
        enableAll()
        launchReaction = defaults.launchReaction
        fullRoll = defaults.fullRoll
        debug = defaults.debug
    }
    var sitDelay: Double { 1 * rest }
    var lieDelay: Double { 2.2 * rest }
    var sleepDelay: Double { lieDelay + 2.1 * (1 - 0.2775) }

    // The existing petting preference remains the sole saved value for purr.
    func enabled(_ action: CursorAction) -> Bool {
        action == .purr ? petting : !off.contains(action.rawValue)
    }
    var disabledActions: [String] {
        CursorAction.allCases.filter { !enabled($0) }.map(\.rawValue)
    }
    mutating func setEnabled(_ enabled: Bool, for action: CursorAction) {
        if action == .purr { petting = enabled; return }
        if enabled { off.removeAll { $0 == action.rawValue } }
        else if !off.contains(action.rawValue) { off.append(action.rawValue) }
    }
    mutating func enableAll() { off = []; petting = true }
    func stripe(for id: String) -> CatStripe {
        stripes[id] ?? CatStripe(on: ["orange","cat-brown","mainecoon","mainecoon-silver","mainecoon-red"].contains(id))
    }
    static func validInk(_ value: String?) -> String? {
        guard let value, value.utf8.count == 7, value.first == "#",
              value.dropFirst().allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return nil }
        return value
    }
}

// Preserve the compiler-generated Encodable implementation and the regular
// CatConfig() initializer. Each saved field may be absent on older installs.
extension CatConfig {
    init(from decoder: Decoder) throws {
        self.init()
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        func read<T: Decodable>(_ key: CodingKeys, _ fallback: T) -> T {
            (try? fields.decode(T.self, forKey: key)) ?? fallback
        }
        func number<T: BinaryFloatingPoint & Decodable>(_ key: CodingKeys, _ fallback: T,
                                                         _ range: ClosedRange<T>) -> T {
            let value = read(key, fallback)
            return value.isFinite ? max(range.lowerBound, min(range.upperBound, value)) : fallback
        }
        black = read(.black, black)
        outlineBlack = read(.outlineBlack, outlineBlack)
        if let id = try? fields.decode(String.self, forKey: .variant),
           PetModel.all.contains(where: { $0.variants.contains { $0.id == id } }) {
            black = id == "black"
            variant = ["black", "orange"].contains(id) ? nil : id
        }
        size = number(.size, size, 30...105)
        distance = number(.distance, distance, 0...60)
        speed = number(.speed, speed, 0.5...2)
        chase = read(.chase, chase)
        sensitivity = number(.sensitivity, sensitivity, 0.65...1.7)
        rest = number(.rest, rest, 0.5...4)
        petting = read(.petting, petting)
        // Profiles written before independent reactions used a temporary
        // yarn ball on ordinary drags. Keep that choice on upgrade.
        dragBall = read(.dragBall, fields.contains(.petting) && !fields.contains(.off))
        for item in read(.off, [StoredReaction]()) {
            if let action = item.action { setEnabled(false, for: action) }
        }
        mark = read(.mark, mark)
        avoidText = read(.avoidText, avoidText)
        busyCursor = read(.busyCursor, busyCursor)
        // Decode individual colour entries so one bad swatch can't reset other pets.
        func entries(_ key: CodingKeys) -> KeyedDecodingContainer<PreferenceKey>? {
            try? fields.nestedContainer(keyedBy: PreferenceKey.self, forKey: key)
        }
        if let saved = entries(.ink) {
            for style in [CursorMark.paw, .dot] {
                let key = PreferenceKey(stringValue: style.rawValue)
                ink[style.rawValue] = Self.validInk(try? saved.decode(String.self, forKey: key))
            }
        }
        if let saved = entries(.last) {
            for animal in PetModel.all {
                let key = PreferenceKey(stringValue: animal.id)
                if let id = try? saved.decode(String.self, forKey: key),
                   animal.variants.contains(where: { $0.id == id }) { last[animal.id] = id }
            }
        }
        if let saved = entries(.stripes) {
            for coat in PetModel.all.flatMap(\.variants) {
                let key = PreferenceKey(stringValue: coat.id)
                guard let item = try? saved.nestedContainer(keyedBy: PreferenceKey.self, forKey: key) else { continue }
                let on = try? item.decode(Bool.self, forKey: PreferenceKey(stringValue: "on"))
                let ink = try? item.decode(String.self, forKey: PreferenceKey(stringValue: "ink"))
                let outline = try? item.decode(Bool.self, forKey: PreferenceKey(stringValue: "outline"))
                stripes[coat.id] = CatStripe(on: on ?? stripe(for: coat.id).on, ink: Self.validInk(ink),
                                             outline: coat.id == "black" ? nil : outline)
            }
        }
        debug = read(.debug, debug)
        soundEnabled = read(.soundEnabled, soundEnabled)
        volume = number(.volume, volume, 0...1)
        launchReaction = read(.launchReaction, launchReaction)
        fullRoll = try? fields.decode(Bool.self, forKey: .fullRoll)
        if let saved = entries(.excluded) {
            // Keep each valid pause rule even if a different entry is damaged.
            for key in saved.allKeys where !key.stringValue.isEmpty {
                if let label = try? saved.decode(String.self, forKey: key) {
                    excluded[key.stringValue] = label
                }
            }
        }
    }

    // Keep a copy only if decoding/clamping would discard previous information.
    // Missing fields alone mean an upgrade and do not warrant a warning.
    static func recover(_ data: Data) -> (config: CatConfig, backup: Bool) {
        guard let config = try? JSONDecoder().decode(CatConfig.self, from: data),
              let original = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let encoded = try? JSONEncoder().encode(config),
              let normalized = try? JSONSerialization.jsonObject(with: encoded) as? [String: Any]
        else { return (CatConfig(), true) }
        func equivalent(_ value: Any, _ old: Any) -> Bool {
            // JSON booleans bridge to NSNumber. NSDictionary equality also
            // conflates false with zero inside each pet's stripe settings.
            if let a = value as? [String:Any], let b = old as? [String:Any] {
                return a.count == b.count && a.allSatisfy { key, entry in
                    guard let prior = b[key] else { return false }
                    return equivalent(entry, prior)
                }
            }
            if let a = value as? NSNumber, let b = old as? NSNumber,
               (CFGetTypeID(a) == CFBooleanGetTypeID()) != (CFGetTypeID(b) == CFBooleanGetTypeID()) {
                return false
            }
            return (value as? NSObject)?.isEqual(old) == true
        }
        let backup = original.contains { key, old in
            if old is NSNull && (key == "variant" || key == "fullRoll") { return false }
            // The marker now selects the pointer directly. Retire the old
            // separate checkbox without flagging a valid profile as damaged.
            if key == "replaceArrow", CFGetTypeID(old as CFTypeRef) == CFBooleanGetTypeID() { return false }
            guard let value = normalized[key] else { return true }
            return !equivalent(value, old)
        }
        return (config, backup)
    }
}

extension CGPoint {
    func offsetBy(_ angle: CGFloat, _ length: CGFloat) -> CGPoint {
        CGPoint(x: x + cos(angle) * length, y: y + sin(angle) * length)
    }
    func distanceTo(_ q: CGPoint) -> CGFloat { hypot(q.x-x, q.y-y) }
    func heading(_ q: CGPoint) -> CGFloat { atan2(q.y-y,q.x-x) }
    func lerped(to q: CGPoint, fraction: CGFloat) -> CGPoint {
        CGPoint(x:x+(q.x-x)*fraction,y:y+(q.y-y)*fraction)
    }
    func kept(in r: CGRect, margin: CGFloat) -> CGPoint {
        let m = max(0,min(margin,min(r.width,r.height)/2))
        return CGPoint(x:min(r.maxX-m,max(r.minX+m,x)), y:min(r.maxY-m,max(r.minY+m,y)))
    }
}
