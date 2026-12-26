// Only the trusted top-level documents receive the native message channel.
(()=>{
 const port=window.chrome?.webview;
 if(!port||window!==window.top)return;
 const post=s=>port.postMessage(s);
 let receive;
 window.catHost={receive:f=>{receive=f},send:(type,v)=>post(type+(v===undefined?'':':'+JSON.stringify(v)))};
 if(!window.CatModels){
   port.addEventListener('message',e=>e.data.ping?post('pong'):receive(e.data));
   return;
 }
 const animals=window.CatModels,{clean,tracker}=window.CatConfig;
 let cfg=clean({},animals),initialized=false,active=false,inside=false,locked=false,toy=false,hardware={},last,holdTimer;
 let audibleVolume=cfg.volume;
 const motion=tracker(({x,y},action,dx,dy)=>receive({input:[x,y,action,dx,dy]}));
 // After a studio handoff the desktop gets its cat and audio back on
 // the first pointer sample. Keep only the most recent sound until then.
 let waiting;
 function discardSound(){
   if(waiting)clearTimeout(waiting.timer);
   waiting=null;
 }
 function desktopSound(m){
   if(!active||!cfg.audio||!cfg.volume)return;
   if(last){
     if(m.command==='purr')sound.preview();else receive(m);
     return;
   }
   discardSound();
   waiting={message:m,coat:cfg.coat,expires:Date.now()+500,timer:setTimeout(discardSound,500)};
 }
 window.addEventListener?.('pagehide',discardSound);
 window.document?.addEventListener?.('visibilitychange',()=>{if(document.hidden)discardSound()});
 function publish(){
   if(cfg.volume>0)audibleVolume=cfg.volume;
   const pet=animals.find(a=>a.variants.some(p=>p.id===cfg.coat));
   const state={...cfg,scale:cfg.size*.64/48*pet.scale,reduced:!cfg.fullRoll&&matchMedia('(prefers-reduced-motion: reduce)').matches,test:hardware.test};
   const was=active;
   active=!cfg.paused&&!locked&&!inside;
   if(waiting&&(!active||!cfg.audio||!cfg.volume||waiting.coat!==cfg.coat))discardSound();
   if(!active){
     clearTimeout(holdTimer);motion.clear();last=null;
     if(was)receive({stop:true});
   }else{
     receive({state:{...state,audio:!!last&&cfg.audio&&cfg.volume>0}});
     if(last)receive({input:[last.x,last.y,'',0,0]});
   }
   post('flags:'+Number(active)+Number(cfg.audio&&cfg.volume>0)+Number(cfg.paused)+Number(toy)+':'+cfg.coat);
   post('sync:'+JSON.stringify({...hardware,locked,state,animals}));
 }
 function save(v){
   cfg=clean({...cfg,...v},animals);
   if(!hardware.test)try{localStorage.setItem('preferences',JSON.stringify({...cfg,paused:false}))}catch{}
   publish();
 }
 async function update(manual){
   try{
     const r=await fetch('https://api.github.com/repos/mucijinchen/Cat/releases?per_page=20',{credentials:'omit',signal:AbortSignal.timeout(9000)});
     if(!r.ok)throw Error();
     const newer=(await r.json()).some(v=>!v.draft&&!v.prerelease&&v.tag_name.replace(/^v/,'').localeCompare('1.9.6','en',{numeric:true})>0&&v.assets.some(a=>/^Cat.*win.*x64.*zip$/i.test(a.name)));
     if(manual)post(newer?'newer':'current');
     else if(newer&&cfg.updates)post('available');
   }catch{if(manual)post('offline')}
 }
 port.addEventListener('message',({data:m})=>{
   if(m.ping){post('pong');return}
   if(m.hardware){
     hardware=m.hardware;
     if('locked' in hardware)locked=hardware.locked;
     if(!initialized){
       if(hardware.test)cfg=clean({...cfg,coat:'black',fullRoll:true},animals);
       initialized=true;
       if(!hardware.test){
         try{cfg=clean(JSON.parse(localStorage.getItem('preferences'))||{},animals)}catch{}
         setTimeout(()=>{if(cfg.updates)update(false)},30000);
         setInterval(()=>{if(cfg.updates)update(false)},86400000);
       }
     }
     publish();
   }
   if(m.settings)save(m.settings);
   if(m.command==='defaults')save({...window.CatConfig.defaults,coat:cfg.coat,audio:cfg.audio,volume:cfg.volume,updates:cfg.updates,paused:cfg.paused});
   if(m.command==='purr')desktopSound(m);
   if(m.command==='pause')save({paused:!cfg.paused});
   if(m.command==='sound')save({audio:!(cfg.audio&&cfg.volume>0),volume:audibleVolume});
   if(m.command==='toy'){toy=!toy;receive({toy});publish()}
   if(m.command==='updates')update(true);
   if('inside'in m){inside=!locked&&m.inside;publish()}
   if('locked'in m){locked=m.locked;if(locked)inside=false;publish()}
   if('voice'in m&&cfg.audio&&cfg.volume>0&&!locked&&!cfg.paused){
     if(inside)post('sync:'+JSON.stringify({voice:m.voice}));else desktopSound(m);
   }
   if(m.point&&active){
     const [x,y,a,dx,dy]=m.point;
     if(m.screen){motion.clear();clearTimeout(holdTimer);if(last)receive({stop:true});last=null}
     const fresh=!last||m.screen;
     last={x,y};
     if(fresh)publish();
     if(waiting){
       const {message,expires}=waiting;
       discardSound();
       if(Date.now()<expires)desktopSound(message);
     }
     motion.step(last,a,dx,dy);
     if(a==='left'){
       clearTimeout(holdTimer);
       holdTimer=setTimeout(()=>{if(last&&motion.pressed())motion.step(last)},230);
     }
     if(a==='up')clearTimeout(holdTimer);
     if(fresh&&toy)receive({toy});
   }
 });
})();
