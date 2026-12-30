// Exercise the actual studio routing, including deliveries queued by old frames.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const state={...require('./state.cjs').defaults,coat:'black',audio:true,volume:.7},sent=[],host=[];
let deliver,route;
const elements={};
const blank=()=>({dataset:{},previousElementSibling:{},classList:{toggle(){}},append(){},replaceChildren(){},
 replaceWith(next){elements[next.id]=next},contentWindow:{postMessage:m=>sent.push(m)}});
const context=vm.createContext({
 catHost:{send:(...m)=>host.push(m),receive:f=>deliver=f},
 chrome:{webview:{postMessage:v=>host.push(v)}},Option:class {},
 document:{body:blank(),querySelectorAll(){return []},getElementById:id=>elements[id]??=blank(),createElement:blank},
 addEventListener:(k,fn)=>{if(k==='message')route=(source,data)=>fn({source,data:{route:elements.scene.src?.slice('scene.html'.length).split('#')[0],...data}})}
});
context.top=context.window=context;
vm.runInContext(fs.readFileSync('Windows/runtime.js','utf8'),context);
vm.runInContext(fs.readFileSync('Windows/studio.js','utf8'),context);
deliver({displayHz:120});
deliver({state,animals:[{name:'cat',variants:[{title:'black',id:'black'}]}]});
deliver({page:'play'});
const live=elements.scene.contentWindow,inspector=elements.inspector.contentWindow,panels=[];
inspector.postMessage=m=>panels.push(m);
route(inspector,{loaded:'classic'});
route(live,{loaded:'play'});
assert.equal(panels.at(-1).layout.showSide,false);
assert.equal(panels.find(p=>p.state).displayHz,120);
assert(!elements.closeup&&!elements.freePlay&&!elements.demos&&!elements.export);
for(const hz of [60,144,240,360,0,120]){
 deliver({displayHz:hz});
 assert.equal(sent.at(-1).displayHz,hz);
 assert.equal(panels.at(-1).displayHz,hz);
 assert.equal(elements.scene.contentWindow,live);
}
for(let i=0;i<100;i++){
 route(live,{inside:true});assert.deepEqual(host.at(-1),['inside',true]);
 deliver({blocked:true});
 const count=host.length;
 route(live,{inside:true});route(live,{pcm:'pcm:1:late'});
 assert.equal(host.length,count);
 route(live,{pcm:'pcm:1:'});assert.equal(host.at(-1),'pcm:1:');
 deliver({page:'settings'});
 assert.equal(panels.at(-1).layout.showSide,true);
 assert.equal(sent.at(-1).blocked,true);
 deliver({page:'joints'});
 assert(sent.at(-1).guides);
 deliver({blocked:false});deliver({page:'play'});
 assert.equal(sent.at(-1).guides,null);
 assert.equal(elements.scene.contentWindow,live);
 assert.equal(elements.inspector.contentWindow,inspector);
}
console.log('PASS 100 single-scene Windows home cycles with delayed focus and audio messages');
for(let i=0;i<60;i++){
 elements.showInspector.onclick();
 elements.showGuides.onclick();
 assert.equal(sent.at(-1).blocked,false);assert(sent.at(-1).guides);
 assert.equal(panels.at(-1).layout.showSide,true);
 const mark=host.length;
 route(live,{edit:{audio:true}});
 route(inspector,{pcm:'pcm:1:late'});route(inspector,{edit:{coat:'dog'},route:'?old'});
 assert.equal(host.length,mark);
 route(inspector,{edit:{coat:'dog'}});assert.deepEqual(host.at(-1),['settings',{coat:'dog'}]);
 elements.showInspector.onclick();assert.equal(panels.at(-1).layout.showSide,false);
 route(live,{inside:true});route(inspector,{inside:true});route(live,{inside:false});
 assert.deepEqual(host.at(-1),['inside',true]);
 route(inspector,{inside:false});assert.deepEqual(host.at(-1),['inside',false]);
 route(inspector,{select:i%16});assert.equal(panels.at(-1).index,i%16);assert(panels.at(-1).active);
 elements.showGuides.onclick();
 assert.equal(sent.at(-1).guides,null);assert.equal(elements.toggle.textContent,'暂停');
 route(live,{manual:true});assert.equal(panels.at(-1).index,-1);
 const hidden=host.length;route(inspector,{edit:{coat:'orange'}});assert.equal(host.length,hidden);
 assert.equal(elements.scene.contentWindow,live);
 assert.equal(elements.inspector.contentWindow,inspector);
}
console.log('PASS 60 guide and settings cycles, edit ownership, replays and stale inspector rejection');
// Action buttons and the volume slider are outside the play iframe.
{
 const events={},calls=[],timers=new Set();
 const parent={postMessage:m=>{if('inside'in m)calls.push('inside:'+m.inside)}};
 const on=(key,fn)=>events[key]=fn;
 const view={parent,location:{hash:'#play'},performance:{now:()=>0},innerWidth:800,innerHeight:600,
  CatClips:{names:['roll'],clips:{roll:{}}},document:{body:{style:{},addEventListener:on}},addEventListener:on,
  muciDemoEnabled:()=>true,muciPlay:{visible(){},place(){},configure(){},cancel(){},trigger(){calls.push('roll')},meow(){calls.push('meow')},audioFocus:v=>calls.push('audio:'+v)},
  setTimeout(f){timers.add(f);return f},clearTimeout(f){timers.delete(f)}};
 view.window=view;
 vm.runInNewContext(fs.readFileSync('Windows/scene.js','utf8'),view);
 const cmd=data=>events.message({source:parent,data});
 cmd({state:{coat:'orange',scale:.64}});
 cmd({trigger:0});
 assert.deepEqual(calls,['inside:true','audio:true','roll']);
 cmd({simulate:1});assert.equal(calls.at(-1),'meow');assert.equal(timers.size,1);
 for(const f of timers){timers.delete(f);f()}
 assert.deepEqual(calls.slice(-2),['audio:false','inside:false']);
 for(const stop of [()=>events.blur(),()=>cmd({cancel:true}),()=>cmd({reset:true}),()=>cmd({state:{coat:'black'}}),()=>cmd({blocked:true})]){
  calls.length=0;cmd({simulate:0});assert.deepEqual(calls,['inside:true','audio:true','meow']);
  stop();assert.equal(timers.size,0);assert.deepEqual(calls.slice(-2),['audio:false','inside:false']);
 }
 cmd({blocked:false});calls.length=0;
 parent.document={hasFocus:()=>false};
 events.pointerenter({});assert.equal(calls.length,0);
 cmd({cancel:true});calls.length=0;
 cmd({trigger:0});cmd({simulate:1});cmd({voice:1});
 assert.deepEqual(calls,[],'late demos cannot restore sound after deactivation');
 assert.equal(timers.size,0);
 cmd({state:{...state,test:true}});cmd({simulate:1});
 assert.deepEqual(calls,['inside:true','audio:true','meow']);
 cmd({cancel:true});cmd({state});
 parent.document.hasFocus=()=>true;
 cmd({simulate:0});events.pointerenter({});assert.equal(timers.size,0);
 events.pointerleave({});assert.deepEqual(calls.slice(-2),['audio:false','inside:false']);
 console.log('PASS play preview routing, timeout, blur, cancellation, reset, pet change and blocking');
}
