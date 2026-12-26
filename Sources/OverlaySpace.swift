import AppKit

/// AppKit's all-Spaces panels still take part in the compositor's crossfade
/// when entering or leaving a full-screen Space. Keep only our three desktop
/// panels in one application-owned layer outside that transition. No user
/// desktops are created, queried or switched. The studio uses ordinary AppKit.
final class OverlaySpace {
    // SkyLight is not public API. Resolve the complete set before creating
    // anything. If unavailable, leave the normal all-Spaces panel untouched.
    private typealias Connection = @convention(c) () -> Int32
    private typealias Create = @convention(c) (Int32, Int32, UnsafeRawPointer?) -> UInt64
    private typealias Destroy = @convention(c) (Int32, UInt64) -> Void
    private typealias SetLevel = @convention(c) (Int32, UInt64, Int32) -> Void
    private typealias GetLevel = @convention(c) (Int32, UInt64) -> Int32
    private typealias Show = @convention(c) (Int32, CFArray) -> Void
    private typealias Attach = @convention(c) (Int32, UInt64, CFArray, Int32) -> Void

    private typealias SetTags = @convention(c) (Int32, UInt32, UnsafePointer<UInt64>, Int32) -> Int32

    private let setTags: SetTags?
    private let connection: Int32
    private let id: UInt64
    private let attach: Attach
    private let destroy: Destroy

    // The optional measurement backdrop belongs just below the overlay.
    // Production call sites retain the same level as previous releases.
    init?(level: Int32 = 10) {
        guard !UserDefaults.standard.bool(forKey:"CatUseAppKitSpaces"),
              let process = dlopen(nil, RTLD_LAZY) else { return nil }
        defer { dlclose(process) }
        func lookup<T>(_ name: String, _ type: T.Type) -> T? {
            guard let symbol = dlsym(process,name) else { return nil }
            return unsafeBitCast(symbol,to:type)
        }
        guard let current = lookup("SLSMainConnectionID",Connection.self),
              let create = lookup("SLSSpaceCreate",Create.self),
              let release = lookup("SLSSpaceDestroy",Destroy.self),
              let setLevel = lookup("SLSSpaceSetAbsoluteLevel",SetLevel.self),
              let getLevel = lookup("SLSSpaceGetAbsoluteLevel",GetLevel.self),
              let show = lookup("SLSShowSpaces",Show.self),
              let add = lookup("SLSSpaceAddWindowsAndRemoveFromSpaces",Attach.self) else { return nil }

        let owner = current()
        guard owner != 0 else { return nil }
        let space = create(owner,1,nil)
        guard space != 0, space != UInt64.max else { return nil }
        // The level here is a Space level, independent of the panels' z-order.
        setLevel(owner,space,level)
        guard getLevel(owner,space) == level else {
            release(owner,space)
            return nil
        }
        show(owner,[NSNumber(value:space)] as CFArray)
        connection = owner
        id = space
        setTags = lookup("SLSSetWindowTags",SetTags.self)
        attach = add
        destroy = release
    }

    func include(_ panel: NSPanel) {
        guard panel.windowNumber > 0 else { return }
        let windows = [NSNumber(value:panel.windowNumber)] as CFArray
        attach(connection,id,windows,0x7)
        keepLive(panel)
    }

    // A visible WebKit surface can otherwise be flattened to a still image
    // during a swipe. Set only the no-flatten-on-swipe bit on our window.
    // AppKit can reset it on resize. Do not reattach or reorder every frame.
    func keepLive(_ panel: NSPanel) {
        guard let setTags, let number = UInt32(exactly:panel.windowNumber), number > 0 else { return }
        var tag: UInt64 = 1 << 55
        _ = setTags(connection,number,&tag,64)
    }

    deinit { destroy(connection,id) }
}
