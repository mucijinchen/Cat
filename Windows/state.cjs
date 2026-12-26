'use strict';
const defaults={coat:'orange',size:48,chase:false,sensitivity:1,speed:1,rest:1,distance:9,volume:.65,audio:true,fullRoll:false,petting:true,debug:false,updates:true,paused:false};
const ranges={size:[32,92],speed:[.5,2],rest:[.5,4],sensitivity:[.65,1.7],distance:[0,60],volume:[0,1]};
function clean(source,animals){
  const state={...defaults};
  for(const [k,v] of Object.entries(source||{})){
    if(k==='coat' && animals.some(a=>a.variants.some(p=>p.id===v)))state.coat=v;
    if(Object.hasOwn(defaults,k) && typeof defaults[k]==='boolean' && typeof v==='boolean') state[k]=v;
    if(Object.hasOwn(ranges,k)&&Number.isFinite(v))state[k]=Math.max(ranges[k][0],Math.min(v,ranges[k][1]));
  }
  return state;
}
function tracker(send) {
 let down,drag=false,hold=false;
 function clear(){down=null;drag=hold=false}
 function finish(){
   const action=drag?'drop':hold?'release':'';
   clear();
   return action;
 }
 function step(p,action='',dx=0,dy=0,now=Date.now()){
   if(action==='left'){
     // A missed button-up must not leave the previous grip in the renderer.
     const previous=finish();
     if(previous)send(p,previous,0,0);
     down={...p,now};
   }
   if(action==='up'){
     action=finish();
   }else if(down && !action){
     if(!drag && Math.hypot(p.x-down.x,p.y-down.y)>4){
       if(hold) send(p,'release',0,0);
       drag=true;action='drag';
     }else if(!hold&&!drag&&now-down.now>=220){hold=true;action='hold'}
   }
   send(p,action,dx,dy);
 }
 return {step,clear,pressed:()=>!!down};
}
module.exports={clean,tracker,defaults};
