// Install before loading scripts in either top-level page and each scene.
// Resource errors do not reach window.onerror. Script exceptions may reach
// both listeners. Report each failed document only once.
(()=>{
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
   if(msg.startsWith('fps '))window.catHost?.send('fps',msg);
   if(msg.startsWith('play ')){
     const data=JSON.parse(msg.slice(5));
     parent.postMessage({route:location.search,status:{...data,id:CatClips.names.indexOf(data.action)}},'*');
   }
 }}}};
})();
