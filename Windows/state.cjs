'use strict';
// Fixed IDs from the bundled coat registry. Persist IDs rather than translated labels.
const shortHair=['black','orange','cat-grey','cat-white','cat-cream','cat-brown'];
const actionIds=['click','drag','scroll','shake','purr','rest','meow'];
const validInk=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:null;
const speciesKey=a=>shortHair.includes(a.variants[0].id)?'cat':a.variants[0].id;
const defaults={coat:'orange',size:48,chase:false,sensitivity:1,speed:1,rest:1,distance:9,volume:.5,audio:true,fullRoll:true,outlineBlack:false,petting:true,dragBall:false,debug:false,updates:true,paused:false,mark:'system',avoidText:false,replaceArrow:false,busyCursor:true,ink:{},stripes:{},off:[],last:{}};
const ranges={size:[30,105],speed:[.5,2],rest:[.5,4],sensitivity:[.65,1.7],distance:[0,60],volume:[0,1]};
function clean(source,animals){
  source=source||{};
  const state={...defaults};
  for(const [k,v] of Object.entries(source||{})){
    if(k==='coat' && animals.some(a=>a.variants.some(p=>p.id===v)))state.coat=v;
    if(Object.hasOwn(defaults,k) && typeof defaults[k]==='boolean' && typeof v==='boolean') state[k]=v;
    if(Object.hasOwn(ranges,k)&&Number.isFinite(v))state[k]=Math.max(ranges[k][0],Math.min(v,ranges[k][1]));
  }
  // Older profiles use petting only. Keep both representations in sync on subsequent writes.
  // Profiles saved before per-action switches used a ball on ordinary drags.
  if(typeof source.petting==='boolean'&&!Object.hasOwn(source,'off')&&!Object.hasOwn(source,'dragBall'))state.dragBall=true;
  const off=Array.isArray(source.off)?source.off:state.petting?[]:['purr'];
  state.off=actionIds.filter(id=>off.includes(id));
  state.petting=!state.off.includes('purr');
  if(source.mark==='paw'||source.mark==='dot')state.mark=source.mark;
  state.replaceArrow=state.mark!=='system';
  state.ink={paw:validInk(source.ink?.paw),dot:validInk(source.ink?.dot)};
  state.stripes={};
  for(const {id} of animals.flatMap(a=>a.variants)){
    const row=source.stripes?.[id];
    if(!shortHair.includes(id)&&(!row||typeof row!=='object'))continue;
    const on=typeof row?.on==='boolean'?row.on:['orange','cat-brown','mainecoon','mainecoon-silver','mainecoon-red'].includes(id);
    const style=state.stripes[id]={on,ink:validInk(row?.ink)};
    if(id!=='black'&&typeof row?.outline==='boolean')style.outline=row.outline;
  }
  state.last={};
  for(const animal of animals){
    const key=speciesKey(animal);
    const id=animal.variants.some(p=>p.id===state.coat)?state.coat:source.last?.[key];
    if(animal.variants.some(p=>p.id===id))state.last[key]=id;
  }
  return state;
}
// Capture the target at mouse-down. Crossing a ball with a file never picks it up.
function tracker(send,hit=()=>null,temporary=()=>false) {
 let down=null,grip=false;
 function clear(){down=null;grip=false}
 function cancel(p){
   if(down && grip && p)send(p,'cancel',0,0);
   clear();
 }
 function step(p,action='',dx=0,dy=0,now=globalThis.performance?.now?.()??Date.now()){
   if(action==='left'){
     cancel(p);
     const target=hit(p);
     down={...p,now,temporary:temporary(),toy:target==='body'||target==='tail'?target:null};
     if(down.toy)action='';
   }else if(action==='up'){
     const moved=down&&Math.hypot(p.x-down.x,p.y-down.y)>4;
     action=down?.toy?(grip?'drop':moved?'':'tap'):(grip?'release':'');
     clear();
   }else if(down && !grip){
     const moved=Math.hypot(p.x-down.x,p.y-down.y)>4;
     if(moved || (!down.toy && now-down.now>=220)){
       grip=true;
       if(moved&&!down.toy&&down.temporary)down.toy='body';
       const command=down.toy?(down.toy==='tail'?'dragTail':'drag'):'hold';
       // Raw Input may supply movement and a wheel or secondary button in
       // one packet. Deliver the threshold crossing before the other action.
       if(action)send(p,command,0,0);
       else action=command;
     }
   }
   send(p,action,dx,dy);
 }
 return {step,clear,cancel,pressed:()=>!!down,onToy:()=>!!down?.toy};
}
module.exports={clean,tracker,defaults};
