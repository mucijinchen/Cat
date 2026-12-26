import AppKit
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

struct CatConfig: Codable, Equatable {
    var black = false
    var variant: String?
    var size: CGFloat = 48
    var distance: CGFloat = 9
    var speed: CGFloat = 1
    var chase = false
    var sensitivity: CGFloat = 1
    var rest: Double = 1
    var petting = true
    var debug = false
    var soundEnabled = true
    var volume: Double = 0.65
    var launchReaction = true
    // Missing in 1.0 preferences. Nil follows the system accessibility setting.
    var fullRoll: Bool? = nil
    var excluded: [String:String] = [:]
    mutating func resetInteraction() {
        var defaults = CatConfig()
        defaults.black = black
        defaults.variant = variant
        defaults.soundEnabled = soundEnabled
        defaults.volume = volume
        defaults.excluded = excluded
        self = defaults
    }
    var sitDelay: Double { 1 * rest }
    var lieDelay: Double { 2.2 * rest }
    var sleepDelay: Double { lieDelay + 2.1 * (1 - 0.2775) }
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
