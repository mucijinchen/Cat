import AppKit
import WebKit

// A discarded page can still have status deliveries queued on the main thread.
// The URL and the WebView itself are identical when the same local file reloads.
enum RendererStatus {
    static func current(_ body: Any, generation: UInt64) -> String? {
        guard let packet = body as? [String:String],
              packet["generation"] == String(generation) else { return nil }
        return packet["text"]
    }
}

// Adapted from CatCursor/main.swift. Shared local renderer for all four surfaces.
// Use a weak proxy because WKUserContentController retains message handlers.
private final class BridgeTarget: NSObject, WKScriptMessageHandler {
    weak var owner: CursorWeb?
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        owner?.receive(message.body)
    }
}

final class CursorWeb: WKWebView, WKNavigationDelegate {
    var onReady: (() -> Void)?
    var onMessage: ((String) -> Void)?
    var onFailure: ((String) -> Void)?
    private(set) var isReady = false
    private(set) var lastFailure: String?
    private let entry: URL
    private let rendererScripts: [WKUserScript]
    private var setupError: String?
    private var rendererNavigation: WKNavigation?
    private var generation: UInt64 = 0
    private var retries = 0
    private var stopped = false
    private static let backoff: [TimeInterval] = [0.35, 1.5]
    var canRetry: Bool { !stopped && lastFailure != nil && setupError == nil }
    let extra: String

    // The file-backed page cannot import scripts directly into an
    // isolated worker. Reuse only the bundled drawing dependencies, in
    // their normal load order, without exposing a file or network API.
    private static func spinProgram(in resources: URL) -> String? {
        let scripts = ["lib/pose","lib/rig","lib/clips","lib/dog","lib/hamster",
                       "lib/rabbit","animals/cats","animals/spiders","animals/mouse","coats"]
        let files = scripts.map { resources.appendingPathComponent("CatCursor/\($0).js") }
            + [resources.appendingPathComponent("bridge.js"), resources.appendingPathComponent("spinPreview.js")]
        do {
            let code = try files.map { try String(contentsOf:$0,encoding:.utf8) }.joined(separator:";\n")
            let literal = try JSONEncoder().encode(code)
            return "const muciSpinSource = " + String(decoding:literal,as:UTF8.self) + ";\n"
        } catch { return nil }
    }

    init(frame: CGRect, extra: String) {
        self.extra = extra
        let resources = Bundle.main.resourceURL!
        entry = resources.appendingPathComponent("CatCursor/index.html")
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if PreviewGeometry.offline { config.preferences.inactiveSchedulingPolicy = .none }
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.mediaTypesRequiringUserActionForPlayback = []
        let proxy = BridgeTarget()
        config.userContentController.add(proxy, name:"status")
        // Report boot errors from this document during validation. Messages from
        // a discarded document must not poison a subsequent navigation.
        // Own an immutable list of scripts. Reusing the controller's
        // live array while clearing it on navigation can drop every script.
        let errors = """
        window.addEventListener('error', event => {
          if (!window.catBootError) window.catBootError = String(event.message || 'script error');
        });
        """
        var pageScripts = [WKUserScript(source:errors, injectionTime:.atDocumentStart, forMainFrameOnly:true)]
        if extra=="play" {
            pageScripts.append(WKUserScript(source:"window.localSpriteOutput=true",injectionTime:.atDocumentStart,forMainFrameOnly:true))
        }
        var scripts = ["paws", "bridge"]
        if extra == "play" || extra == "classic" { scripts.append("sheet") }
        scripts.append(extra)
        for name in scripts {
            let url = resources.appendingPathComponent(name + ".js")
            guard let source = try? String(contentsOf:url,encoding:.utf8) else {
                setupError = "缺少本地界面资源 " + name
                break
            }
            // WebKit evaluates each user script separately. Publish the
            // attachment's lexical declaration explicitly for later scripts.
            var body = name == "paws" ? source + "\n;window.PawPrints = PawPrints;" : source
            if name == "desktopUI", let prefix = Self.spinProgram(in:resources) {
                body = prefix + body
            }
            let guarded = """
            try {
            \(body)
            } catch (e) {
              if (!window.catBootError) window.catBootError = '\(name) ' + String(e);
            }
            """
            pageScripts.append(WKUserScript(source:guarded, injectionTime:.atDocumentEnd, forMainFrameOnly:true))
        }
        if extra == "desktopUI" {
            // Sample the real upper-body displacement from the pose being
            // drawn. Report only a height, never a screen or pointer point.
            let settleBridge = """
            if (window.desktopMotion) {
                const drawMotion = window.desktopMotion;
                window.desktopMotion = (p,t) => {
                    const placing = p.state === 'lieDown' && !readingText && !held && !yarn &&
                        window.muciDisplayHz >= 90 && !(p.pose.fx?.zzz > .01);
                    const height = placing ? p.scale * (p.pose.head?.y+p.pose.chest?.y)/2 : null;
                    window.muciPoseHeight = Number.isFinite(height) ? height : null;
                    drawMotion(p,t);
                };
            }
            """
            pageScripts.append(WKUserScript(source:settleBridge,injectionTime:.atDocumentEnd,forMainFrameOnly:true))
        }
        if CommandLine.arguments.contains("--measure"), extra != "sheet",
           let js = try? String(contentsOf:resources.appendingPathComponent("measure.js"),encoding:.utf8) {
            pageScripts.append(WKUserScript(source:js,injectionTime:.atDocumentEnd,forMainFrameOnly:true))
        }
        rendererScripts = pageScripts
        super.init(frame:frame,configuration:config)
        proxy.owner = self
        navigationDelegate = self
        underPageBackgroundColor = .clear
        // The macOS WebKit canvas must not paint white over the desktop.
        guard responds(to:NSSelectorFromString("setDrawsBackground:")) || responds(to:NSSelectorFromString("_setDrawsBackground:")) else {
            setupError = "当前系统不支持透明画布"
            DispatchQueue.main.async { [weak self] in self?.failed("当前系统不支持透明画布") }
            return
        }
        setValue(false,forKey:"drawsBackground")
        if let setupError {
            DispatchQueue.main.async { [weak self] in self?.failed(setupError) }
        } else {
            loadRenderer()
        }
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }
    override func hitTest(_ point: NSPoint) -> NSView? { extra == "classic" ? super.hitTest(point) : nil }
    override var acceptsFirstResponder: Bool { extra == "classic" }

