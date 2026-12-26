const assert=require('node:assert/strict'),{tracker,clean}=require('./state.cjs');
const a=[],p=tracker((_,action)=>a.push(action));
p.step({x:0,y:0},'left',0,0,0);p.step({x:.1,y:.1},'',0,0,220);p.step({x:9,y:0},'',0,0,300);p.step({x:0,y:0},'up');
assert.deepEqual(a,['left','hold','release','drag','drop']);
const s=clean({size:400,coat:'bad',audio:0,volume:-5},[]);
assert.equal(s.size,92);assert.equal(s.volume,0);assert.equal(s.coat,'orange');assert.equal(s.audio,true);
const fs=require('node:fs'),vm=require('node:vm');
const outgoing=[],frames=[],timers=[];
let message;
const w=vm.createContext({CatConfig:require('./state.cjs'),CatModels:[{scale:1,variants:[{id:'black'},{id:'orange'}]}],
 chrome:{webview:{addEventListener:(k,f)=>message=data=>f({data}),postMessage:m=>outgoing.push(m)}},
 clearTimeout(){},setTimeout:f=>timers.push(f),matchMedia:()=>({matches:false})});
w.window=w.top=w;
vm.runInContext(fs.readFileSync('Windows/host.js','utf8'),w);
w.catHost.receive(v=>frames.push(v));
message({hardware:{test:true,mouse:true}});
assert(outgoing.includes('flags:1100:black'));
message({point:[10,20,'',0,0],screen:1});
message({point:[10.1,20,'',0,0]});assert.equal(frames.at(-1).input[0],10.1);
message({settings:{coat:'orange'}});assert(outgoing.includes('flags:1100:orange'));
message({command:'toy'});assert(outgoing.includes('flags:1101:orange'));
message({inside:true});assert(frames.at(-1).stop);
message({voice:1});assert.equal(outgoing.at(-1),'sync:{"voice":1}');
message({inside:false});message({point:[15,15,'',0,0]});assert(frames.at(-1).toy);
for(const v of [1,-1,1,-1]){message({point:[12,10,'scroll',0,v]});assert.equal(frames.at(-1).input[4],v)}
message({locked:true});const count=frames.length;message({point:[0,0,'left',0,0]});assert.equal(frames.length,count);
message({locked:false});message({command:'pause'});assert(outgoing.includes('flags:0111:orange'));
message({command:'sound'});assert(outgoing.includes('flags:0011:orange'));
console.log('Native bridge replay, settings, micro-movement, scrolling, lock, toy, pause, voice routing and drag passed.');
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
