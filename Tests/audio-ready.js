const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
function create(){
 let time=0,queue=[],played=0;
 const voice={loud:['a','b'],soft:['c']};
 class AudioContext{
  state='suspended';currentTime=1;
  createGain(){return {gain:{},connect(){return this}}}
  createAnalyser(){return this.createGain()}
  createBufferSource(){return {connect(v){return v},stop(){},start(){played++},playbackRate:{}}}
  decodeAudioData(bytes,cb){queue.push([time+80,()=>cb({})])}
  resume(){queue.push([time+30,()=>this.state='running'])}
  suspend(){this.state='suspended'}
 }
 const w=vm.createContext({AudioContext,performance:{now:()=>time},atob:()=>'',CatRig:{animal:'cat',coat:'black'},
  CatSounds:{voices:{cat:voice},a:'YQ==',b:'YQ==',c:'YQ=='},setTimeout:(f,t)=>queue.push([time+t,f])});
 w.window=w;
 vm.runInContext(fs.readFileSync('Resources/mixer.js','utf8')+';window.audio=sound',w);
 w.audio.set(true,.65,true);
 return {w,step(t){for(;time<=t;time++){const jobs=queue;queue=[];for(const [at,f] of jobs)if(at<=time)f();else queue.push([at,f])}return played}};
}
for(const action of ['cold','mute','reset','switch','retrigger','resume']){
 const {w,step}=create();w.audio.meow(1);assert.equal(step(25),0);
 if(action==='mute')w.audio.set(false);
 if(action==='reset')w.audio.reset();
 if(action==='switch')w.CatRig.coat='orange';
 if(action==='retrigger')w.audio.meow(0);
 if(action==='resume'){w.audio.set(false);w.audio.set(true);w.audio.meow(0)}
 assert.equal(step(800),['cold','resume','retrigger'].includes(action)?1:0,action);
}
console.log('Cold start, resume, cancellation and single voice checks passed.');
