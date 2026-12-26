(()=>{
 const page=location.hash.slice(1),sheet=page==='sheet',post=data=>parent.postMessage(data,'*');
 const clips=CatClips.names.map(n=>CatClips.clips[n]);
 let state,index=-1,active=true,direction=5,rate=1,bone=false,elapsed=0,origin=performance.now(),focus=false,down=false,capture=null;
 const duration=()=>index<0?4:clips[index].duration;
 const clock=()=>elapsed+(active?(performance.now()-origin)*rate/1000:0);
 function repaint(){
  muciSheet({width:innerWidth,height:innerHeight,elapsed,playing:active,rate,action:index,direction,black:state.coat,joints:bone});
 }
 function reset(){muciPlay.place(innerWidth*.43,innerHeight*.5,true)}
 function listen(v){
   focus=v;post({inside:v});muciPlay.audioFocus(v);
   if(!v){
     down=false;
     if(capture!=null&&document.body.hasPointerCapture(capture))document.body.releasePointerCapture(capture);
     capture=null;muciPlay.cancel();
   }
 }
 addEventListener('message',e=>{
  if(e.source!==parent)return;
  const m=e.data,first=!state;
  if(m.cancel){if(!sheet&&state)listen(false);return}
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
  if(m.reset)reset();
  if('voice'in m)muciPlay.meow(m.voice);
  if(m.trigger!=null||'simulate'in m){
    muciPlay.audioFocus(true);
    if('simulate'in m)muciPlay.meow(m.simulate);else muciPlay.trigger(CatClips.names[m.trigger]);
    clearTimeout(window.demoTimer);window.demoTimer=setTimeout(()=>muciPlay.audioFocus(focus),2500);
  }
 });
 if(sheet){
   addEventListener('resize',()=>{if(state){elapsed=clock();origin=performance.now();repaint()}});
   addEventListener('click',e=>{if(index<0)post({select:Math.floor(e.clientY/innerHeight*4)*4+Math.floor(e.clientX/innerWidth*4)})});
   setInterval(()=>post({progress:(clock()%duration())/duration()}),60);
 }else{
   document.body.style.cssText='margin:0;width:100vw;height:100vh;overflow:hidden';
   document.body.addEventListener('pointerenter',()=>listen(true));
   document.body.addEventListener('pointerleave',()=>{if(!down)listen(false)});
   addEventListener('blur',()=>listen(false));
   addEventListener('pagehide',()=>listen(false));
   addEventListener('lostpointercapture',e=>{if(down&&capture===e.pointerId)listen(false)});
   addEventListener('contextmenu',e=>e.preventDefault());
   addEventListener('pointerdown',e=>{
     if(!cat)return;
     listen(true);down=true;capture=e.pointerId;document.body.setPointerCapture(capture);
     const b=yarn?.center(),hit=b&&Math.hypot(b.x-e.clientX,b.y-e.clientY)<yarn.b.r+7;
     muciPlay.down(e.clientX,e.clientY,hit&&e.button===0?'yarn':['left','both','right'][e.button]||'both');
   });
   addEventListener('pointerup',e=>{if(!down)return;down=false;capture=null;muciPlay.up(e.clientX,e.clientY);
    if(e.clientX<0||e.clientX>innerWidth||e.clientY<0||e.clientY>innerHeight)listen(false)});
   addEventListener('pointercancel',()=>listen(false));
   addEventListener('pointermove',e=>{if(cat){if(!focus)listen(true);muciPlay.move(e.clientX,e.clientY,down)}});
   addEventListener('wheel',e=>{if(!cat)return;e.preventDefault();const unit=e.deltaMode===1?16:e.deltaMode===2?innerHeight:1;muciPlay.scroll(e.clientX,e.clientY,e.deltaX*unit,e.deltaY*unit)},{passive:false});
 }
 post({loaded:page});
})();
