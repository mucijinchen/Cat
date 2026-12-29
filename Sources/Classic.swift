import SwiftUI
import WebKit

// Settings are opt-in. The page never sees app exclusions, startup rules,
// update preferences, file paths, or unrelated website storage.
extension CatAction {
    /// Changing the strip order must not renumber clips, poses, or exports.
    static let railOrder: [CatAction] = {
        let first: [CatAction] = [.walk, .both, .roll, .spin, .sleep, .meow]
        return first + CatAction.allCases.filter { !first.contains($0) }
    }()
}

extension CatConfig {
    func classicSnapshot(paused: Bool, rangeRevision: Int = 0) -> String {
        var snapshot = (try? JSONSerialization.jsonObject(with:Data(cursorOptions.utf8)) as? [String:Any]) ?? [:]
        snapshot["rangeRevision"] = rangeRevision
        snapshot["coat"] = choice
        snapshot["actions"] = CatAction.allCases.map(\.title)
        snapshot["actionOrder"] = CatAction.railOrder.map(\.id)
        snapshot["size"] = size
        snapshot["last"] = last
        snapshot["paused"] = paused
        snapshot["audio"] = soundEnabled
        snapshot["avoidText"] = avoidText
        snapshot["busyCursor"] = busyCursor
        snapshot["dragBall"] = dragBall
        snapshot["launchReaction"] = launchReaction
        snapshot["fullRoll"] = fullRoll == true
        snapshot["reactionLabels"] = CursorAction.allCases.map { [$0.rawValue,$0.title] }
        snapshot["headings"] = SheetPlayback.headings
        let models = PetModel.all.map { pet -> [String:Any] in
            ["name":pet.title, "variants":pet.variants.map { ["id":$0.id,"title":$0.title] }]
        }
        guard let data = try? JSONSerialization.data(withJSONObject:[snapshot,models]) else { return "" }
        return "muciClassic.configure(...\(String(decoding:data,as:UTF8.self)))"
    }

    mutating func classicEdit(_ text: String, sidebar: Bool = false) {
        guard text.utf8.count <= 4096,
              let raw = try? JSONSerialization.jsonObject(with:Data(text.utf8)) as? [String:Any],
              let prior = try? JSONEncoder().encode(self),
              var merged = try? JSONSerialization.jsonObject(with:prior) as? [String:Any] else { return }
        var edit = raw
        if let audio = raw["audio"] { edit["soundEnabled"] = audio }
        if edit["fullRoll"] as? Bool == false { edit["fullRoll"] = NSNull() }
        let basic = ["size","mark","soundEnabled","avoidText","busyCursor","outlineBlack"]
        let options = ["volume","chase","distance","speed","sensitivity","rest","dragBall",
                       "launchReaction","fullRoll","debug"]
        for key in basic + (sidebar ? options : []) {
            if let value = edit[key] { merged[key] = value }
        }
        for key in ["last","ink","stripes"] {
            guard let value = raw[key] as? [String:Any] else { continue }
            var rows = merged[key] as? [String:Any] ?? [:]
            rows.merge(value) { current,new in
                // A checkbox only updates the on/off state. Preserve any
                // custom ink saved by earlier versions for this coat.
                if key == "stripes", var stripe = current as? [String:Any], let patch = new as? [String:Any] {
                    stripe.merge(patch) { _, latest in latest }
                    return stripe
                }
                return new
            }
            merged[key] = rows
        }
        guard let bytes = try? JSONSerialization.data(withJSONObject:merged),
              var next = try? JSONDecoder().decode(CatConfig.self, from:bytes) else { return }
        if let coat = raw["coat"] as? String {
            // Retain per-pet choices when switching coats.
            let memories = next.last
            next.select(coat)
            if raw["last"] != nil { next.last.merge(memories) { _, saved in saved } }
            next.last[next.pet.id] = next.choice
        }
        if let off = raw["off"] as? [String] {
            for id in CursorAction.allCases { next.setEnabled(!off.contains(id.rawValue),for:id) }
        }
        if sidebar,let id=raw["reaction"] as? String,let key=CursorAction(rawValue:id),let enabled=raw["enabled"] as? Bool {
            next.setEnabled(enabled,for:key)
        }
        self = next
    }
}

struct PetInspector: NSViewRepresentable {
    static let width: CGFloat = 300
    final class Coordinator {
        weak var model: AppModel?
        var config: CatConfig?
        var rangeRevision = 0
        private var sentRangeRevision = 0
        var paused: Bool?
        var layout: String?
        struct SystemState: Encodable, Equatable {
            let login: Bool
            let count: Int
            let desktop: Bool
            let loginNote, input, audio, recovery: String
        }
        var lastSystem: SystemState?
        var request: UInt = 0
        let player: SheetPlayer
        var playback: SheetPlayback?
        var direction: Int?
        var joints: Bool?
        init(_ model: AppModel, _ player: SheetPlayer, _ session: LabSession) {
            self.model = model; self.player = player
        }

