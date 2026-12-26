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
if let t=m.body as? String,t.hasPrefix("cold "){print(t);exit(0)}
}}
let config=WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.mediaTypesRequiringUserActionForPlayback=[]
let uc=config.userContentController
uc.add(Sink(),name:"status")
func add(_ js:String){uc.addUserScript(WKUserScript(source:js,injectionTime:.atDocumentEnd,forMainFrameOnly:true))}
for file in ["bridge","desktopUI"] {add(try String(contentsOf:dir.appendingPathComponent(file+".js"),encoding:.utf8))}
add("""
desktopOptions({audio:true,test:true,volume:.65});
let finish=[],previousT, gaps=[],turns=0,direction=0,roll=0;
const saved=drawYarn;
drawYarn=(p,dt,t)=>{
 saved(p,dt,t);finish.push(performance.now());
 if (previousT) gaps.push(t-previousT);
 previousT=t;if(p.state==='roll')roll++;
 if(gaps.length===1800)webkit.messageHandlers.status.postMessage('cold '+JSON.stringify({roll,turns,late:gaps.map((x,i)=>[i,x,finish[i+1]-finish[i]]).filter(r=>r[1]>24||r[2]>24),max:Math.max(...gaps),over25:gaps.filter(n=>n>25).length,steadyMax:Math.max(...gaps.slice(60)),turnMax:Math.max(...gaps.filter((_,i)=>i>=12&&(i%15<4||i%15>=12))),avg:1800000/gaps.reduce((a,b)=>a+b),decoded:sound.diagnostics().decoded}));
};
function wheel(){
 const s=Math.floor(gaps.length/15)%2?-1:1;
 if(s*direction<0)turns++;
 direction=s;input(122,110,'black',.667,'scroll',0,s*30);
}
wheel();setInterval(wheel,9);
""")
let w=WKWebView(frame:rect,configuration:config)
w.setValue(false,forKey:"drawsBackground")
panel.contentView=w
panel.orderFrontRegardless()
w.loadFileURL(cc.appendingPathComponent("index.html"),allowingReadAccessTo:cc)
DispatchQueue.main.asyncAfter(deadline:.now()+40){exit(1)}
app.run()
