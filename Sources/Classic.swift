import SwiftUI
import WebKit
import SQLite3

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
        for key in ["size","mark","soundEnabled","replaceArrow","avoidText","busyCursor"] {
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
            // Select first so the imported memories take precedence.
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

enum OriginalPreferences {
    static func value(in url: URL) -> String? {
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2(url.path,&db,SQLITE_OPEN_READONLY,nil) == SQLITE_OK else { return nil }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        let sql = "SELECT value FROM ItemTable WHERE key='cat-cursor' AND length(value)<=65536 LIMIT 1"
        guard sqlite3_prepare_v2(db,sql,-1,&statement,nil) == SQLITE_OK,
              sqlite3_step(statement) == SQLITE_ROW, let ptr = sqlite3_column_blob(statement,0) else { return nil }
        let data = Data(bytes:ptr,count:Int(sqlite3_column_bytes(statement,0)))
        return normalized(data)
    }
    // JSONSerialization can recognise UTF-16 even when the bytes also
    // form a valid UTF-8 string with embedded NULs. Re-encode the parsed
    // object, not that intermediate string, for the JavaScript boundary.
    static func normalized(_ bytes: Data) -> String? {
        guard bytes.count<=65536,
              let payload = try? JSONSerialization.jsonObject(with:bytes) as? [String:Any],
              let utf8 = try? JSONSerialization.data(withJSONObject:payload),
              utf8.count<=32768 else { return nil }
        return String(data:utf8,encoding:.utf8)
    }
    // Called only by the dedicated import button. Limit the search to
    // the original app's own WebKit directory and never follow symlinks.
    static func installed() -> String? {
        let fm = FileManager.default
        guard let library = fm.urls(for:.libraryDirectory,in:.userDomainMask).first else { return nil }
        let root = library.appendingPathComponent("WebKit/com.catcursor.mac/WebsiteData")
        guard root.resolvingSymlinksInPath().path == root.path,
              let files = fm.enumerator(at:root,includingPropertiesForKeys:[.contentModificationDateKey],options:.skipsHiddenFiles) else { return nil }
        var choices = [(Date,URL)]()
        for case let file as URL in files {
            if file.lastPathComponent == "localstorage.sqlite3" &&
                file.deletingLastPathComponent().lastPathComponent == "LocalStorage" &&
                file.resolvingSymlinksInPath().path == file.path {
                let date = try? file.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate
                choices.append((date ?? .distantPast,file))
            }
        }
        for (_,file) in choices.sorted(by:{ $0.0>$1.0 }) {
            if let text = value(in:file) { return text }
        }
        return nil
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
            } else if message == "import" {
                DispatchQueue.global(qos:.userInitiated).async { [weak web] in
                    let value = OriginalPreferences.installed()
                    DispatchQueue.main.async { [weak web] in
                        guard let data = try? JSONEncoder().encode(value) else { return }
                        web?.send("muciClassic.imported(\(String(decoding:data,as:UTF8.self)))")
                    }
                }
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