        func sync(_ web: CursorWeb, force: Bool = false) {
            guard let model else { return }
            guard web.isReady else { return }
            if force { web.send("muciClassic.suspend(false)") }
            let layout = "muciClassic.layout(\(model.showInspector),\(Int(PetInspector.width)),\(model.immersive),\(player.showControls))"
            if force || layout != self.layout {
                self.layout = layout
                web.send(layout)
            }
            if force || config != model.config || paused != model.paused || sentRangeRevision != rangeRevision {
                config = model.config
                paused = model.paused
                sentRangeRevision = rangeRevision
                web.send(model.config.classicSnapshot(paused:model.paused,rangeRevision:rangeRevision))
            }
            // Only serialize status changes. Playback updates also call sync.
            let system = SystemState(login:model.loginEnabled, count:model.config.excluded.count,
                desktop:model.desktopEnabled, loginNote:model.loginNote, input:model.inputStatus,
                audio:model.audioStatus, recovery:model.recoveryNote)
            if force || system != lastSystem, let data = try? JSONEncoder().encode(system) {
                lastSystem = system
                web.send("muciClassic.system(\(String(decoding:data,as:UTF8.self)))")
            }
            if force {
                web.send("muciClassic.restore(\(model.lastOffset),\(model.lastGroup),\(model.lastRail))")
            }
            if request != model.inspectorRequest {
                request = model.inspectorRequest
                if model.requestedSystem {web.send("muciClassic.jump('systemCard')")}
                else if !force {web.send("muciClassic.jump('petCard')")}
                model.requestedSystem=false
            }
            if force || player.playback != playback || direction != player.direction || joints != player.joints {
                playback = player.playback
                direction = player.direction
                joints = player.joints
                web.send(player.command)
            }
        }
    }

    @ObservedObject var model: AppModel
    @ObservedObject var player: SheetPlayer
    @ObservedObject var session: LabSession
    func makeCoordinator() -> Coordinator { Coordinator(model,player,session) }
    func makeNSView(context: Context) -> CursorWeb {
        let web = CursorWeb(frame:.zero,extra:"classic")
        let coordinator = context.coordinator
        session.thumbnail.install(in:web)
        web.onReady = { [weak web, weak coordinator] in
            coordinator?.rangeRevision = 0
            if let web {
                coordinator?.sync(web, force: true)
                if !CommandLine.arguments.contains("--web-only") {
                    web.send("muciClassic.shareStage(true)")
                }
            }
        }
        web.onMessage = { [weak model, weak player, weak session, weak coordinator] message in
            guard let model else { return }
            // A final pointer-up edit can arrive just after hiding the sidebar.
            // The next visible configuration must acknowledge it even when
            // the user ended on the value from the previous frame.
            if message.hasPrefix("tile ") {
                session?.thumbnail.layoutTile(String(message.dropFirst(5)))
                return
            }
            if message.hasPrefix("range ") {
                let parts=message.split(separator:" ",maxSplits:2)
                guard let coordinator, parts.count==3, let n=Int(parts[1]), n>coordinator.rangeRevision,
                      parts[2].utf8.count<=512 else { return }
                coordinator.rangeRevision=n
                model.config.classicEdit(String(parts[2]),sidebar:true)
                return
            }
            if message.hasPrefix("location ") {
                let nums=message.dropFirst(9).split(separator:" ")
                if nums.count==3,let offset=Double(nums[0]),offset.isFinite,offset>=0,offset<100000,
                   let group=Int(nums[1]),(0...3).contains(group),
                   let rail=Int(nums[2]),(0..<CatAction.allCases.count).contains(rail) {
                    model.lastOffset=offset;model.lastGroup=group;model.lastRail=rail
                }
                return
            }
            switch message {
            case "login on","login off": coordinator?.lastSystem=nil;model.login(message.hasSuffix(" on"));return
            case "desktop on","desktop off": model.desktopEnabled=message.hasSuffix(" on");return
            case "addApp": model.chooseApp();return
            case "manageApps": model.manageApps();return
            case "resetScene": session?.scene?.reset(); return
            case "playAll": session?.scene?.endSlowWalk(); player?.choose(nil,controls:model.showGuides || player?.showControls == true); return
            case "controls on", "controls off": player?.showControls = message.hasSuffix(" on"); return
            case "immersive on", "immersive off": model.immersive = !model.paused && message.hasSuffix(" on"); return
            case "enableActions": model.config.enableAll(); return
            case "resetInteraction": model.config.resetInteraction(); return
            default: break
            }
            if message.hasPrefix("direction "), let index=Int(message.dropFirst(10)),
               SheetPlayback.headings.indices.contains(index) {
                model.lastDirection=index
                player?.direction=index
                return
            }
            if message.hasPrefix("select "), let index = Int(message.dropFirst(7)),
               let action = CatAction(rawValue:index) {
                session?.scene?.endSlowWalk()
                player?.choose(action,controls:model.showGuides || player?.showControls == true)
                return
            }
            if message.hasPrefix("edit ") {
                model.config.classicEdit(String(message.dropFirst(5)),sidebar:true)

            }
        }
        return web
    }
    func updateNSView(_ web: CursorWeb, context: Context) {
        context.coordinator.sync(web)
    }
    static func dismantleNSView(_ web: CursorWeb, coordinator: Coordinator) {
        web.onReady = nil
        web.onMessage = nil
        web.stopRecovery()
    }
}
