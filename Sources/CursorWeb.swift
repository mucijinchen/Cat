import AppKit
import WebKit

// Adapted from CatCursor/main.swift. Shared local renderer for all four surfaces.
// Use a weak proxy because WKUserContentController retains message handlers.
private final class BridgeTarget: NSObject, WKScriptMessageHandler {
    weak var owner: CursorWeb?
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let text = message.body as? String else { return }
        owner?.receive(text)
    }
}

final class CursorWeb: WKWebView, WKNavigationDelegate {
    var onReady: (() -> Void)?
    var onMessage: ((String) -> Void)?
    var onFailure: ((String) -> Void)?
    private(set) var isReady = false
    private(set) var lastFailure: String?
    private let entry: URL
    private var reloading = false
    let extra: String

    init(frame: CGRect, extra: String) {
        self.extra = extra
        let resources = Bundle.main.resourceURL!
        entry = resources.appendingPathComponent("CatCursor/index.html")
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.mediaTypesRequiringUserActionForPlayback = []
        let proxy = BridgeTarget()
        config.userContentController.add(proxy, name:"status")
        var scripts = ["bridge"]
        if extra == "play" { scripts.append("sheet") }
        scripts.append(extra)
        for name in scripts {
            let url = resources.appendingPathComponent(name + ".js")
            guard let source = try? String(contentsOf:url,encoding:.utf8) else {
                lastFailure = "缺少本地界面资源 " + name
                break
            }
            config.userContentController.addUserScript(WKUserScript(source:source, injectionTime:.atDocumentEnd, forMainFrameOnly:true))
        }
        if CommandLine.arguments.contains("--measure"), extra != "sheet",
           let js = try? String(contentsOf:resources.appendingPathComponent("measure.js"),encoding:.utf8) {
            config.userContentController.addUserScript(WKUserScript(source:js,injectionTime:.atDocumentEnd,forMainFrameOnly:true))
        }
        super.init(frame:frame,configuration:config)
        proxy.owner = self
        navigationDelegate = self
        underPageBackgroundColor = .clear
        // The macOS WebKit canvas must not paint white over the desktop.
        guard responds(to:NSSelectorFromString("setDrawsBackground:")) || responds(to:NSSelectorFromString("_setDrawsBackground:")) else {
            DispatchQueue.main.async { [weak self] in self?.failed("当前系统不支持透明画布") }
            return
        }
        setValue(false,forKey:"drawsBackground")
        loadFileURL(entry, allowingReadAccessTo:entry.deletingLastPathComponent())
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override var acceptsFirstResponder: Bool { false }

    fileprivate func receive(_ message: String) {
        // Upstream sends 'ready' before the last declarations in desktop.js.
        // Wait for didFinish and validate all scripts first.
        guard message != "ready" else { return }
        if message.hasPrefix("error:") { failed(message); return }
        if message.hasPrefix("sample ") {
            print(extra, message)
            fflush(stdout)
            return
        }
        onMessage?(message)
    }
    func send(_ script: String) {
        guard isReady else { return }
        evaluateJavaScript(script) { [weak self] _, error in
            if let error, let self, self.isReady { self.failed(error.localizedDescription) }
        }
    }
    private func failed(_ error: String) {
        lastFailure = error
        isReady = false
        NSLog("MuciCat (%@) %@",extra,error)
        onFailure?(error)
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.request.url?.standardizedFileURL == entry.standardizedFileURL ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let error = lastFailure { failed(error); return }
        evaluateJavaScript("typeof CatRig?.draw === 'function' && typeof CatController.create === 'function' && typeof createYarn === 'function' && typeof input === 'function' && typeof muciSettings === 'function'") { [weak self] ok,error in
            guard let self else { return }
            guard ok as? Bool == true else { self.failed(error?.localizedDescription ?? "加载动画引擎失败"); return }
            self.isReady = true
            self.reloading = false
            self.onReady?()
        }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error.localizedDescription) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error.localizedDescription) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        isReady = false
        onFailure?("动画进程已停止，正在重新加载")
        guard !reloading else { failed("无法恢复动画进程"); return }
        reloading = true
        lastFailure = nil
        loadFileURL(entry,allowingReadAccessTo:entry.deletingLastPathComponent())
    }
}

extension CatConfig {
    var cursorScale: Double { 0.64 * Double(size) / 48 * pet.scale }
    var cursorOptions: String {
        let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion && fullRoll != true
        let test = CommandLine.arguments.contains("--self-check")
        return "{audio:\(soundEnabled && volume > 0),volume:\(volume),test:\(test),rest:\(rest),speed:\(speed),distance:\(distance),chase:\(chase),sensitivity:\(sensitivity),petting:\(petting),reduced:\(reduced),debug:\(debug)}"
    }
}
