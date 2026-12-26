import AppKit
import WebKit
let app=NSApplication.shared
app.setActivationPolicy(.prohibited)
let rect=NSRect(x:20,y:60,width:240,height:220)
let panel=NSPanel(contentRect:rect,styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
panel.isOpaque=false
panel.backgroundColor = .clear
panel.ignoresMouseEvents=true
let dir=URL(fileURLWithPath:CommandLine.arguments[1]).appendingPathComponent("Contents/Resources")
let cc=dir.appendingPathComponent("CatCursor")
class Sink:NSObject,WKScriptMessageHandler{
func userContentController(_ u:WKUserContentController,didReceive m:WKScriptMessage) {
if let t=m.body as? String,t.hasPrefix("error:"){print(t);exit(1)};if let t=m.body as? String,t.hasPrefix("cold "){print(t);exit(t.hasPrefix("cold PASS") ? 0 : 1)}
}}
let config=WKWebViewConfiguration()
config.preferences.inactiveSchedulingPolicy = .none
config.websiteDataStore = .nonPersistent()
config.mediaTypesRequiringUserActionForPlayback=[]
let uc=config.userContentController
uc.add(Sink(),name:"status")
func add(_ js:String){uc.addUserScript(WKUserScript(source:js,injectionTime:.atDocumentEnd,forMainFrameOnly:true))}
add("window.warmStart=performance.now()")
for file in ["paws","bridge","desktopUI"] {add(try String(contentsOf:dir.appendingPathComponent(file+".js"),encoding:.utf8))}
add("""
const warmMS=performance.now()-warmStart;
desktopOptions({audio:true,test:true,volume:.65});
const start=performance.now();
let total=0,peak=0,roll=0,turns=0,previous,dir=0;
const original=drawYarn;
drawYarn=function(p,d,t) {
 original(p,d,t);
 const x=p.pose.root.pitch;
 if(p.state==='roll'){
   roll++;
   if(previous!==undefined){
     const delta=Math.atan2(Math.sin(x-previous),Math.cos(x-previous));
     if(Math.abs(delta)>.0001){if(dir*delta<0)turns++;dir=Math.sign(delta)}
   }
 }
 previous=x;
};
input(120,110,"black",.667);cancelAnimationFrame(frame);
for(let i=0;i<360;i++){
 const before=performance.now();
 cat.scroll(0,(Math.floor(i/30)%2?-1:1)*30,start+i*1000/60);
 cancelAnimationFrame(frame);tick(start+i*1000/60);cancelAnimationFrame(frame);
 const cost=performance.now()-before;total+=cost;peak=Math.max(peak,cost);
}
let tries=0;setTimeout(function verify(){
 const {decoded:soundCount,muted}=sound.diagnostics();
 if(soundCount<43 && ++tries<20){setTimeout(verify,250);return}
 // Twelve 30-frame inputs must produce all eleven direction changes.
 const ok=roll>=350 && turns===11 && soundCount===43 && muted;
 webkit.messageHandlers.status.postMessage('cold '+(ok?'PASS':'FAIL')+JSON.stringify({warmMS,roll,turns,total,peak,soundCount,muted}));
},1100)
""")
let w=WKWebView(frame:rect,configuration:config)
w.loadFileURL(cc.appendingPathComponent("index.html"),allowingReadAccessTo:cc)
DispatchQueue.main.asyncAfter(deadline:.now()+18){exit(1)}
app.run()
