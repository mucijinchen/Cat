(()=>{
 const page=location.hash.slice(1),panel=page==='classic',sheet=panel||page==='sheet',post=data=>parent.postMessage({...data,route:location.search},'*');
 let models,actions,liveGuides=null,closeUp=false,previewing=false,loadingTimer;
 const notify=edit=>post({edit});
 if(panel){
   muciClassic.interact=inside=>post({inside});
   muciClassic.select=select=>post({select});
 }
 const clips=CatClips.names.map(n=>CatClips.clips[n]);
 let state,index=-1,active=!panel,direction=5,rate=1,bone=false,elapsed=0,origin=performance.now(),focus=false,capture=null;
 let blocked=false,buttonMask=0;
 const duration=()=>index<0?4:clips[index].duration;
 const endHold=()=>index>=0&&clips[index].loop===false ? .6 : 0;
 const clock=()=>elapsed+(active&&!blocked?(performance.now()-origin)*rate/1000:0);
 // Keep grid time unbounded. The 4-second slider is a readout, not a
 // shared duration for all 16 clips. Match LabSheet.swift's 60 Hz steps.
 const position=t=>{
   const d=duration(),span=d+endHold(),r=t%span;
   const local=t>0&&span-r<=4*Number.EPSILON*t?0:r<0?r+span:r;
   return Math.min(local,d);
 };
 // The two endpoints of a one-shot are both frames. Looping clips do
 // not duplicate their initial frame at the right edge of the slider.
 const sampleIndex=(u,n)=>Math.min(n-1,endHold()?Math.round(u*(n-1)):Math.floor(u*n+1e-8));
 const sampleTime=(i,n)=>i===(n-1)&&endHold()?duration():i*duration()/(endHold()?n-1:n);
 function frameStep(delta){
   if(index<0){
     const next=(Math.floor(elapsed*60+1e-8)+delta)/60;
     return next<0?position(next):next;
   }
   const n=clips[index].frames,d=duration();
   const i=sampleIndex(position(elapsed)/d,n);
   return sampleTime((i+delta%n+n)%n,n);
 }
 let progressTimer;
 function progress(){post({progress:position(clock())/duration()})}
 function pauseSheet(){
   if(progressTimer!=null)clearInterval(progressTimer);
   progressTimer=undefined;
   if(!panel)muciSheet(null);
 }
 function repaint(){
  if(blocked)return;
  if(!active){
    if(progressTimer!=null)clearInterval(progressTimer);
    progressTimer=undefined;
    progress(); // one update for a seek, step or pause
  }else if(progressTimer==null)progressTimer=setInterval(progress,60);
  const frame={width:innerWidth,height:innerHeight,elapsed,endHold:endHold(),playing:active,rate,action:index,direction,black:state.coat,joints:bone,outlineBlack:state.outlineBlack,stripes:state.stripes};
  if(panel){
   muciClassic.playback(frame);
   post({previewFrame:{action:index,playing:active,rate,direction,joints:bone,elapsed,endHold:endHold()}});
  }else muciSheet(frame);
 }
 function reset(){
  clearTimeout(loadingTimer);
  muciPlay.place(innerWidth*.5,innerHeight*.605,true);
 }
 function cancelDrag(){
   const id=capture;
   capture=null;buttonMask=0;
   if(id!=null&&document.body.hasPointerCapture(id))document.body.releasePointerCapture(id);
   muciPlay.cancel();
 }
 // Do not let a demo and the desktop play over one another. A stale timer
 // must never re-enable sound after the window loses focus.
 const foreground=()=>parent.document?.hasFocus?.()!==false;
 let demoTimer,ownsAudio=false;
 function ownership(active){
   if(active===ownsAudio)return;
   ownsAudio=active;
   if(active)post({inside:true});
   muciPlay.audioFocus(active);
   if(!active)post({inside:false});
 }
 function listen(v){
   if(v&&!state)return;
   clearTimeout(demoTimer);demoTimer=undefined;
   focus=v;
   if(!v)cancelDrag();
   ownership(v);
 }
 addEventListener('message',e=>{
  if(e.source!==parent)return;
  const m=e.data,first=!state;
  if('displayHz'in m){
    window.catDisplay?.set(m.displayHz);
    if(!m.state)return;
  }
  if(panel){
   if('blocked' in m)muciClassic.suspend(m.blocked);
   if(m.layout)muciClassic.layout(m.layout.showSide,300,m.layout.closeUp);
   if(m.animals)models=m.animals;
   if(m.actions)actions=m.actions;
   if(m.rewind)muciClassic.rewind();
   if(m.state&&models){
     muciClassic.configure({...m.state,actions},models,notify);
     if(first)post({mounted:true});
   }
  }
  const resizeStage=page==='play'&&'closeUp' in m&&m.closeUp!==closeUp;
  if(resizeStage)closeUp=m.closeUp;
  // A delayed hover must not reclaim focus while the host has the scene
  // hidden. The first real movement after restore will claim it again.
  const changed='blocked'in m&&blocked!==m.blocked;
  if(changed){
   if(sheet){elapsed=clock();origin=performance.now()}
   blocked=m.blocked;
   if(sheet){
     if(blocked)pauseSheet();
   }else{
     if(blocked)listen(false);
     muciPlay.visible(!blocked);
   }
  }
  if(!sheet&&m.cancel)listen(false);
  if(m.cancel&&!m.state)return;
  if((capture!=null||demoTimer!=null)&&(m.reset||m.state&&m.state.coat!==state.coat))listen(false);
  if(m.state)state=m.state;
  if(!state)return;
  if(m.deactivate){if(!sheet)listen(false);return}
  if(sheet){
   elapsed=clock();origin=performance.now();
   if('index'in m){index=m.index;elapsed=0}
   if('rate'in m)rate=m.rate;
   if('direction'in m)direction=m.direction;
   if('bone'in m)bone=m.bone;
   if('active'in m){
     // Keep a partially elapsed end hold so Resume does not replay it.
     if(active&&!m.active&&(!endHold()||position(elapsed)<duration()))elapsed=frameStep(0);
     active=m.active;
   }
   if('time'in m){
     const n=index<0?240:clips[index].frames;
     elapsed=sampleTime(sampleIndex(Math.max(0,m.time),n),n);
   }
   if(m.step)elapsed=frameStep(m.step);
   repaint();return;
  }
  if(page==='play'&&m.previewFrame){
    previewing=m.previewFrame.action>=0||m.previewFrame.playing;
    muciPlay.showPreview(m.previewFrame);
  }
  if('guides'in m)liveGuides=m.guides;
  if('hidePointer'in m)document.body.style.cursor=m.hidePointer?'none':'';
  if(m.state||resizeStage||'guides'in m){
    muciPlay.configure(state.coat,state.scale,page==='joints'?{joints:true,path:true,targets:true}:liveGuides,state,closeUp);
    if(first)reset();
    post({disabledDemos:CatClips.names.map(name=>!window.muciDemoEnabled(name))});
  }
  if(blocked)return;
  if(m.reset)reset();
  if(m.documentDemo){
    clearTimeout(loadingTimer);muciPlay.loading(true);
    loadingTimer=setTimeout(()=>muciPlay.loading(false),1100);
  }
  if(m.slowWalk)muciPlay.slowWalk();
  if(!state.test&&!foreground())return;
  if('voice'in m)muciPlay.meow(m.voice,m.preview===true);
  if(m.trigger!=null||'simulate'in m){
    const clip='simulate'in m?'meow':CatClips.names[m.trigger];
    if(!clip||!window.muciDemoEnabled(clip))return;
    if(capture!=null)cancelDrag();
    ownership(true);
    if('simulate'in m)muciPlay.meow(m.simulate);else muciPlay.trigger(CatClips.names[m.trigger]);
    clearTimeout(demoTimer);demoTimer=setTimeout(()=>{demoTimer=undefined;ownership(focus)},2500);
  }
 });
 if(sheet){
   addEventListener('resize',()=>{if(state&&!blocked){elapsed=clock();origin=performance.now();repaint()}});
   addEventListener('pagehide',pauseSheet);
   if(!panel)addEventListener('click',e=>{
     if(blocked||!state||index>=0)return;
     // Match the inset and gutters in Resources/sheet.js, not just quadrants.
     function cell(value,extent){
       const width=(extent-2-3*8)/4;
       if(width<=0||value<1||value>=extent-1)return -1;
       const local=value-1,i=Math.floor(local/(width+8));
       return local-i*(width+8)<width?i:-1;
     }
     const x=cell(e.clientX,innerWidth),y=cell(e.clientY,innerHeight);
     if(x>=0&&y>=0)post({select:y*4+x});
   });
 }else{
   document.body.style.cssText='margin:0;width:100vw;height:100vh;overflow:hidden';
   // Windows can send hover and wheel packets to an inactive window.
   // Do not immediately reclaim audio after the host's deactivation.
   // Only the pointer that started a grip may move or release it. A
   // missing pointerup can be detected on the next uncaptured hover.
   function manual(){
     if(!previewing)return;
     previewing=false;
     muciPlay.showPreview(null);
     post({manual:true});
   }
   const ours=e=>!blocked&&(capture==null?e.isPrimary!==false:e.pointerId===capture);
   const gripping=e=>capture!=null&&(e.buttons&buttonMask)!==0&&document.body.hasPointerCapture(capture);
   const outside=e=>e.clientX<0||e.clientX>=innerWidth||e.clientY<0||e.clientY>=innerHeight;
   document.body.addEventListener('pointerenter',e=>{if(foreground()&&ours(e))listen(true)});
   document.body.addEventListener('pointerleave',e=>{if(ours(e)&&!gripping(e))listen(false)});
   addEventListener('blur',()=>listen(false));
   addEventListener('pagehide',()=>listen(false));
   addEventListener('lostpointercapture',e=>{if(capture===e.pointerId&&!document.body.hasPointerCapture(capture))listen(false)});
   addEventListener('contextmenu',e=>e.preventDefault());
   addEventListener('pointerdown',e=>{
     if(!cat||!ours(e)||e.button<0||e.button>2)return;
     if(capture!=null)cancelDrag();
     try{document.body.setPointerCapture(e.pointerId)}
     catch{listen(false);return}
     if(!document.body.hasPointerCapture(e.pointerId)){listen(false);return}
     manual();
     capture=e.pointerId;buttonMask=[1,4,2][e.button];listen(true);
     const b=yarn?.center(),hit=b&&Math.hypot(b.x-e.clientX,b.y-e.clientY)<yarn.b.r+7;
     muciPlay.down(e.clientX,e.clientY,hit&&e.button===0?'yarn':['left','both','right'][e.button]);
   });
   addEventListener('pointerup',e=>{if(capture!==e.pointerId)return;
    // Pointer-up can describe a different button if the initial one was
    // released during a chord. Never throw a toy from that late packet.
    if(e.button!==-1&&e.button!==undefined&&[1,4,2][e.button]!==buttonMask){listen(false);return}
    capture=null;buttonMask=0;muciPlay.up(e.clientX,e.clientY);
    if(outside(e))listen(false)});
   addEventListener('pointercancel',e=>{if(ours(e))listen(false)});
   addEventListener('pointermove',e=>{
     if(!cat||!foreground()||!ours(e))return;
     if(capture!=null&&!gripping(e)){
       if(outside(e)){listen(false);return}
       cancelDrag();
     }
     if(!focus)listen(true);
     if(closeUp&&capture==null)return;
     manual();
     muciPlay.move(e.clientX,e.clientY,capture!=null);
   });
   addEventListener('wheel',e=>{
     if(blocked||!cat||!foreground())return;
     e.preventDefault();if(!focus)listen(true);
     manual();
     const unit=e.deltaMode===1?16:e.deltaMode===2?innerHeight:1;
     muciPlay.scroll(e.clientX,e.clientY,e.deltaX*unit,e.deltaY*unit);
   },{passive:false});
 }
 post({loaded:page});
})();
