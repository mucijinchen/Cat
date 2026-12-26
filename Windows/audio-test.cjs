// Exercise the shipping mixer and PCM bridge with silent, deterministic audio nodes.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let state='running',native=false,nativeStarts=0,now=0;
const playing=new Set(),pending=[];
const connect=node=>node;
class AudioContext{
 get state(){return state}
 get currentTime(){return now/1000}
 createAnalyser(){return {connect,getFloatTimeDomainData(){}}}
 createGain(){return {connect,gain:{setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){},setTargetAtTime(){}}}}
 createBufferSource(){
  return {connect,playbackRate:{},start(){playing.add(this)},stop(){playing.delete(this);this.onended?.()}};
 }
 decodeAudioData(data,done){done({duration:1})}
 resume(){} suspend(){}
}
class OfflineAudioContext extends AudioContext{
 createBufferSource(){return {connect,playbackRate:{},start(){}}}
 startRendering(){
  return new Promise(resolve=>pending.push(()=>resolve({getChannelData:()=>[0,.5,-.5,0]})));
 }
}
function packet(s){
 if(!s.startsWith('pcm:1:'))return;
 native=s.length>6;
 if(native){
  assert(Buffer.from(s.slice(6),'base64').some(x=>x));
  ++nativeStarts;
 }
}
const w=vm.createContext({
 AudioContext,OfflineAudioContext,performance:{now:()=>now},atob,btoa,console,
 CatSounds:{voices:{cat:{loud:[],soft:[]}},roll:'QQ==',fall:'QQ==',loops:{roll:[0,.5]}},
 CatRig:{animal:'cat',coat:'black',ANIMALS:{cat:{kind:'cat'}}},
 chrome:{webview:{postMessage:packet}}
});
w.window=w.top=w;
for(const f of ['Windows/pcm.js','Resources/mixer.js'])vm.runInContext(fs.readFileSync(f,'utf8'),w,{filename:f});
const sound=vm.runInContext('sound',w);
function frames(n,action='roll'){
 for(let i=0;i<n;i++){
  now+=1000/60;sound.frame(action);
  assert(playing.size+Number(native)<=1,'Web Audio and WinMM must not overlap');
 }
}
async function finish(){
 assert.equal(pending.length,1,'expected a single pending PCM loop');
 pending.shift()();await Promise.resolve();
}
(async()=>{
 sound.set(true);
 for(let i=0;i<30;i++){
  frames(60);
  assert.equal(playing.size,1);
  state='suspended';frames(3);
  assert.equal(playing.size,0,'Web Audio still owns the suspended loop');
  await finish();frames(120);
  assert(native);assert.equal(nativeStarts,i+1);
  state='running';frames(3);
  assert(!native);assert.equal(playing.size,1);
 }
 // If Web Audio recovers before offline rendering finishes, discard the stale PCM.
 state='suspended';frames(3);state='running';frames(3);await finish();
 assert(!native);assert.equal(playing.size,1);assert.equal(nativeStarts,30);
 frames(30,'idle');
 assert.equal(playing.size,0);
 state='suspended';frames(3);await finish();assert(native);
 frames(3,'idle');
 assert(!native);assert.equal(pending.length,0);
 assert.equal(sound.diagnostics().loops.length,0);
 sound.change('spinFall','idle');
 sound.frame('');
 await finish();
 assert.equal(pending.length,0);
 console.log('PASS 30 Web Audio/WinMM loop handoffs, late PCM cancellation and idle cleanup');
})().catch(err=>{console.error(err);process.exitCode=1});
