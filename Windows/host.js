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
 let busy=false,textCursor=false,overControls=false;
 const avoid=()=>cfg.avoidText && textCursor && !toy && !motion.pressed();
 function syncCursor(){
   if(last){
     if(busy)receive({busy:busy&&cfg.busyCursor});
     if(textCursor)receive({textCursor:avoid()});
   }
 }
 const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
 reducedMotion.addEventListener?.('change',()=>{if(initialized)publish()});
 let saveIssue='',pendingUpdate,lastChecked=0,lastShown='',pendingNotice='',sentNotice='';
 const motion=tracker(({x,y},action,dx,dy)=>receive({input:[x,y,action,dx,dy]}),p=>window.muciToyHit?.(p.x,p.y),
   ()=>cfg.dragBall&&!toy&&!cfg.off.includes('drag'));
 // The two WebViews can sit on different displays. Render at the panel's
 // physical scale, never the overlay's. Only transmit a changed preview.
 let previewDpr=0,lastPreview='';
 function previewMark(){
   if(!previewDpr||cfg.mark==='system'||typeof window.muciMarkPreview!=='function'){
     lastPreview='';return;
   }
   const args=[cfg.coat,cfg.size/75,cfg.mark,cfg.ink[cfg.mark],previewDpr];
   const key=JSON.stringify(args);
   if(lastPreview===key)return;
   const png=window.muciMarkPreview(...args);
   if(!png)return;
   lastPreview=key;
   post('sync:'+JSON.stringify({markPreview:{key,png}}));
 }
 // After a studio handoff the desktop gets its cat and audio back on
 // the first pointer sample. Keep only the most recent sound until then.
 let waiting;
 function discardSound(){
   if(waiting)clearTimeout(waiting.timer);
   waiting=null;
 }
 function desktopSound(m){
   if(!active||((!cfg.audio||!cfg.volume)&&m.voice!==-1))return;
   if(last){
     if(overControls&&m.preview){sound.meow(m.voice);return}
     if(m.command==='purr')sound.preview();else receive(m);
     return;
   }
   discardSound();
   waiting={message:m,coat:cfg.coat,expires:Date.now()+500,timer:setTimeout(discardSound,500)};
 }
 window.addEventListener?.('pagehide',discardSound);
 window.document?.addEventListener?.('visibilitychange',()=>{if(document.hidden)discardSound()});
 function publish(requestPreviewDpr=false){
   if(cfg.volume>0)audibleVolume=cfg.volume;
   const pet=animals.find(a=>a.variants.some(p=>p.id===cfg.coat));
   const state={...cfg,scale:cfg.size/75*pet.scale,reduced:hardware.test?false:reducedMotion.matches,test:hardware.test};
   const was=active;
   active=!cfg.paused&&!locked&&!inside;
   if(waiting&&(!active||waiting.coat!==cfg.coat||
      ((!cfg.audio||!cfg.volume)&&waiting.message.voice!==-1)||
      ('voice'in waiting.message&&!waiting.message.preview&&cfg.off.includes('meow'))))discardSound();
   if(!active){
     clearTimeout(holdTimer);motion.clear();last=null;busy=false;textCursor=false;
     if(was)receive({stop:true});
   }else{
     receive({state:{...state,audio:!!last&&cfg.audio&&cfg.volume>0}});
     if(last){syncCursor();receive({input:[last.x,last.y,'',0,0]})}
   }
   post('flags:'+Number(active)+Number(cfg.audio&&cfg.volume>0)+Number(cfg.paused)+Number(toy)+':'+cfg.coat);
   const coat=typeof CatRig==='undefined'?null:CatRig.COATS[cfg.coat];
   post('sync:'+JSON.stringify({...hardware,locked,state,animals,saveIssue,requestPreviewDpr,tabby:coat?.tabby,fur:typeof PawPrints==='undefined'?coat?.swatch:PawPrints.match(cfg.coat)}));
   previewMark();
 }
 function warn(issue){
   if(!saveIssue)post('saveError');
   saveIssue=issue;
 }
 // Compare only supplied fields. New default keys must not make a valid
 // older profile look damaged. Keep a copy before a lossy normalization.
 function retained(value,cleaned){
   if(value===cleaned)return true;
   if(!value||!cleaned||typeof value!=='object'||typeof cleaned!=='object'||
      Array.isArray(value)!==Array.isArray(cleaned))return false;
   if(Array.isArray(value)&&value.length!==cleaned.length)return false;
   return Object.keys(value).every(k=>Object.hasOwn(cleaned,k)&&retained(value[k],cleaned[k]));
 }
 function wouldLose(old){
   try{
     const value=JSON.parse(old);
     if(!value||typeof value!=='object'||Array.isArray(value))return true;
     // Earlier profiles saved a separate replacement checkbox.
     if(typeof value.replaceArrow==='boolean')delete value.replaceArrow;
     return !retained(value,clean(value,animals));
   }catch{return true}
 }
 function restore(){
   try{
     const raw=localStorage.getItem('preferences');
     if(raw!==null){
       const item=JSON.parse(raw);
       if(!item||typeof item!=='object'||Array.isArray(item))throw Error();
       cfg=clean({...item,paused:false},animals);
       if(wouldLose(raw))warn('部分设置已恢复默认值。保存时将备份原记录。');
     }
   }catch{warn('无法读取原设置，暂用默认值。')}
   try{
     const meta=JSON.parse(localStorage.getItem('updateCheck'));
     if(Number.isFinite(meta?.checked))lastChecked=meta.checked;
     if(version(meta?.shown))lastShown=meta.shown;
     if(version(meta?.pending)&&unseen(meta.pending))pendingNotice=meta.pending;
   }catch{} // An invalid scheduler cache must not discard valid preferences.
 }
 function cancelPress(){
   clearTimeout(holdTimer);
   motion.cancel(last);
   if(last&&textCursor)receive({textCursor:avoid()});
 }
 function save(v){
   // Merge small edits here, against the latest state. Rapid toggles and colour
   // changes must not overwrite another row from an older studio snapshot.
   const edit={...cfg,...v};
   if(v.last)edit.last={...cfg.last,...v.last};
   if(v.ink)edit.ink={...cfg.ink,...v.ink};
   if(v.stripes){
     edit.stripes={...cfg.stripes};
     for(const {id} of animals.flatMap(a=>a.variants)){
       if(v.stripes[id])edit.stripes[id]={...cfg.stripes[id],...v.stripes[id]};
     }
   }
   const action=v.action??(typeof v.petting==='boolean'&&!v.off?{id:'purr',on:v.petting}:null);
   if(action&&typeof action.on==='boolean'){
     edit.off=action.on?cfg.off.filter(id=>id!==action.id):[...cfg.off,action.id];
   }
   const next=clean(edit,animals);
   // A drag enabled midway through a press must wait for a fresh down.
   // Gripping the pinned toy is a separate interaction.
   const dragChanged=next.off.includes('drag')!==cfg.off.includes('drag');
   if(next.coat!==cfg.coat||(dragChanged&&!motion.onToy()))cancelPress();
   cfg=next;
   if(!cfg.updates&&pendingNotice){
     pendingNotice=sentNotice='';
     persistUpdates();
   }
   if(!cfg.updates&&pendingUpdate&&!pendingUpdate.manual){
     const previous=pendingUpdate;
     pendingUpdate=null;
     previous.cancelled=true;
     previous.controller?.abort();
   }
   if(!hardware.test)try{
     const old=localStorage.getItem('preferences');
     if(old!==null&&wouldLose(old)){
       // One recovery slot. A failed primary write must not consume
       // more space on each retry, including after an app restart.
       const key='preferences.backup.recovery';
       if(localStorage.getItem(key)!==old)localStorage.setItem(key,old);
     }
     localStorage.setItem('preferences',JSON.stringify({...cfg,paused:false}));
     saveIssue='';
   }catch{warn('设置未保存，仅本次运行生效。')}
   publish();
 }
 function version(tag){
   if(typeof tag!=='string'||!/^v?\d+\.\d+\.\d+$/.test(tag))return null;
   const parts=tag.replace(/^v/,'').split('.').map(Number);
   return parts.every(Number.isSafeInteger)?parts:null;
 }
 function compare(a,b){return a[0]-b[0]||a[1]-b[1]||a[2]-b[2]}
 function unseen(key){
   const candidate=version(key),current=version(window.CatVersion),shown=version(lastShown);
   return candidate&&current&&compare(candidate,current)>0&&(!shown||compare(candidate,shown)>0);
 }
 function persistUpdates(){
   try{localStorage.setItem('updateCheck',JSON.stringify({
     checked:lastChecked,shown:lastShown,pending:pendingNotice
   }))}catch{}
 }
 function deliverNotice(){
   if(locked||!cfg.updates||!pendingNotice||sentNotice||!unseen(pendingNotice))return;
   sentNotice=pendingNotice;
   post('available');
 }
 async function latest(job){
   let best=null;
   const timeout=AbortSignal.timeout(10000);
   const signal=job.controller?AbortSignal.any([timeout,job.controller.signal]):timeout;
   // Fetch only this repository. Never mistake a truncated history for "current".
   for(let page=1;page<=4;page++){
     if(job.cancelled)return null;
     const r=await fetch('https://api.github.com/repos/mucijinchen/Cat/releases?per_page=100&page='+page,{
       credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal
     });
     if(job.cancelled)return null;
     if(!r.ok)throw Error();
     const rows=await r.json();
     if(!Array.isArray(rows))throw Error();
     for(const row of rows){
       if(row?.draft!==false||row.prerelease!==false||!Array.isArray(row.assets)||
          !row.assets.some(a=>a?.name==='Cat-Windows-x64.zip'))continue;
       const v=version(row.tag_name);
       if(v&&(!best||compare(v,best)>0))best=v;
     }
     const link=r.headers?.get?.('Link');
     if(link?/\brel="next"/.test(link):rows.length===100)continue;
     if(best)return best;
     break;
   }
   throw Error('No confirmed Windows release');
 }
 async function update(manual){
   if(hardware.test||locked)return;
   const elapsed=Date.now()-lastChecked;
   if(!manual&&(!cfg.updates||(lastChecked>0&&elapsed>=0&&elapsed<86400000))){
     deliverNotice();
     return;
   }
   if(pendingUpdate){if(manual)pendingUpdate.manual=true;return}
   const controller=typeof AbortController==='function'&&typeof AbortSignal?.any==='function'?new AbortController():null;
   const job=pendingUpdate={manual,cancelled:false,controller};
   try{
     const current=version(window.CatVersion);
     if(!current)throw Error();
     const best=await latest(job);
     if(!job.manual&&(job.cancelled||!cfg.updates))return;
     const key=best.join('.'),newer=compare(best,current)>0;
     lastChecked=Date.now();
     pendingNotice=unseen(key)?key:'';
     if(job.manual&&newer&&!locked){
       // The manual dialog also acknowledges after native presentation.
       sentNotice=pendingNotice;
       post('newer');
     }else if(job.manual&&!locked)post('current');
     else deliverNotice();
     persistUpdates();
   }catch{if(job.manual&&!locked)post('offline')}
   finally{if(pendingUpdate===job)pendingUpdate=null}
 }
 port.addEventListener('message',({data:m})=>{
   if(m.ping){post('pong');return}
   if('displayHz' in m){receive(m);return}
   if(typeof m.updatePresented==='boolean'){
     if(m.updatePresented&&sentNotice&&unseen(sentNotice)){
       lastShown=sentNotice;
       if(pendingNotice===sentNotice)pendingNotice='';
     }
     sentNotice='';
     persistUpdates();
     return;
   }
   if(m.trayReady){deliverNotice();return}
   if(typeof m.cursorHidden==='boolean'){
     window.muciCursorHidden?.(active && m.cursorHidden);
     return;
   }
   if(m.hardware){
     const first=!initialized;
     hardware=m.hardware;
     if(window.catDisplay)window.catDisplay.pollCursor=!hardware.mouse&&!hardware.test?
       ()=>{if(active)post('sampleCursor')}:null;
     if('locked' in hardware)locked=hardware.locked;
     if(!initialized){
       if(hardware.test)cfg=clean({...cfg,coat:'black',fullRoll:true},animals);
       initialized=true;
       if(!hardware.test){
         restore();
         setTimeout(()=>{if(cfg.updates)update(false)},30000);
         setInterval(()=>{if(cfg.updates)update(false)},3600000);
       }
       if(hardware.resume){
         cfg.paused=!!hardware.resume.paused;
         toy=!!hardware.resume.toy;
         if(!('locked' in hardware))locked=!!hardware.resume.locked;
         inside=!!hardware.resume.inside;
       }
     }
     if(locked)inside=false;
     // The settings panel may survive a desktop renderer restart.
     // Keep the first sync complete: native may open a tab on receipt.
     publish(first);
   }
   if(Number.isFinite(m.markPreview)){
     previewDpr=m.markPreview>=.5&&m.markPreview<=8?m.markPreview:0;
     lastPreview='';previewMark();
   }
   if(typeof m.controls==='boolean'&&m.controls!==overControls){
     if(m.controls)cancelPress();
     overControls=m.controls;
     receive({controls:overControls});
   }
   if(m.settings)save(m.settings);
   if(m.command==='defaults'){
     const {size,chase,sensitivity,speed,rest,distance,fullRoll,petting,dragBall,debug}=window.CatConfig.defaults;
     save({size,chase,sensitivity,speed,rest,distance,fullRoll,petting,dragBall,debug,off:[]});
   }
   if(m.command==='purr')desktopSound(m);
   if(m.command==='pause')save({paused:!cfg.paused});
   if(m.command==='retrySave')save({});
   if(m.command==='sound')save({audio:!(cfg.audio&&cfg.volume>0),volume:audibleVolume});
   if(m.cancel)cancelPress();
   if(m.command==='toy'){cancelPress();toy=!toy;receive({toy});publish()}
   if(m.command==='updates')update(true);
   if('inside'in m){inside=!locked&&m.inside;publish()}
   if('locked'in m){
     const unlocking=locked&&!m.locked;
     locked=m.locked;if(locked)inside=false;
     publish();
     if(unlocking&&!hardware.test&&cfg.updates)update(false);
   }
   if('voice'in m&&!locked&&!cfg.paused){
     const audible=cfg.audio&&cfg.volume>0,preview=m.preview===true;
     if(preview?audible:!cfg.off.includes('meow')){
       const event={voice:audible?m.voice:-1,...(preview?{preview:true}:{})};
       if(inside)post('sync:'+JSON.stringify(event));else desktopSound(event);
     }
   }
   if(typeof m.busy==='boolean'&&active&&busy!==m.busy){
     busy=m.busy;
     if(last)receive({busy:busy&&cfg.busyCursor});
   }
   if(typeof m.textCursor==='boolean'&&active&&textCursor!==m.textCursor){
     textCursor=m.textCursor;
     if(last)receive({textCursor:avoid()});
   }
   if(m.point&&active){
     const [x,y,a,dx,dy]=m.point;
     if(m.screen){motion.clear();clearTimeout(holdTimer);if(last)receive({stop:true});last=null}
     const fresh=!last||m.screen;
     last={x,y};
     if(fresh&&m.viewport)receive({viewport:m.viewport});
     if(fresh)publish();
     if(waiting){
       const {message,expires}=waiting;
       discardSound();
       if(Date.now()<expires)desktopSound(message);
     }

     if(overControls){if(fresh&&toy)receive({toy});return}
     motion.step(last,avoid()?'':a,dx,dy);
     if(a==='left'){
       clearTimeout(holdTimer);
       if(!motion.onToy()&&cfg.off.includes('drag'))motion.clear();
       else holdTimer=setTimeout(()=>{if(last&&motion.pressed())motion.step(last)},230);
     }
     if(a==='up'){clearTimeout(holdTimer);if(textCursor)receive({textCursor:avoid()})}
     if(fresh&&toy)receive({toy});
   }
 });
})();
