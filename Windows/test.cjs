const assert=require('node:assert/strict'),{tracker,clean}=require('./state.cjs');
const a=[],p=tracker((_,action)=>a.push(action));
p.step({x:0,y:0},'left',0,0,0);p.step({x:.1,y:.1},'',0,0,220);p.step({x:9,y:0},'',0,0,300);p.step({x:0,y:0},'up');
assert.deepEqual(a,['left','hold','','release']);
for(const [target,expected] of [[null,'hold'],['body','drag'],['tail','dragTail']]){
 const out=[],q=tracker((p,action)=>out.push(action),p=>p.x===0?target:'body');
 q.step({x:0,y:0},'left',0,0,0);
 q.step({x:4,y:0},'',0,0,20);
 q.step({x:4.01,y:0},'',0,0,40);
 q.step({x:11,y:0},'',0,0,400);
 q.step({x:11,y:0},'up');
 assert.deepEqual(out,[target?'':'left','',expected,'',target?'drop':'release']);
 q.step({x:0,y:0},'left',0,0,0);
 q.step({x:0,y:0},'up');
 assert.equal(out.at(-1),target?'tap':'');
 q.step({x:0,y:0},'left',0,0,0);q.step({x:6,y:0},'',0,0,30);
 q.cancel({x:6,y:0});q.cancel(null);q.step({x:20,y:0},'up');
 assert.deepEqual(out.slice(-2),['cancel','']);
 assert(!q.pressed());
}
// A second down replaces a missed release, without throwing the toy.
for(const [target,action] of [[null,'hold'],['body','drag'],['tail','dragTail']]){
 const events=[],motion=tracker((_,event)=>events.push(event),()=>target);
 motion.step({x:0,y:0},'left',0,0,0);
 motion.step({x:10,y:0},'',0,0,250);
 motion.step({x:10,y:0},'left',0,0,300);
 motion.step({x:10,y:0},'up',0,0,350);
 const press=target?'':'left';
 assert.deepEqual(events,[press,action,'cancel',press,target?'tap':'']);
 assert.equal(motion.pressed(),false);
}
console.log('Ordinary dragging, toy body/tail, crossed toy, tap, cancellation and threshold passed.');
const s=clean({size:400,coat:'bad',audio:0,volume:-5},[]);
assert.equal(s.size,105);assert.equal(s.volume,0);assert.equal(s.coat,'orange');assert.equal(s.audio,true);
const fs=require('node:fs'),vm=require('node:vm');
const outgoing=[],frames=[],timers=[];
let message;
const w=vm.createContext({CatConfig:require('./state.cjs'),CatModels:[{scale:1,variants:[{id:'black'},{id:'orange'}]}],
 chrome:{webview:{addEventListener:(k,f)=>message=data=>f({data}),postMessage:m=>outgoing.push(m)}},
 clearTimeout(){},setTimeout:f=>timers.push(f),matchMedia:()=>({matches:false})});
w.window=w.top=w;
vm.runInContext(fs.readFileSync('Windows/host.js','utf8'),w);
w.catHost.receive(v=>frames.push(v));
message({ping:true});
assert.equal(outgoing.at(-1),'pong');
message({hardware:{test:true,mouse:true,locked:true}});
assert.equal(outgoing.at(-2),'flags:0100:black');
message({point:[30,40,'left',0,0]});message({voice:1});
assert.equal(frames.length,0);
message({hardware:{test:true,mouse:true,locked:false}});
assert.equal(outgoing.at(-2),'flags:1100:black');
message({point:[10,20,'',0,0],screen:1});
message({point:[10.1,20,'',0,0]});assert.equal(frames.at(-1).input[0],10.1);
message({settings:{coat:'orange'}});assert(outgoing.includes('flags:1100:orange'));
message({command:'toy'});assert(outgoing.includes('flags:1101:orange'));
message({inside:true});assert(frames.at(-1).stop);
message({voice:1});assert.equal(outgoing.at(-1),'sync:{"voice":1}');
message({inside:false});message({point:[15,15,'',0,0]});assert(frames.at(-1).toy);
for(const v of [1,-1,1,-1]){message({point:[12,10,'scroll',0,v]});assert.equal(frames.at(-1).input[4],v)}
message({locked:true});const count=frames.length;message({point:[0,0,'left',0,0]});assert.equal(frames.length,count);
message({locked:false});
message({inside:true});message({locked:true});message({inside:true});message({locked:false});
assert.equal(outgoing.at(-2),'flags:1101:orange');
message({command:'pause'});assert(outgoing.includes('flags:0111:orange'));
message({command:'sound'});assert(outgoing.includes('flags:0011:orange'));
message({command:'pause'});
for(const [audio,volume] of [[false,w.CatConfig.defaults.volume],[true,.23]]){
 message({settings:{audio,volume}});
 message({settings:{volume:0}});
 assert.equal(outgoing.at(-2),'flags:1001:orange');
 message({command:'sound'});
 assert.equal(outgoing.at(-2),'flags:1101:orange');
 assert.equal(frames.at(-1).state.volume,volume);
 message({command:'sound'});
 assert.equal(outgoing.at(-2),'flags:1001:orange');
}
message({settings:{coat:'black',audio:false,volume:.23,speed:1.8,updates:false,paused:true}});
message({command:'defaults'});
const resetState=JSON.parse(outgoing.at(-1).slice(5)).state;
assert.deepEqual([resetState.coat,resetState.audio,resetState.volume,resetState.speed,resetState.updates,resetState.paused],
 ['black',false,.23,1,false,true]);