    fileprivate func receive(_ body: Any) {
        // Upstream sends 'ready' before the last declarations in desktop.js.
        // Wait for didFinish and validate all scripts first.
        guard isReady, let message = RendererStatus.current(body, generation:generation),
              message != "ready" else { return }
        if message.hasPrefix("error:") { failed(message); return }
        if message.hasPrefix("sample ") {
            print(extra, message)
            fflush(stdout)
            return
        }
        onMessage?(message)
    }
    func send(_ script: String) { send(script,finished:nil) }
    func send(_ script: String, finished:(() -> Void)?) {
        guard isReady else { finished?();return }
        let current = generation
        // Fire-and-forget commands never need a result. A successful command
        // returning a JS function would otherwise fail WebKit's value conversion.
        evaluateJavaScript(script + "\n;void 0") { [weak self] _, error in
            finished?()
            if let error, let self, self.generation == current, self.isReady {
                self.failed(error.localizedDescription)
            }
        }
    }
    private func loadRenderer() {
        guard !stopped, setupError == nil else { return }
        generation &+= 1
        let current = generation
        isReady = false
        lastFailure = nil
        rendererNavigation = nil
        stopLoading()
        // Capture the generation in this document's script, never in a callback
        // that reads the current generation after the message is delivered.
        let forwarding = """
        window.muciNativeMotion = \(extra == "desktopUI");
        window.muciNativeMarker = window.muciNativeMotion;
        window.muciNativeSleep = window.muciNativeMotion;
        // A Mac display can refresh twice between WebKit callbacks.
        // Match a native pulse to exactly one painted rest pose. Discard
        // late replies if RAF, a timeout or a new controller won the race.
        let restTicket = 0, restPaint = 0, sleepPaceUntil = 0;
        // Cover the same interval as the native display link. A foreground
        // process can exit after the ordinary 850 ms page guard has expired.
        window.muciProtectSleep = ms => {
            if (!window.muciNativeSleep || !(window.muciDisplayHz >= 90) || !cat ||
                sceneSuspended || document.hidden !== false || !recoverUntil ||
                !(ms > 0 && ms <= 2500) ||
                (cat.state !== 'sleep' && !restTransition(cat.state))) return;
            sleepPaceUntil = Math.max(sleepPaceUntil,performance.now()+ms);
            recoverUntil = Math.max(recoverUntil,sleepPaceUntil);
        };
        const paceRest = () => restTransition(cat.state) ||
            (cat.state === 'sleep' && performance.now() < sleepPaceUntil);
        let preparingSleep = false;
        window.muciReport = value => {
            if (value === 'pace' && window.muciNativeSleep) {
                const lying = window.muciDisplayHz >= 90 && cat?.state === 'lieDown';
                if (lying && !preparingSleep) window.muciReport('prepare-sleep');
                preparingSleep = lying;
                ++restTicket;
                if (!window.muciBodyActive && window.muciDisplayHz >= 90 && cat && paceRest()) {
                    restPaint = performance.now();
                    // A foreground process can terminate between two live
                    // lie-down poses. The next Swift pulse then has to wait
                    // for both application queues. Arm the page's existing
                    // deadline for the first display period as soon as
                    // renderNext has installed it. No second timer or RAF.
                    if (lying && typeof queueMicrotask === 'function') {
                        const id = restTicket, owner = cat, painted = restPaint;
                        queueMicrotask(() => {
                            if (id !== restTicket || cat !== owner || cat.state !== 'lieDown' ||
                                sceneSuspended || document.hidden !== false || last == null ||
                                recoveryTimer === null || nap != null || window.muciDisplayHz < 90) return;
                            const age = performance.now()-painted;
                            if (age >= 6) return;
                            clearTimeout(recoveryTimer);
                            armFrameDeadline(Math.max(6,1000/window.muciDisplayHz-age));
                        });
                    }
                    value = (cat.state === 'sleep' ? 'sleep-pace ' : 'rest-pace ') + restTicket;
                    if (lying && Number.isFinite(window.muciPoseHeight)) value += ' '+window.muciPoseHeight;
                }
            }
            window.webkit.messageHandlers.status.postMessage({
                generation:'\(current)', text:String(value)
            });
        };
        window.muciRestPulse = ticket => {
            if (ticket !== restTicket || !cat || !paceRest() ||
                sceneSuspended || document.hidden !== false || last == null ||
                recoveryTimer === null || nap != null || window.muciDisplayHz < 90) return;
            const now = performance.now();
            if (now - Math.max(last,restPaint) < (cat.state === 'sleep' ? 1000/60 : 6)) return;
            clearTimeout(recoveryTimer);
            recoveryTimer = null;
            cancelAnimationFrame(frame);
            tick(now,true);
        };
        """
        let controller = configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(WKUserScript(source:forwarding, injectionTime:.atDocumentStart, forMainFrameOnly:true))
        for script in rendererScripts { controller.addUserScript(script) }
        rendererNavigation = loadFileURL(entry, allowingReadAccessTo:entry.deletingLastPathComponent())
        DispatchQueue.main.asyncAfter(deadline:.now() + 10) { [weak self] in
            guard let self, self.generation == current, !self.isReady else { return }
            self.failed("等待动画页面加载超时")
        }
    }
    func retryRenderer() {
        guard canRetry else { return }
        retries = 0
        loadRenderer()
    }
    func reportStall() {
        guard isReady else { return }
        failed("桌面动画超时，未收到绘制反馈")
    }
    func stopRecovery() {
        if isReady { evaluateJavaScript("sound.set(false)", completionHandler:nil) }
        stopped = true
        generation &+= 1
        isReady = false
        rendererNavigation = nil
        stopLoading()
    }
    private func failed(_ error: String, processGone: Bool = false) {
        guard !stopped, lastFailure == nil else { return }
        let wasReady = isReady
        isReady = false
        rendererNavigation = nil
        generation &+= 1
        let current = generation
        lastFailure = error
        if wasReady && !processGone {
            // This page might still be running even after a bridge call failed.
            evaluateJavaScript("try { if(typeof muciStop==='function') muciStop(); sound.set(false); } catch {}",
                               completionHandler:nil)
        }
        NSLog("Cat (%@) %@",extra,error)
        let retrying = setupError == nil && retries < Self.backoff.count
        onFailure?(retrying && extra == "desktopUI" ? "正在重新加载动画 · " + error : error)
        guard retrying, onFailure != nil, generation == current else { return }
        let delay = Self.backoff[retries]
        retries += 1
        DispatchQueue.main.asyncAfter(deadline:.now() + delay) { [weak self] in
            guard let self, self.generation == current, self.canRetry, self.onFailure != nil else { return }
            self.loadRenderer()
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.request.url?.standardizedFileURL == entry.standardizedFileURL ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let navigation, navigation === self.rendererNavigation else { return }
        let current = generation
        let surface: String
        switch extra {
        case "classic": surface = "typeof window.muciClassic?.configure === 'function'"
        case "play": surface = "typeof window.muciPlay?.configure === 'function' && typeof window.muciPlay?.visible === 'function'"
        case "sheet": surface = "typeof muciSheet === 'function' && typeof muciOverview === 'function'"
        default: surface = "typeof desktopOptions === 'function' && typeof muciStop === 'function' && typeof pinBall === 'function'"
        }
        let validate = """
        (!window.catBootError && typeof window.muciReport === 'function' && typeof muciPostStatus === 'function'
        && typeof CatRig?.draw === 'function' && typeof CatController.create === 'function'
        && typeof createYarn === 'function' && typeof input === 'function' && typeof muciSettings === 'function'
        && typeof PawPrints !== 'undefined' && typeof PawPrints.draw === 'function' && typeof PawPrints.match === 'function'
        && typeof muciAction === 'function' && typeof muciStripes === 'function' && typeof muciMark === 'function'
        && typeof muciMarkPreview === 'function'
        && (\(surface))) ? true : String(window.catBootError ||
            '缺少动画组件 ' + ['muciPostStatus','muciReport','muciSettings','muciMark','muciStripes',
                'muciAction','muciMarkPreview','PawPrints','input','createYarn']
                .filter(k => window[k] == null).concat(\(surface) ? [] : ['\(extra)']).join(', '))
        """
        evaluateJavaScript(validate) { [weak self] ok,error in
            guard let self, self.generation == current, navigation === self.rendererNavigation else { return }
            guard ok as? Bool == true else { self.failed(error?.localizedDescription ?? (ok as? String) ?? "加载动画引擎失败"); return }
            self.isReady = true
            self.onReady?()
            // A page can finish loading and then fail every first frame.
            // Replenish the retry budget only after a stable run.
            DispatchQueue.main.asyncAfter(deadline:.now() + 30) { [weak self] in
                guard let self, self.generation == current, self.isReady else { return }
                self.retries = 0
            }
        }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard let navigation, navigation === self.rendererNavigation else { return }
        failed(error.localizedDescription)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard let navigation, navigation === self.rendererNavigation else { return }
        failed(error.localizedDescription)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        failed("动画进程已停止",processGone:true)
    }
}

// Only rendering settings cross the WebKit boundary. Never include excluded apps.
private struct RendererOptions: Encodable {
    let audio: Bool
    let volume: Double
    let test: Bool
    let rest: Double
    let speed, distance: CGFloat
    let chase: Bool
    let sensitivity: CGFloat
    let petting, reduced, fullRoll, debug, outlineBlack: Bool
    let off: [String]
    let replaceArrow: Bool
    let mark: CursorMark
    let ink: [String:String]
    let stripes: [String:CatStripe]
}

extension CatConfig {
    private func renderJSON<T: Encodable>(_ value: T) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(value) else { return "{}" }
        return String(decoding: data, as: UTF8.self)
    }
    var stripeJSON: String { renderJSON(stripes) }
    var cursorScale: Double { Double(size) / 75 * pet.scale }
    func markerPreviewScript(displayScale: CGFloat) -> String? {
        guard mark != .system, displayScale.isFinite, displayScale > 0, displayScale <= 8,
              size.isFinite, size >= 30, size <= 105 else { return nil }
        // Marker size is independent of the species' body scale. Ask the same
        // renderer for its exact automatic swatch and a transparent bitmap.
        let coat = renderJSON(choice)
        let colour = renderJSON(Self.validInk(ink[mark.rawValue]))
        return """
        ({png:window.muciMarkPreview(\(coat),\(Double(size)/75),\(renderJSON(mark)),\(colour),\(displayScale)),
          match:PawPrints.match(\(coat))})
        """
    }
    var cursorOptions: String {
        let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        let test = CommandLine.arguments.contains("--self-check")
        return renderJSON(RendererOptions(
            audio: soundEnabled && volume > 0, volume: volume, test: test, rest: rest,
            speed: speed, distance: distance, chase: chase, sensitivity: sensitivity,
            petting: petting, reduced: reduced, fullRoll: fullRoll == true, debug: debug, outlineBlack: outlineBlack,
            off: disabledActions, replaceArrow: replaceArrow, mark: mark, ink: ink, stripes: stripes
        ))
    }
}
