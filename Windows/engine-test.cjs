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
 const w=vm.createContext({console,Path2D:class {moveTo(){} ellipse(){}},location:{hash},parent,document:{body,querySelector:()=>canvas,createElement:surface},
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
  v.send({state:{...config,coat:id,mark:'paw',stripes:{orange:{on:true,ink:'#1c7fc4'}}}});
  if(v===desktop)v.send({input:[450,270,'',0,0]});
  v.step();assert.equal(v.run('CatRig.coat'),id);
  assert.equal(v.run('CatRig.COATS.orange.stripe'),'#1c7fc4');
  assert.match(v.run('PawPrints.match(CatRig.coat)'),/^#[0-9a-f]{6}$/i);
 }
 assert(v.draws()>0);
}
const disabled=['click','drag','scroll','shake','purr','rest','meow'];
for(const v of [play,bones]){
 v.send({state:{...config,off:disabled}});
 const mask=Array.from(v.msg.filter(m=>m.disabledDemos).at(-1).disabledDemos);
 assert.deepEqual(mask.map((off,i)=>off?i:-1).filter(i=>i>=0),[3,5,6,7,8,9,10,11,12,13,14,15]);
 const count=v.msg.length;
 for(const trigger of [3,6,10,11,12,13,14,15])v.send({trigger});
 v.send({simulate:1});
 assert.equal(v.msg.length,count,'disabled demo must not take audio focus');
 v.send({state:config});assert(!v.msg.filter(m=>m.disabledDemos).at(-1).disabledDemos.some(Boolean));
}
console.log('PASS actual demo flags on both interactive pages, disabled commands preserve audio focus');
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
 const chord=grip();e.pointermove({...chord,buttons:3});
 assert(run('held')&&captured.has(1));
 e.pointermove({...chord,buttons:2});assert(!run('held')&&!captured.size);
 e.pointerup({...chord,button:2,buttons:0});assert(!run('held'));
 e.pointerdown({...chord,button:3,buttons:8});assert(!run('held')&&!captured.size);
 const late=grip();e.pointerup({...late,buttons:0,button:2});
 assert(!run('held')&&!captured.size&&!inside());
 const gone=grip();captured.clear();e.pointerleave(gone);
 assert(!run('held')&&!inside());
 grip();play.send({state:{...config,coat:'mainecoon'}});
 assert(!run('held')&&!captured.size&&!inside());
 grip();e.blur();assert(!run('held')&&!captured.size&&!inside());
 const up=grip();e.pointerup({...up,buttons:0,clientX:-1});captured.clear();
 assert(!run('held')&&!inside());
 console.log('Playground pointer ownership, missed releases, pet switch and blur passed.');
 // The desktop suppresses inside=true while locked or minimized. The
 // playground must not silently latch its own focus on delayed input.
 const lockedPointer=grip();
 run(`const calls=[];
   for(const k of ['audioFocus','trigger','meow','scroll','move','down']){
    const call=muciPlay[k];muciPlay[k]=(...args)=>{calls.push([k,args[0]]);return call(...args)};
   }`);
 play.send({blocked:true});
 assert(!run('held')&&!captured.size&&!inside());
 assert(run("calls.some(([k,v])=>k==='audioFocus'&&!v)"));
 const reported=msg.filter(m=>'inside'in m).length;
 const hover={...lockedPointer,buttons:0};
 const scroll={...hover,deltaMode:0,deltaX:0,deltaY:20,preventDefault(){}};
 run('calls.length=0');
 play.send({blocked:true,state:{...config,coat:'black'}});
 e.pointerenter(hover);e.pointermove(hover);e.pointerdown(lockedPointer);e.wheel(scroll);
 play.send({trigger:15});play.send({voice:1});play.send({simulate:1});
 assert(!run('held')&&!captured.size&&!run('calls.length'));
 assert.equal(msg.filter(m=>'inside'in m).length,reported);
 play.send({blocked:false});e.pointermove(hover);
 assert(inside()&&run("calls.some(([k,v])=>k==='audioFocus'&&v)"));
 play.send({cancel:true});assert(!inside());
 play.send({blocked:true});play.send({blocked:false});e.wheel(scroll);
 assert(inside()&&run("calls.some(([k])=>k==='scroll')"));
 e.pointerleave(hover);assert(!inside());
 console.log('Blocked playground releases drag and audio, ignores late input and restores hover or wheel focus.');
}
// The Windows installer packages its own script copies. Exercise those
// copies after a draw suspension as well as the source-level fixtures.
for(const gap of [152,520]){
 const v=view('desktop');
 v.send({state:{...config,coat:'black',reduced:false}});
 v.send({input:[450,270,'',0,0]});v.step();
 v.run(`let hits=0,onset,phase;
  const capture=drawYarn;
  drawYarn=(p,d,t)=>{capture(p,d,t);phase=p.pose.eyes.phase*3600/(6*Math.PI)};
  sound.change=s=>{if(s==='spinFall'){hits++;onset=performance.now()}};
  cat.trigger('spinFall')`);
 for(let i=0;i<100;i++)v.step();
 v.run('setSceneVisible(false)');v.step(gap);
 v.run('setSceneVisible(true)');v.step();
 assert.equal(v.run('hits'),1);
 assert.ok(v.run('Math.abs(phase-(performance.now()-onset))')<.01);
}
console.log('PASS packaged Windows spin resume after 152 and 520 ms without lost time or repeated sound');
desktop.send({state:config});desktop.send({input:[450,270,'',0,0]});desktop.step();
desktop.send({toy:true});desktop.step();
desktop.run('const originalBall=yarn');
for(const coat of ['black','mainecoon','orange']){
 desktop.send({state:{...config,coat}});
 desktop.send({input:[450,270,'',0,0]});desktop.step();
 assert(desktop.run('!!yarn && !ballCanvas.hidden'),coat+' lost the pinned ball');
 assert(desktop.run('yarn===originalBall'),'changing species must retain the parked ball');
}
desktop.send({toy:false});
assert(desktop.run('!yarn && ballCanvas.hidden'));
const motion=desktop.run('CatConfig.tracker')(({x,y},action,dx,dy)=>desktop.send({input:[x,y,action,dx,dy]}));
const start={x:450,y:270},end={x:465,y:270};
motion.step(start,'left');motion.step(end);desktop.step();
assert(desktop.run("!held&&!yarn&&cat.state==='stretch'"),'ordinary movement must not spawn a toy');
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
console.log('4 surfaces × 66 coats with paw matching and custom stripes, 16 actions × 8 directions, 360 rolling frames, pause passed',flips);