console.log('Native bridge replay, settings, micro-movement, scrolling, lock, toy, pause, voice routing and drag passed.');
// The settings page can send a preview before the desktop gets a new
// pointer position. Use both shipping receivers and a silent audio sink.
{
 let dispatch,time=0;
 const played=[],events={};
 const desktop={CatConfig:w.CatConfig,CatModels:w.CatModels,matchMedia:w.matchMedia,
  chrome:{webview:{addEventListener:(_,fn)=>dispatch=data=>fn({data}),postMessage(){}}},
  Date:{now:()=>time},setTimeout(){},clearTimeout(){},addEventListener:(k,f)=>events[k]=f,
  document:{addEventListener:(k,f)=>events[k]=f},
  sound:{set:on=>desktop.on=on,preview:()=>played.push(['purr',desktop.on,desktop.level])},
  desktopOptions:s=>{desktop.on=s.audio;desktop.level=s.volume},
  muciText(){},muciBusy(){},muciMeow(v){desktop.cat?.meow(v)},
  muciStop(){desktop.cat=null},input(){desktop.cat={meow:v=>played.push([v,desktop.on,desktop.level])}}};
 desktop.window=desktop.top=desktop;vm.createContext(desktop);
 for(const file of ['host','desktop-client'])vm.runInContext(fs.readFileSync('Windows/'+file+'.js','utf8'),desktop);
 const first=()=>dispatch({point:[12,34,'',0,0],screen:1});
 const restore=()=>{dispatch({inside:true});dispatch({inside:false})};
 dispatch({hardware:{test:true}});dispatch({settings:{volume:.23}});first();
 for(const [request,key] of [[{command:'purr'},'purr'],[{voice:1},1]]){
  restore();dispatch(request);assert.equal(played.length,0);
  first();first();assert.deepEqual(played.splice(0),[[key,true,.23]]);
 }
 restore();dispatch({voice:0});dispatch({command:'purr'});first();
 assert.deepEqual(played.splice(0),[['purr',true,.23]]);
 for(const interrupt of [restore,()=>{time+=1000},()=>{dispatch({locked:true});dispatch({locked:false})},
   ()=>{dispatch({command:'pause'});dispatch({command:'pause'})},
   ()=>{dispatch({settings:{audio:false}});dispatch({settings:{audio:true}})},
   ()=>{desktop.document.hidden=true;events.visibilitychange();desktop.document.hidden=false},
   ()=>events.pagehide()]){
  restore();dispatch({voice:1});interrupt();first();assert.deepEqual(played,[]);
 }
 restore();dispatch({voice:1});dispatch({settings:{off:['meow']}});first();assert.deepEqual(played,[]);
 restore();dispatch({voice:1,preview:true});first();assert.deepEqual(played.splice(0),[[1,true,.23]]);
 console.log('PASS desktop previews after first position, expiry, lock, hide, pause and mute');
}
const samples=[],pending=[];
const pcm=vm.createContext({chrome:{webview:{postMessage:x=>samples.push(x)}},btoa,
 OfflineAudioContext:class{
  createBufferSource(){return {connect:v=>v,playbackRate:{},start(){}}}
  createGain(){return {gain:{},connect(){}}}
  startRendering(){return {then(f){pending.push(()=>f({getChannelData:()=>[0,.5,-1,1]}));return {catch(){}}}}}
 }});
pcm.window=pcm.top=pcm;
vm.runInContext(fs.readFileSync('Windows/pcm.js','utf8'),pcm);
const voice=pcm.catPCM.start({duration:1},1,.5);
voice.stop();pending.shift()();assert.deepEqual(samples,['pcm:0:']);
const loop=pcm.catPCM.start({duration:1},1,.5,[.1,.45]);pending.shift()();
assert.equal(samples[1].slice(0,6),'pcm:1:');
assert.equal(Buffer.from(samples[1].slice(6),'base64').readInt16LE(2),16384);
loop.stop();assert.equal(samples[2],'pcm:1:');
console.log('Native PCM channel selection, conversion and stale audio cancellation passed.');
// Background update results must never open a modal prompt.
(async()=>{
 let deliver,scheduled;
 const messages=[];
 const context=vm.createContext({
  CatConfig:require('./state.cjs'),CatModels:w.CatModels,CatVersion:'1.9.6',matchMedia:w.matchMedia,
  chrome:{webview:{addEventListener:(_,f)=>deliver=data=>f({data}),postMessage:s=>messages.push(s)}},
  AbortSignal,clearTimeout(){},setInterval(){},setTimeout:f=>scheduled=f,
  fetch:async()=>({ok:true,json:async()=>[{tag_name:'v9.0.0',draft:false,prerelease:false,assets:[{name:'Cat-Windows-x64.zip'}]}]})
 });
 context.window=context.top=context;
 vm.runInContext(fs.readFileSync('Windows/host.js','utf8'),context);
 context.catHost.receive(()=>{});
 deliver({hardware:{test:false}});scheduled();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(messages.at(-1),'available');
 deliver({command:'updates'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(messages.at(-1),'newer');
 console.log('Automatic and manual update notifications are distinct.');
})().catch(err=>{console.error(err);process.exitCode=1});

{
 const {tracker,clean}=require('./state.cjs');
 assert(!clean({},[]).dragBall);
 assert(clean({petting:false},[]).dragBall);
 assert(!clean({petting:true,off:[]},[]).dragBall);
 assert(!clean({petting:true,dragBall:false},[]).dragBall);
 let dragging=true;
 const path=[],motion=tracker((_,event)=>path.push(event),()=>null,()=>dragging);
 const p={x:5,y:30},q={x:20,y:30};
 motion.step(p,'left');dragging=false;motion.step(q);motion.step(q,'up');
 motion.step(p,'left');motion.step(q);motion.step(q,'up');
 assert.deepEqual(path,['left','drag','drop','left','hold','release']);
 console.log('PASS new and upgraded profiles, temporary ball and ordinary grip');
}
