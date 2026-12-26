// Exercise the public sheet and measurement adapters with no display or audio devices.
'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const text=f=>fs.readFileSync(f,'utf8');
let errors=0;
function test(name,body){
  try {body();console.log('PASS',name)}
  catch(e){errors++;console.error('FAIL',name,e.message)}
}
const brush=new Proxy({},{get:(g,k)=>g[k]||(()=>{})});
const surface={style:{},getContext:()=>brush};
const s=vm.createContext({document:{querySelector:()=>surface},devicePixelRatio:1.25,
   addEventListener(){},requestAnimationFrame:()=>1,cancelAnimationFrame(){},performance:{now:()=>1000}});
s.window=s;
for (const [,file] of text('Resources/index.html').matchAll(/<script src="([^"]+)"/g)){
  if(file==='mixer.js')break;
  vm.runInContext(text('Vendor/Original/'+file),s);
}
vm.runInContext(text('Resources/sheet.js'),s);
s.CatRig.draw=()=>{};
const {names,clips}=s.CatClips;
const base={width:521,height:328,rate:1,direction:6,joints:false,black:'orange',playing:false};
function at(action,turn,playing=false,endHold=0){
  let seen;
  const c=clips[names[action]],old=c.pose;
  c.pose=(u,y)=>{seen=u;return old(u,y)};
  try{s.muciSheet({...base,action,endHold,elapsed:turn*c.duration,playing});return seen}
  finally{c.pose=old}
}
test('Paused detail uses exact poses including the right edge of looping clips',()=>{
  let count=0;
  for(const [i,name] of names.entries()){
    const c=clips[name];
    for(let f=0;f<c.frames;f++){
      const phase=f/(c.loop?c.frames:c.frames-1);
      const got=at(i,(f+.73)/c.frames);
      assert(Math.abs(got-phase)<1e-9,name+' '+f+' expected '+phase+' saw '+got);
      count++;
    }
    assert(Math.abs(at(i,.999999)-(c.loop?1-1/c.frames:1))<1e-9);
  }
  assert.equal(count,446);
});
test('Live detail remains continuous at sub-frame speeds and wraps without a hold',()=>{
  for(let i=0;i<names.length;i++)for(const t of [.0001,.37489,.9987,3.512]){
    assert(Math.abs(at(i,t,true)-t%1)<1e-9);
  }
});
test('Reference detail timeline includes 8 end poses for 0.6 seconds, 8 loops stay continuous',()=>{
  let single=0;
  for(const [i,name] of names.entries()){
    const c=clips[name],d=c.duration;
    if(c.loop){assert(Math.abs(at(i,1.25,true,.6)-.25)<1e-9);continue}
    single++;
    for(const t of [0,.001,.30,.599])assert(Math.abs(at(i,(d+t)/d,true,.6)-1)<1e-9,name+' at '+t);
    assert(Math.abs(at(i,(d+.63)/d,true,.6)-.03/d)<1e-9);
    for(let f=0;f<c.frames;f++){
      const phase=f/(c.frames-1);
      assert(Math.abs(at(i,phase,false,.6)-phase)<1e-9);
      assert(Math.abs(at(i,phase,true,.6)-phase)<1e-9);
    }
    assert.equal(at(i,(d+.5)/d,false,.6),1);
  }
  assert.equal(single,8);
});
function meter(){
  let flush,now=1000;const events=[];
  const w=vm.createContext({performance:{now:()=>now},CatRig:{coat:'orange'},lastMove:null,input(){},drawYarn(){},
    muciPostStatus:m=>events.push(JSON.parse(m.slice(7))),sound:{meow(){},diagnostics:()=>({})},
    setInterval:f=>{flush=f},setTimeout:f=>f()});
  w.window=w;vm.runInContext(text('Resources/measure.js'),w);
  function step(x,y,angle,state='roll'){
    now+=16;w.input(5,6,'orange',.64,'scroll',x,y);
    w.drawYarn({state,pose:{root:{pitch:angle}}},.016,now);
  }
  return {step,report(){flush();return events.at(-1)},events};
}
test('Measure counts drawn rotations separately from ignored input and includes horizontal wheels',()=>{
  const m=meter();
  for(let i=0;i<10;i++)m.step(i<5?1:-1,0,0,'idle');
  const row=m.report();
  assert.equal(row.wheel,10);assert.equal(row.requestedTurns,1);assert.equal(row.turns,0);
  assert.equal(row.stats[2][0],0);
});
test('Wrap across ±π is continuous, a real reversal straddling a report is counted once',()=>{
  const m=meter();
  for(const a of [2.8,2.9,3,3.1,-3.08,-2.98])m.step(0,2,a);
  assert.equal(m.report().turns,0);
  for(const a of [-3.08,3.1,3,2.9,2.8,2.7,2.6])m.step(0,2,a);
  const row=m.report();
  assert.equal(row.turns,1);assert.equal(row.requestedTurns,0);assert.equal(row.stats[2][0],7);
  m.step(0,2,0,'idle');m.step(0,2,.1);m.step(0,2,.2);
  assert.equal(m.report().turns,0);
});
test('Measurement drains trailing intervals once, then remains silent without new frames',()=>{
  const m=meter();for(let i=0;i<8;i++)m.step(0,1,i*.01);
  m.report();m.report();m.report();
  assert.equal(m.events.reduce((n,r)=>n+r.frames,0),7);
  assert.equal(m.events.length,2);
});
if(errors)process.exitCode=1;
