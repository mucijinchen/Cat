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
        for key in ["size","mark","soundEnabled","avoidText","busyCursor","outlineBlack"] {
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
        self = next
    }
}

struct PetInspector: NSViewRepresentable {
    static let width: CGFloat = 300
    final class Coordinator {
        weak var model: AppModel?
        var config: CatConfig?
        var paused: Bool?
        var layout: String?
        init(_ model: AppModel) { self.model = model }

        func sync(_ web: CursorWeb, force: Bool = false) {
            guard let model, web.isReady else { return }
            let layout = "muciClassic.layout(\(model.closeUp),\(model.showInspector),\(Int(PetInspector.width)))"
            if force || layout != self.layout {
                self.layout = layout
                if !model.closeUp && !model.showInspector { model.insideInspector = false }
                web.send(layout)
            }
            if force || config != model.config || paused != model.paused {
                config = model.config
                paused = model.paused
                web.send(model.config.classicSnapshot(paused:model.paused))
            }
        }
    }

    @ObservedObject var model: AppModel
    func makeCoordinator() -> Coordinator { Coordinator(model) }
    func makeNSView(context: Context) -> CursorWeb {
        let web = CursorWeb(frame:.zero,extra:"classic")
        let coordinator = context.coordinator
        web.onReady = { [weak web, weak coordinator] in
            if let web { coordinator?.sync(web, force: true) }
        }
        web.onMessage = { [weak model] message in
            guard let model, model.page == .playground else { return }
            if message.hasPrefix("edit ") {
                model.config.classicEdit(String(message.dropFirst(5)))
            } else if message == "inside" || message == "outside" {
                model.insideInspector = message == "inside" && (model.closeUp || model.showInspector)
            }
        }
        return web
    }
    func updateNSView(_ web: CursorWeb, context: Context) {
        context.coordinator.sync(web)
    }
    static func dismantleNSView(_ web: CursorWeb, coordinator: Coordinator) {
        coordinator.model?.insideInspector = false
        web.onReady = nil
        web.onMessage = nil
        web.stopRecovery()
    }
}
