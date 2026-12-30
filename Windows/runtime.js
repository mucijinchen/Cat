// Install before loading scripts in either top-level page and each scene.
// Resource errors do not reach window.onerror. Script exceptions may reach
// both listeners. Report each failed document only once.
(()=>{
 // One pending request per visible surface. The compositor supplies the
 // actual cadence, including fractional and variable refresh. Never gate
 // faster callbacks on rounded Windows mode metadata or a 60 Hz timer.
 window.catDisplay={
   hz:null,
   set(hz){
     if(!Number.isFinite(hz)||hz<0||hz===this.hz)return;
     this.hz=hz;
     // A pending idle timer belongs to the previous display.
     if(typeof wakeFrame==='function')wakeFrame();
   },
   // Once still, coalesce idle frames. During any visible transition,
   // gesture or playback, consume every available compositor callback.
   idleDelay(state,still){
     const sleeping=state==='sleep'&&still>1000;
     if(!sleeping&&!(state==='idle'&&still>400)&&!(state==='sit'&&still>1000))return 0;
     // A single requestAnimationFrame follows the timeout. Leave room
     // for it based on this monitor, without gating any interactive frame.
     const interval=this.hz>1?1000/this.hz:0;
     if(!interval)return sleeping?50:25;
     return Math.max(0,1000/(sleeping?15:30)-interval);
   }
 };
 let failed=false;
 function fail(){
  if(failed)return;
  failed=true;
  if(window===window.top)window.chrome?.webview?.postMessage('rendererFailed');
  else parent.postMessage({route:location.search,sceneFailed:true},'*');
 }
 addEventListener('error',event=>{
  if(event.target?.tagName==='SCRIPT'||event.error)fail();
 },true);
 window.webkit={messageHandlers:{status:{postMessage(msg){
   if(msg.startsWith('error:')){console.error(msg);fail()}
   if(msg==='drawn'&&window.CatModels)window.catHost?.send('desktopPaint');
   if(msg.startsWith('fps '))window.catHost?.send('fps',msg);
   if(msg.startsWith('play ')){
     const data=JSON.parse(msg.slice(5));
     parent.postMessage({route:location.search,status:{...data,id:CatClips.names.indexOf(data.action)}},'*');
   }
 }}}};
})();
