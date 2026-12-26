// Replay the packaged entry points without launching WebView2 or injecting OS events.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve('.build/windows/nativeCat/Cat/web');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const config={...require('./state.cjs').defaults,scale:.67,audio:false};
function view(name,hash=''){
 let t=1000,fn,accept,draws=0;
 const e={},msg=[],paint=new Proxy({getTransform:()=>({a:1,b:0}),measureText:()=>({width:50}),fill(){draws++}},{get:(o,k)=>o[k]||(()=>{})});
 function surface(){return {style:{},cloneNode:surface,getContext:()=>paint,addEventListener(){},append(){}}}
 const canvas=surface(),parent={postMessage:m=>msg.push(m)};
 const w=vm.createContext({console,location:{hash},parent,document:{body:surface(),querySelector:()=>canvas,createElement:surface},
  addEventListener:(key,f)=>{e[key]=f},innerWidth:1024,innerHeight:640,devicePixelRatio:1.25,
  catHost:{send:(...v)=>msg.push(v),receive:f=>{accept=f}},requestAnimationFrame:f=>{fn=f;return 1},
  performance:{now:()=>t},cancelAnimationFrame:()=>{fn=null},setInterval(){},clearTimeout(){},setTimeout(){}});
 w.window=w;
 const run=src=>vm.runInContext(src,w);
 for(const [,file] of read(name+'.html').matchAll(/<script src="([^"]+)"/g))vm.runInContext(read(file),w,{filename:file});
 return {run,msg,send(m){if(accept)accept(m);else e.message({data:m,source:parent})},step(ms=1000/60){t+=ms;fn?.(t)},draws:()=>draws};
}
const desktop=view('desktop'),play=view('scene','#play'),bones=view('scene','#joints'),sheet=view('scene','#sheet');
for(const v of [desktop,play,bones,sheet]){
 for(const {id} of desktop.run('CatModels').flatMap(a=>a.variants)){
  v.send({state:{...config,coat:id}});
  if(v===desktop)v.send({input:[450,270,'',0,0]});
  v.step();assert.equal(v.run('CatRig.coat'),id);
 }
 assert(v.draws()>0);
}
for(let i=0;i<16;i++)for(let direction=0;direction<8;direction++){
 sheet.send({index:i,direction,active:false,bone:true});sheet.send({step:1});sheet.send({step:-1});
}
desktop.send({state:config});desktop.send({input:[450,270,'',0,0]});desktop.step();
desktop.run("const baseDraw=drawYarn;drawYarn=(p,d,t)=>{window.pitch=p.pose.root.pitch;baseDraw(p,d,t)}");
let flips=0,prev,dir=0;
for(let i=0;i<360;i++){
 desktop.send({input:[450,270,'scroll',0,Math.floor(i/30)%2?-32:32]});
 desktop.step();
 assert.equal(desktop.run('cat.state'),'roll');
 const q=desktop.run('pitch');const pitch=Math.atan2(Math.sin(q-prev),Math.cos(q-prev));prev=q;
 if(pitch && dir*pitch<0)flips++;
 if(pitch)dir=Math.sign(pitch);
}
assert.equal(flips,11);desktop.send({stop:true});assert(desktop.run('cat===null'));
console.log('4 surfaces × 66 coats, 16 actions × 8 directions, 360 rolling frames, pause passed',flips);
