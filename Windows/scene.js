(()=>{
 const page=location.hash.slice(1),sheet=page==='sheet',post=data=>parent.postMessage(data,'*');
 const clips=CatClips.names.map(n=>CatClips.clips[n]);
 let state,index=-1,active=true,direction=5,rate=1,bone=false,elapsed=0,origin=performance.now(),focus=false,capture=null;
 let blocked=false,demoTimer=null;
 const foreground=()=>parent.document?.hasFocus?.()!==false;
 const duration=()=>index<0?4:clips[index].duration;
 const clock=()=>elapsed+(active?(performance.now()-origin)*rate/1000:0);
 function repaint(){
  muciSheet({width:innerWidth,height:innerHeight,elapsed,playing:active,rate,action:index,direction,black:state.coat,joints:bone});
 }
 function reset(){muciPlay.place(innerWidth*.43,innerHeight*.5,true)}
 function cancelDrag(){
   const id=capture;
   capture=null;
   if(id!=null&&document.body.hasPointerCapture(id))document.body.releasePointerCapture(id);
   muciPlay.cancel();
 }
 // Claim the native route before starting samples, release it after stopping.
 function routeSound(v){
   if(v)post({inside:true});
   muciPlay.audioFocus(v);
   if(!v)post({inside:false});
 }
 function listen(v){
   clearTimeout(demoTimer);demoTimer=null;
   focus=v;routeSound(v);
   if(!v)cancelDrag();
 }
 addEventListener('message',e=>{
  if(e.source!==parent)return;
  const m=e.data,first=!state;
  // A delayed hover must not reclaim focus while the host has the scene
  // hidden. The first real movement after restore will claim it again.
  if(!sheet){
   const changed='blocked'in m&&blocked!==m.blocked;
   if(changed)blocked=m.blocked;
   if((changed&&blocked)||m.cancel)listen(false);
  }
  if(m.cancel&&!m.state)return;
  if((capture!=null||demoTimer!=null)&&(m.reset||m.state&&m.state.coat!==state.coat))listen(false);
  if(m.state)state=m.state;
  if(!state)return;
  if(sheet){
   elapsed=clock();origin=performance.now();
   if('index'in m){index=m.index;elapsed=0}
   if('rate'in m)rate=m.rate;
   if('direction'in m)direction=m.direction;
   if('bone'in m)bone=m.bone;
   if('active'in m)active=m.active;
   if('time'in m)elapsed=Math.min(.999999,m.time)*duration();
   if(m.step){
     const n=index<0?240:clips[index].frames;
     elapsed=((Math.floor((elapsed%duration())/duration()*n+.00001)+m.step+n)%n)*duration()/n;
   }
   if(m.export){
     const zh=['站立','走路','奔跑','坐下','加载','趴下','睡觉','醒来','左爪','右爪','双爪','转晕摔倒','呼噜转身','拉伸','喵叫','翻滚'];
     post({png:muciOverview(CatClips.names.map((n,i)=>[zh[i],n]))});
   }
   repaint();return;
  }
  if(m.state){
    muciPlay.configure(state.coat,state.scale,page==='joints'?{joints:true,path:true,targets:true}:null,state);
    if(first)reset();
  }
  if(blocked)return;
  if(m.reset)reset();
  // A queued demo may arrive after WM_ACTIVATE cancelled the scene.
  // The isolated, muted self-check can run without keyboard focus.
  if(!state.test&&!foreground())return;
  if('voice'in m)muciPlay.meow(m.voice);
  if(m.trigger!=null||'simulate'in m){
    clearTimeout(demoTimer);routeSound(true);
    if('simulate'in m)muciPlay.meow(m.simulate);else muciPlay.trigger(CatClips.names[m.trigger]);
    demoTimer=setTimeout(()=>{demoTimer=null;if(!focus)routeSound(false)},2500);
  }
 });
 if(sheet){
   addEventListener('resize',()=>{if(state){elapsed=clock();origin=performance.now();repaint()}});
   addEventListener('click',e=>{if(index<0)post({select:Math.floor(e.clientY/innerHeight*4)*4+Math.floor(e.clientX/innerWidth*4)})});
   setInterval(()=>post({progress:(clock()%duration())/duration()}),60);
 }else{
   document.body.style.cssText='margin:0;width:100vw;height:100vh;overflow:hidden';
   // Only the pointer that started a grip may move or release it. A
   // missing pointerup can be detected on the next uncaptured hover.
   // A click can activate the window before the document receives focus.
   // Guard only passive input so the first click and releases still work.
   const ours=e=>!blocked&&(capture==null?e.isPrimary!==false:e.pointerId===capture);
   let button;
   const gripping=e=>capture!=null&&(e.buttons&[1,4,2][button])&&document.body.hasPointerCapture(capture);
   const outside=e=>e.clientX<0||e.clientX>=innerWidth||e.clientY<0||e.clientY>=innerHeight;
   document.body.addEventListener('pointerenter',e=>{if(ours(e)&&foreground())listen(true)});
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
     capture=e.pointerId;button=e.button;listen(true);
     const b=yarn?.center(),hit=b&&Math.hypot(b.x-e.clientX,b.y-e.clientY)<yarn.b.r+7;
     muciPlay.down(e.clientX,e.clientY,hit&&e.button===0?'yarn':['left','both','right'][e.button]);
   });
   addEventListener('pointerup',e=>{
     if(capture!==e.pointerId)return;
     if(e.button!==button)cancelDrag();
     else{capture=null;muciPlay.up(e.clientX,e.clientY)}
     if(outside(e))listen(false);
   });
   addEventListener('pointercancel',e=>{if(ours(e))listen(false)});
   addEventListener('pointermove',e=>{
     if(!cat||!ours(e)||!foreground())return;
     if(capture!=null&&!gripping(e)){
       if(outside(e)){listen(false);return}
       cancelDrag();
     }
     if(!focus)listen(true);
     muciPlay.move(e.clientX,e.clientY,capture!=null);
   });
   addEventListener('wheel',e=>{
     if(blocked||!cat||!foreground())return;
     e.preventDefault();if(!focus)listen(true);
     const unit=e.deltaMode===1?16:e.deltaMode===2?innerHeight:1;
     muciPlay.scroll(e.clientX,e.clientY,e.deltaX*unit,e.deltaY*unit);
   },{passive:false});
 }
 post({loaded:page});
})();
