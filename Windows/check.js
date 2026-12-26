// Enabled by the isolated --self-check profile only.
(()=>{
 if(!window.chrome?.webview)return;
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 async function until(f){
  for(let n=0;n<140;n++){if(f())return;await wait(65)}
  throw Error(String(f));
 }
 const log=s=>chrome.webview.postMessage('diagnostic:'+String(s).slice(0,180));
 addEventListener('error',e=>log(e.message+' at line '+e.lineno));
 let started=false;
 chrome.webview.addEventListener('message',async({data:m})=>{
  if(started||!(m.hardware?.test||m.state?.test))return;
  started=true;log(window.CatModels?"Desktop state received":"Studio state received");
  try{
   if(window.CatModels){
    await until(()=>!!cat);
    await until(()=>ctx.getImageData(0,0,canvas.width,canvas.height).data.some(x=>x));
    for(let i=0;i<12;i++){
     cat.scroll(0,i%2?32:-32,performance.now());
     await wait(45);
     if(cat.state!=='roll')throw Error('roll');
    }
    await until(()=>sound.diagnostics().decoded===43);
   }else{
    await wait(2000);
    const pixels=()=>{
     const c=scene.contentDocument?.querySelector('canvas');
     return c&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x);
    };
    await until(()=>ready&&page==='play'&&pixels());
    log('Play ready');
    for(const a of animals){
     const id=a.variants[0].id;save({coat:id});
     await until(()=>state.coat===id&&scene.contentWindow.CatRig.coat===id&&pixels());
    }
    save({coat:'black'});
    for(const name of ['sheet','joints','play']){
     log(name);changePage(name);await until(()=>ready&&pixels());
     if(name==='sheet'){
      message({index:15,bone:true,rate:.25,step:1});await wait(200);await until(pixels);
     }
    }
    changePage('settings');await until(()=>$('settings').offsetWidth>0);
   }
   chrome.webview.postMessage('passed');
  }catch(e){chrome.webview.postMessage("diagnostic:"+String(e).slice(0,180));chrome.webview.postMessage('failed')}
 });
})();
