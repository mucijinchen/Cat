import AppKit

// A menu bar app can receive .success while the foreground app's cursor
// stays visible. Enable background cursor changes on our own connection,
// as in Vendor/CatCursor. Do not draw a second pointer if unavailable.
private enum BackgroundArrow {
    private static let enabled: Bool = {
        guard let process = dlopen(nil, RTLD_LAZY) else { return false }
        defer { dlclose(process) }
        typealias Current = @convention(c) () -> Int32
        typealias SetProperty = @convention(c) (Int32, Int32, CFString, CFTypeRef) -> Int32
        guard let get = dlsym(process, "CGSMainConnectionID"),
              let set = dlsym(process, "CGSSetConnectionProperty") else { return false }
        let id = unsafeBitCast(get, to: Current.self)()
        guard id != 0 else { return false }
        return unsafeBitCast(set, to: SetProperty.self)(
            id, id, "SetsCursorInBackground" as CFString, kCFBooleanTrue
        ) == 0
    }()
    static func hide() -> Bool {
        enabled && CGDisplayHideCursor(CGMainDisplayID()) == .success
    }
}

// Only balance hides owned by this instance. A renderer heartbeat expires
// independently of mouse events, including while the pointer is stationary.
final class PointerLease {
    private var until = -Double.infinity
    private(set) var hidden = false
    private let hide: () -> Bool
    private let show: () -> Bool
    init(hide: @escaping () -> Bool = { BackgroundArrow.hide() },
         show: @escaping () -> Bool = { CGDisplayShowCursor(CGMainDisplayID()) == .success }) {
        self.hide = hide
        self.show = show
    }
    func renew(_ now: Double) { until = now + 0.6 }
    func update(_ now: Double, eligible: Bool) {
        if eligible && now < until {
            if !hidden { hidden = hide() }
        } else if hidden && show() { hidden = false }
    }
    func release() {
        until = -Double.infinity
        update(0, eligible:false)
    }
    deinit { release() }
}

enum PointerShape {
    case arrow, text, busy, other

    // AppKit can return a distinct NSCursor object with the same pixels.
    // Match only known shapes. Never treat resize handles etc as arrows.
    private struct Standard {
        let shape: PointerShape
        let cursor: NSCursor
        let bitmap: Data?
        init(_ shape: PointerShape, _ cursor: NSCursor) {
            self.shape = shape
            self.cursor = cursor
            self.bitmap = cursor.image.tiffRepresentation
        }
    }
    private static let shapes: [Standard] = {
        var shapes = [Standard(.arrow,.arrow), Standard(.text,.iBeam),
                      Standard(.text,.iBeamCursorForVerticalLayout)]
        let selector = NSSelectorFromString("busyButClickableCursor")
        if NSCursor.responds(to:selector),
           let cursor = NSCursor.perform(selector)?.takeUnretainedValue() as? NSCursor {
            shapes.append(Standard(.busy,cursor))
        }
        return shapes
    }()
    static func classify(_ cursor: NSCursor?) -> PointerShape {
        guard let cursor else { return .other }
        var image: Data?
        for standard in shapes {
            if cursor == standard.cursor { return standard.shape }
            if cursor.hotSpot != standard.cursor.hotSpot || cursor.image.size != standard.cursor.image.size { continue }
            if image == nil { image = cursor.image.tiffRepresentation }
            if let image, image == standard.bitmap { return standard.shape }
        }
        return .other
    }
}
