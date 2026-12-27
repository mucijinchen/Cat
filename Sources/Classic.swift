import SwiftUI
import WebKit

// Settings are opt-in. The page never sees app exclusions, startup rules,
// update preferences, file paths, or unrelated website storage.
extension CatConfig {
    func classicSnapshot(paused: Bool) -> String {
        var snapshot = (try? JSONSerialization.jsonObject(with:Data(cursorOptions.utf8)) as? [String:Any]) ?? [:]
        snapshot["coat"] = choice
        snapshot["size"] = size
        snapshot["last"] = last
        snapshot["paused"] = paused
        snapshot["audio"] = soundEnabled
        snapshot["avoidText"] = avoidText
        snapshot["busyCursor"] = busyCursor
        let models = PetModel.all.map { pet -> [String:Any] in
            ["name":pet.title, "variants":pet.variants.map { ["id":$0.id,"title":$0.title] }]
        }
        guard let data = try? JSONSerialization.data(withJSONObject:[snapshot,models]) else { return "" }
        return "muciClassic.configure(...\(String(decoding:data,as:UTF8.self)))"
    }

    mutating func classicEdit(_ text: String) {
        guard text.utf8.count <= 4096,
              let raw = try? JSONSerialization.jsonObject(with:Data(text.utf8)) as? [String:Any],
              let prior = try? JSONEncoder().encode(self),
              var merged = try? JSONSerialization.jsonObject(with:prior) as? [String:Any] else { return }
        var edit = raw
        if let audio = raw["audio"] { edit["soundEnabled"] = audio }
        for key in ["size","mark","soundEnabled","avoidText","busyCursor"] {
            if let value = edit[key] { merged[key] = value }
        }
        for key in ["last","ink","stripes"] {
            guard let value = raw[key] as? [String:Any] else { continue }
            var rows = merged[key] as? [String:Any] ?? [:]
            rows.merge(value) { _,new in new }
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
        self = next
    }
}

struct ClassicPage: NSViewRepresentable {
    @ObservedObject var model: AppModel
    func makeCoordinator() -> AppModel { model }
    func makeNSView(context: Context) -> CursorWeb {
        let web = CursorWeb(frame:.zero,extra:"classic")
        web.onReady = { [weak web, weak model] in
            guard let model else { return }
            web?.send(model.config.classicSnapshot(paused:model.paused))
        }
        web.onMessage = { [weak model, weak web] message in
            guard let model, let web, model.page == .classic else { return }
            if message.hasPrefix("edit ") {
                model.config.classicEdit(String(message.dropFirst(5)))
            } else if message == "inside" || message == "outside" {
                model.insideLab = message == "inside"
            } else if message == "eyedropper" && !model.picking {
                model.picking = true
                let sampler = NSColorSampler()
                sampler.show { [weak model, weak web] colour in
                    model?.picking = false
                    guard let c = colour?.usingColorSpace(.sRGB) else { web?.send("muciClassic.picked(null)"); return }
                    let hex = [c.redComponent,c.greenComponent,c.blueComponent].map {
                        String(format:"%02x",Int((min(1,max(0,$0))*255).rounded()))
                    }.joined()
                    web?.send("muciClassic.picked('#\(hex)')")
                }
            }
        }
        return web
    }
    func updateNSView(_ web: CursorWeb, context: Context) {
        web.send(model.config.classicSnapshot(paused:model.paused))
    }
    static func dismantleNSView(_ web: CursorWeb, coordinator: AppModel) {
        coordinator.insideLab = false
        web.onMessage = nil
        web.stopRecovery()
    }
}
