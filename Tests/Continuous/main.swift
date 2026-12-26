import AppKit
import WebKit
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
let rect=NSRect(x:20,y:60,width:240,height:220)
let panel=NSPanel(contentRect:rect,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
panel.isOpaque=false
panel.backgroundColor = .clear
panel.ignoresMouseEvents=true
let dir=URL(fileURLWithPath:CommandLine.arguments[1]).appendingPathComponent("Contents/Resources")
let cc=dir.appendingPathComponent("CatCursor")
class Sink:NSObject,WKScriptMessageHandler{
func userContentController(_ u:WKUserContentController,didReceive m:WKScriptMessage) {
guard let t=m.body as? String else {return}
if t.hasPrefix("error:"){print(t);exit(1)}
if t.hasPrefix("cold "){print(t);exit(t.hasPrefix("cold PASS ") ? 0 : 1)}
}}
let config=WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.mediaTypesRequiringUserActionForPlayback=[]
let uc=config.userContentController
uc.add(Sink(),name:"status")
func add(_ js:String){uc.addUserScript(WKUserScript(source:js,injectionTime:.atDocumentEnd,forMainFrameOnly:true))}
for file in ["paws","bridge","desktopUI"] {add(try String(contentsOf:dir.appendingPathComponent(file+".js"),encoding:.utf8))}
add("window.catProbeFrames=1800;")
add(try String(contentsOfFile:"Tests/MacFrameProbe.js",encoding:.utf8))
let w=WKWebView(frame:rect,configuration:config)
w.setValue(false,forKey:"drawsBackground")
panel.contentView=w
panel.orderFrontRegardless()
w.loadFileURL(cc.appendingPathComponent("index.html"),allowingReadAccessTo:cc)
DispatchQueue.main.asyncAfter(deadline:.now()+52){print("Continuous 超时");exit(1)}
app.run()
