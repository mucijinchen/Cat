// Replay the packaged entry points without launching WebView2 or injecting OS events.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve('.build/windows/nativeCat/Cat/web');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const config={...require('./state.cjs').defaults,scale:.67,audio:false};
function view(name,hash=''){
 let t=1000,fn,accept,draws=0;
 const e={},msg=[],paint=new Proxy({getTransform:()=>({a:1,b:0}),measureText:()=>({width:50}),fill(){draws++}},{get:(o,k)=>o[k]||(()=>{})});
 function surface(){return {style:{},cloneNode:surface,getContext:()=>paint,addEventListener(){},append(){}}}
 const captured=new Set(),body=surface();
 Object.assign(body,{addEventListener:(key,f)=>{e[key]=f},setPointerCapture:id=>captured.add(id),
  hasPointerCapture:id=>captured.has(id),releasePointerCapture:id=>captured.delete(id)});
 const canvas=surface(),parent={postMessage:m=>msg.push(m)};
 const w=vm.createContext({console,location:{hash},parent,document:{body,querySelector:()=>canvas,createElement:surface},
  addEventListener:(key,f)=>{e[key]=f},innerWidth:1024,innerHeight:640,devicePixelRatio:1.25,
  catHost:{send:(...v)=>msg.push(v),receive:f=>{accept=f}},requestAnimationFrame:f=>{fn=f;return 1},
  performance:{now:()=>t},cancelAnimationFrame:()=>{fn=null},setInterval(){},clearTimeout(){},setTimeout(){}});
 w.window=w;
 const run=src=>vm.runInContext(src,w);
 for(const [,file] of read(name+'.html').matchAll(/<script src="([^"]+)"/g))vm.runInContext(read(file),w,{filename:file});
 return {run,msg,events:e,captured,send(m){if(accept)accept(m);else e.message({data:m,source:parent})},step(ms=1000/60){t+=ms;fn?.(t)},draws:()=>draws};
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
// The scene receives browser pointer events, independently of desktop Raw Input.
{
 const {events:e,captured,run,msg}=play;
 const inside=()=>msg.findLast(m=>'inside'in m)?.inside;
 const grip=()=>{
  play.send({state:config,reset:true});play.step();
  const {x,y}=run('yarn.center()');
  const p={clientX:x,clientY:y,pointerId:1,button:0,buttons:1};
  e.pointerenter(p);e.pointerdown(p);e.pointermove({...p,clientX:x+20});
  assert(run('held')&&captured.has(1)&&inside());
  return p;
 };
 const p=grip(),other={...p,pointerId:2};
 e.pointerdown(other);e.pointermove({...other,buttons:0});
 e.pointerup(other);e.pointercancel(other);e.pointerleave(other);
 assert(run('held')&&captured.has(1)&&!captured.has(2)&&inside());
 e.pointermove({...p,buttons:0}); // no up, capture still reported
 assert(!run('held')&&!captured.size);
 e.pointerleave({...p,buttons:0});assert(!inside());
 const gone=grip();captured.clear();e.pointerleave(gone);
 assert(!run('held')&&!inside());
 grip();play.send({state:{...config,coat:'mainecoon'}});
 assert(!run('held')&&!captured.size&&!inside());
 grip();e.blur();assert(!run('held')&&!captured.size&&!inside());
 const up=grip();e.pointerup({...up,buttons:0,clientX:-1});captured.clear();
 assert(!run('held')&&!inside());
 console.log('Playground pointer ownership, missed releases, pet switch and blur passed.');
}
desktop.send({state:config});desktop.send({input:[450,270,'',0,0]});desktop.step();
desktop.send({toy:true});desktop.step();
desktop.run('const originalBall=yarn');
for(const coat of ['black','mainecoon','orange']){
 desktop.send({state:{...config,coat}});
 desktop.send({input:[450,270,'',0,0]});desktop.step();
 assert(desktop.run('!!yarn && !ballCanvas.hidden'),coat+' lost the pinned ball');
 if(coat==='black')assert(desktop.run('yarn===originalBall'));
}
desktop.send({toy:false});
assert(desktop.run('!yarn && ballCanvas.hidden'));
const motion=desktop.run('CatConfig.tracker')(({x,y},action,dx,dy)=>desktop.send({input:[x,y,action,dx,dy]}));
const start={x:450,y:270},end={x:465,y:270};
motion.step(start,'left');motion.step(end);desktop.step();
assert(desktop.run('held'));
motion.step(end,'left');motion.step(end,'up');
assert(desktop.run('!held'));
for(let i=0;i<90;i++)desktop.step();
assert(desktop.run("!yarn && cat.state!=='stretch'"));
console.log('Pinned ball across species and recovery after a missed release passed.');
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
