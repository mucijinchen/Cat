import AppKit

struct CatRelease: Decodable {
    let tag_name: String
    let draft: Bool
    let prerelease: Bool
    struct Asset: Decodable { let name: String }
    let assets: [Asset]
    static func version(_ text: String) -> [Int]? {
        let parts = (text.hasPrefix("v") ? text.dropFirst() : text[...]).split(separator:".",omittingEmptySubsequences:false)
        guard parts.count == 3, parts.allSatisfy({ !$0.isEmpty && $0.allSatisfy { $0 >= "0" && $0 <= "9" } && Int($0) != nil }) else { return nil }
        return parts.compactMap { Int($0) }
    }
    func newer(than current:String) -> Bool {
        guard !draft, !prerelease, assets.contains(where:{$0.name=="Cat.zip"}),
              let a=Self.version(current), let b=Self.version(tag_name) else {return false}
        return a.lexicographicallyPrecedes(b)
    }
}

final class UpdateCheck: NSObject {
    private let defaults=UserDefaults.standard
    private let page=URL(string:"https://github.com/mucijinchen/Cat/releases/latest")!
    private let api=URL(string:"https://api.github.com/repos/mucijinchen/Cat/releases/latest")!
    private var active=false
    private var interactive=false
    private var timer: Timer?
    var enabled:Bool { defaults.object(forKey:"AutoUpdateCheck") as? Bool ?? true }
    func start() {
        timer=Timer.scheduledTimer(withTimeInterval:3600,repeats:true){ [weak self] _ in self?.scheduled() }
        DispatchQueue.main.asyncAfter(deadline:.now()+15){ [weak self] in self?.scheduled() }
    }
    private func scheduled() {
        guard enabled, Date().timeIntervalSince1970-defaults.double(forKey:"UpdateChecked") >= 86400 else {return}
        check(manual:false)
    }
    @objc func toggle() {
        defaults.set(!enabled,forKey:"AutoUpdateCheck")
        scheduled()
    }
    @objc func manualCheck() { check(manual:true) }
    private func check(manual:Bool) {
        interactive = interactive || manual
        guard !active else {return}
        active=true
        let request=URLRequest(url:api,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:12)
        URLSession(configuration:.ephemeral).dataTask(with:request) { data,response,_ in
            let release:CatRelease? = (response as? HTTPURLResponse)?.statusCode == 200 ?
                data.flatMap {try? JSONDecoder().decode(CatRelease.self,from:$0)} : nil
            DispatchQueue.main.async { self.finish(release) }
        }.resume()
    }
    private func finish(_ release:CatRelease?) {
        let manual=interactive
        active=false; interactive=false
        guard manual || enabled else {return}
        let current=Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "0.0.0"
        let alert=NSAlert()
        if let r=release, CatRelease.version(r.tag_name) != nil {
            defaults.set(Date().timeIntervalSince1970,forKey:"UpdateChecked")
            if r.newer(than:current) {
                guard manual || defaults.string(forKey:"UpdateShown") != r.tag_name else {return}
                defaults.set(r.tag_name,forKey:"UpdateShown")
                alert.messageText="发现新版 Cat "+r.tag_name
                alert.informativeText="当前版本 "+current+"。可前往 GitHub 下载新版。"
            } else {
                guard manual else {return}
                alert.messageText="Cat "+current+" · 暂无可用更新"
            }
        } else {
            guard manual else {return}
            alert.messageText="暂时无法检查更新"
            alert.informativeText="请检查网络连接或访问 GitHub 发布页。"
        }
        alert.addButton(withTitle:"查看发布页")
        alert.addButton(withTitle:"关闭")
        if manual { NSApp.activate(ignoringOtherApps:true) }
        if alert.runModal() == .alertFirstButtonReturn { NSWorkspace.shared.open(page) }
    }
}
