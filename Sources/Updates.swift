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
    static func publicTag(_ url:URL?) -> String? {
        guard let url, url.scheme=="https",url.host=="github.com",url.port==nil,
              url.pathComponents.count==6,
              Array(url.pathComponents.prefix(5))==["/","mucijinchen","Cat","releases","tag"],
              version(url.lastPathComponent) != nil else {return nil}
        return url.lastPathComponent
    }
    private var macVersion: [Int]? {
        guard !draft, !prerelease, assets.contains(where: { $0.name == "Cat.zip" }) else { return nil }
        return Self.version(tag_name)
    }
    func newer(than current:String) -> Bool {
        guard let a=Self.version(current), let b=macVersion else {return false}
        return a.lexicographicallyPrecedes(b)
    }
    func shouldNotify(previous: String?) -> Bool {
        guard let candidate=macVersion else { return false }
        guard let previous, let shown=Self.version(previous) else { return true }
        return shown.lexicographicallyPrecedes(candidate)
    }

    static func latestMac(in releases: [CatRelease]) -> CatRelease? {
        var best: CatRelease?
        var highest: [Int] = []
        for release in releases {
            guard let candidate = release.macVersion,
                  highest.lexicographicallyPrecedes(candidate) else { continue }
            highest = candidate
            best = release
        }
        return best
    }
}

final class UpdateCheck: NSObject {
    private let defaults=UserDefaults.standard
    private let page=URL(string:"https://github.com/mucijinchen/Cat/releases/latest")!
    private let api="https://api.github.com/repos/mucijinchen/Cat/releases?per_page=100&page="
    static func publicReleaseConfiguration() -> URLSessionConfiguration {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        return config
    }
    private let session = URLSession(configuration: UpdateCheck.publicReleaseConfiguration())
    private var active=false
    private var interactive=false
    private var generation=0
    private var stopped=false
    private var task: URLSessionDataTask?
    private var timer: Timer?
    var enabled:Bool { defaults.object(forKey:"AutoUpdateCheck") as? Bool ?? true }
    func start() {
        guard timer == nil, !stopped else { return }
        timer=Timer.scheduledTimer(withTimeInterval:3600,repeats:true){ [weak self] _ in self?.scheduled() }
        DispatchQueue.main.asyncAfter(deadline:.now()+15){ [weak self] in self?.scheduled() }
    }
    private func cancel() {
        generation &+= 1
        task?.cancel()
        task=nil
        active=false
        interactive=false
    }
    func stop() {
        stopped=true
        timer?.invalidate()
        timer=nil
        cancel()
        session.invalidateAndCancel()
    }
    static func due(now: TimeInterval, checked: TimeInterval) -> Bool {
        !checked.isFinite || checked <= 0 || checked > now || now-checked >= 86400
    }
    private func scheduled() {
        guard !stopped, enabled, Self.due(now:Date().timeIntervalSince1970,
                                         checked:defaults.double(forKey:"UpdateChecked")) else {return}
        check(manual:false)
    }
    @objc func toggle() {
        defaults.set(!enabled,forKey:"AutoUpdateCheck")
        if !enabled && active && !interactive { cancel() }
        scheduled()
    }
    @objc func manualCheck() { check(manual:true) }
    private func check(manual:Bool) {
        guard !stopped else { return }
        interactive = interactive || manual
        guard !active else {return}
        active=true
        generation &+= 1
        fetchReleases(pageNumber: 1, best: nil)
    }
    // Success and failure callbacks pass the same cancellation gate. In
    // particular, a cancelled API request must not start a fallback request.
    private func accept(_ token: Int) -> Bool {
        guard !stopped, active, token == generation else { return false }
        task=nil
        if !interactive && !enabled { cancel(); return false }
        return true
    }
    // Releases for the two platforms may be published separately and out of order.
    // Page URLs are built locally. Do not follow arbitrary Link header targets.
    private func fetchReleases(pageNumber: Int, best: CatRelease?) {
        let url = URL(string: api + String(pageNumber))!
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
        let token=generation
        task=session.dataTask(with: request) { data, response, _ in
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let data, let rows = try? JSONDecoder().decode([CatRelease].self, from: data) else {
                DispatchQueue.main.async {
                    guard self.accept(token) else { return }
                    if pageNumber == 1 { self.checkPublicPage() }
                    else { self.finish(best, complete: false) }
                }
                return
            }
            let selected = CatRelease.latestMac(in: rows + [best].compactMap { $0 })
            let more = http.value(forHTTPHeaderField: "Link")?.contains("rel=\"next\"") == true
            DispatchQueue.main.async {
                guard self.accept(token) else { return }
                if more && pageNumber < 4 {
                    self.fetchReleases(pageNumber: pageNumber + 1, best: selected)
                } else {
                    self.finish(selected, complete: !more)
                }
            }
        }
        task?.resume()
    }
    // Public latest-release links keep working if the anonymous API is unavailable.
    private func head(_ url:URL, completion:@escaping (URL?) -> Void) {
        var request=URLRequest(url:url,cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:12)
        request.httpMethod="HEAD"
        let token=generation
        task=session.dataTask(with:request) { _,response,_ in
            DispatchQueue.main.async {
                guard self.accept(token) else { return }
                completion((response as? HTTPURLResponse)?.statusCode == 200 ? response?.url : nil)
            }
        }
        task?.resume()
    }
    private func checkPublicPage() {
        head(page) { url in
            guard let tag=CatRelease.publicTag(url) else {
                self.finish(nil)
                return
            }
            let zip=self.page.deletingLastPathComponent().appendingPathComponent("download").appendingPathComponent(tag).appendingPathComponent("Cat.zip")
            self.head(zip) { result in
                let valid=result?.scheme=="https" && ["github.com","release-assets.githubusercontent.com","objects.githubusercontent.com"].contains(result?.host ?? "")
                let r=valid ? CatRelease(tag_name:tag,draft:false,prerelease:false,assets:[.init(name:"Cat.zip")]) : nil
                self.finish(r, complete: false)
            }
        }
    }
    private func finish(_ release: CatRelease?, complete: Bool = true) {
        let manual=interactive
        active=false; interactive=false
        guard !stopped, manual || enabled else {return}
        let current=Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? ""
        let alert=NSAlert()
        var destination = page.deletingLastPathComponent()
        if let r=release, CatRelease.version(current) != nil, CatRelease.version(r.tag_name) != nil,
           complete || r.newer(than: current) {
            destination = destination.appendingPathComponent("tag").appendingPathComponent(r.tag_name)
            defaults.set(Date().timeIntervalSince1970,forKey:"UpdateChecked")
            if r.newer(than:current) {
                let unseen=r.shouldNotify(previous:defaults.string(forKey:"UpdateShown"))
                guard manual || unseen else {return}
                if unseen { defaults.set(r.tag_name,forKey:"UpdateShown") }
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
        if alert.runModal() == .alertFirstButtonReturn { NSWorkspace.shared.open(destination) }
    }
}
