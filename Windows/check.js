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
    // Installed synchronously on test-profile startup, before the native
    // point packet. Capture the first real paint, not a later settled size.
    const afterPaint=drawYarn;
    let startup,target;
    const remember=({data})=>{if(data.viewport)target=data.viewport};
    chrome.webview.addEventListener('message',remember);
    drawYarn=function(p,dt,t){
     drawYarn=afterPaint;
     chrome.webview.removeEventListener('message',remember);
     afterPaint(p,dt,t);
     const d=devicePixelRatio,k=.64*d; // test profile: short haired black cat, size 48
     const expected=Math.ceil(250*k)+'x'+Math.ceil(235*k),bitmap=canvas.width+'x'+canvas.height;
     const r=canvas.getBoundingClientRect(),m=ctx.getTransform();
     const whole=v=>Math.abs(v-Math.round(v))<.1;
     const aligned=target&&Math.abs(target.dpr-d)<.001&&
       Math.abs(target.width-innerWidth)<=.51&&Math.abs(target.height-innerHeight)<=.51&&
       bitmap===expected&&Math.abs(m.a-d)<.001&&Math.abs(m.d-d)<.001&&
       whole(r.left*d)&&whole(r.top*d)&&Math.abs(r.width*d-canvas.width)<.1&&Math.abs(r.height*d-canvas.height)<.1;
     log('Painted '+bitmap+' DPR='+d+' layout='+r.width+'x'+r.height);
     log('startup bitmap='+bitmap+' dpr='+d.toFixed(3)+' expected='+expected+' aligned='+Number(!!aligned));
     startup=!!aligned;
    };
    await until(()=>startup!==undefined);
    if(!startup)throw Error('startup bitmap or scale mismatch');
    await until(()=>ctx.getImageData(0,0,canvas.width,canvas.height).data.some(x=>x));
    await until(()=>sound.diagnostics().decoded===43);
    log('Audio '+JSON.stringify(sound.diagnostics()));
    // Suspend only Cat's desktop draws, leaving the muted audio clock
    // running. Time the first resumed black-cat pose by its eye phase,
    // independently of the controller's time bookkeeping.
    const playState=sound.change;
    let onset,starts=0,interrupted=false,drift,elapsed;
    sound.change=(name,prev)=>{
     if(name==='spinFall'){onset=performance.now();starts++}
     playState(name,prev);
    };
    drawYarn=(p,dt,t)=>{
     if(interrupted&&drift===undefined&&p.state==='spinFall'){
      elapsed=performance.now()-onset;
      drift=p.pose.eyes.phase*3600/(6*Math.PI)-elapsed;
     }
     afterPaint(p,dt,t);
    };
    try{
     cat.trigger('spinFall');
     await until(()=>starts>0);
     setSceneVisible(false);
     await wait(180);
     interrupted=true;
     setSceneVisible(true);
     await until(()=>drift!==undefined);
     log('spin resume elapsedMs='+elapsed.toFixed(1)+' poseDriftMs='+drift.toFixed(1)+' starts='+starts);
     if(starts!==1||elapsed<165||!Number.isFinite(drift)||Math.abs(drift)>40)throw Error('spin clock drift');
    }finally{
     setSceneVisible(true);
     sound.change=playState;
     drawYarn=afterPaint;
     cat.trigger('idle');sound.frame('');
    }
    let loops=0,hits=0;
    chrome.webview.addEventListener('message',({data})=>{if(data.pcmVoice)hits++;if(data.pcmLoop)loops++});
    const probe=s=>chrome.webview.postMessage('probe:'+s);
    const render=CatRig.draw,rows=[];
    CatRig.draw=(c,p,o)=>{
     const result=render(c,p,o);
     rows.push([performance.now(),p.root.pitch,cat.state]);return result;
    };
    function stats(label){
     let worst=0,long=0,flips=0,sign=0,roll=0;
     for(let i=1;i<rows.length;i++){
      const gap=rows[i][0]-rows[i-1][0];
      worst=Math.max(worst,gap);if(gap>25)long++;
      if(rows[i][2]!=='roll')continue;
      roll++;
      const delta=rows[i][1]-rows[i-1][1],angle=Math.atan2(Math.sin(delta),Math.cos(delta));
      if(Math.abs(angle)>.0001){if(sign*angle<0)flips++;sign=Math.sign(angle)}
     }
     const span=rows.length>1?rows.at(-1)[0]-rows[0][0]:0;
     if(!(span>0))throw Error(label+' insufficient draw timestamps');
     const hz=1000*(rows.length-1)/span;
     log(label+' frames='+rows.length+' maxMs='+worst.toFixed(1)+' over25='+long+' flips='+flips+' roll='+roll+' hz='+hz.toFixed(1));
     if(rows.length<10||label==='roll'&&(flips!==7||roll<rows.length-5))throw Error(label+' discontinuity');
     rows.length=0;
    }
    probe('micro');await wait(700);rows.length=0;
    for(let i=0;i<48;i++){probe('micro');await wait(75)}
    stats('micro');
    for(let i=0;i<144;i++){probe(Math.floor(i/18)%2?'up':'down');await wait(27)}
    stats('roll');CatRig.draw=render;
    if(!sound.diagnostics().loops.includes('roll'))throw Error('missing roll loop');
    if(!sound.diagnostics().running&&!loops)throw Error('missing native roll samples');
    await wait(1400);
    hits=0;
    const voices=[];cat.on('meow',m=>voices.push(m.loud));
    probe('louder');await until(()=>cat.state==='meow'&&voices.length===1);
    await until(()=>sound.diagnostics().peak>0||hits>=1);
    await wait(850);probe('softer');await until(()=>voices.length===2);
    await until(()=>sound.diagnostics().peak>0||hits>=2);
    if(voices.join(',')!=='1,0')throw Error('voice direction');
    log('WinMM nonzero PCM packets: roll='+loops+' voice='+hits);
    log('43 decoded, volume up/down OK, muted='+sound.diagnostics().muted);
   }else{
    const icon=document.querySelector('.brand img');
    await icon.decode();
    if(!icon.currentSrc.startsWith('data:image/png;base64,')||!icon.naturalWidth||!icon.naturalHeight)
     throw Error('Invalid embedded studio icon');
    log('Embedded studio icon OK');
    await wait(16000);
    const pixels=()=>{
     const c=scene.contentDocument?.querySelector('canvas');
     return c&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x);
    };
    await until(()=>ready&&page==='play'&&pixels()&&!$('mockVolume').disabled);
    const originalWindow=scene.contentWindow;
    log('Play ready');
    const slider=$('mockVolume');
    slider.value=74;slider.dispatchEvent(new Event('input'));
    await until(()=>$('status').textContent==='喵叫');
    log('Simulated volume slider OK');
    for(const a of animals){
     const id=a.variants[0].id;save({coat:id});
     await until(()=>state.coat===id&&scene.contentWindow.CatRig.coat===id&&pixels());
    }
    save({coat:'black'});
    for(const name of ['sheet','joints','play']){
     log(name);changePage(name);await until(()=>ready&&pixels());
     if(name==='sheet'){
      if(scene.contentWindow===originalWindow)throw Error('Reused stale scene');
      message({index:15,bone:true,rate:.25,step:1});await wait(200);await until(pixels);
     }
    }
    await until(()=>inspectorReady&&inspector.contentDocument?.querySelectorAll('#pets button').length===3);
    const live=scene.contentWindow,classic=inspector.contentDocument,dashboard=inspector.contentWindow.muciClassic;
    const hero=classic.getElementById('hero');
    if(hero.clientWidth||!classic.getElementById('side').clientWidth||$('tricks').children.length!==12)
      throw Error('Missing unified playground controls');
    $('closeup').click();
    await until(()=>hero.clientWidth>320&&hero.width>0&&hero.getContext('2d').getImageData(0,0,hero.width,hero.height).data.some(x=>x));
    if(classic.querySelector('#prefs,#load,#read,#replaceArrow,#target,#wheel,#code,#drop')||dashboard.migrate||dashboard.imported||
       document.querySelector('#settings #pets,#settings #coat,#settings #stripes'))throw Error('Retired controls still available');
    const control=id=>classic.getElementById(id);
    if(control('preset').textContent!=='恢复默认'||control('summary').getBoundingClientRect().bottom>control('preset').getBoundingClientRect().top)
     throw Error('Missing current settings');
    const baseline=control('preset').getBoundingClientRect();
    for(const key of ['stripeOn','outlineBlack']){
     const toggle=control(key),initial=toggle.checked;
     for(const expected of [!initial,initial]){
      toggle.click();
      await until(()=>(key==='stripeOn'?state.stripes.black.on:state.outlineBlack)===expected&&
       control(key==='stripeOn'?'summaryStripe':'summaryOutline').textContent.endsWith(expected?'开启':'关闭'));
      if(control('preset').getBoundingClientRect().top!==baseline.top)throw Error('Details shifted');
     }
    }
    const groups=classic.querySelectorAll('#groups button');
    if(groups.length!==4)throw Error('Missing species group');
    for(const group of groups){
     group.click();
     const cards=[...classic.querySelectorAll('#pets canvas')];
     if(cards.length!==3||cards.some(c=>!c.width||!c.height||!c.clientWidth||!c.clientHeight||
       Math.abs(c.width/c.height-c.clientWidth/c.clientHeight)>.02))throw Error('Distorted pet thumbnail');
    }
    groups[0].click();
    const rig=inspector.contentWindow.CatRig,draw=rig.draw,origins=[];
    const still=state.reduced||inspector.contentWindow.matchMedia('(prefers-reduced-motion: reduce)').matches;
    log('Close-up reduced motion='+still);
    rig.draw=function(g,p,o){
     if(g.canvas===hero)origins.push([o.x,o.y,o.scale]);
     return draw(g,p,o);
    };
    try{
     const control=classic.querySelector('#avoidText'),initial=control.checked;
     // Reduced motion paints on demand. Measure each actual settings
     // round trip instead of waiting for an idle animation to tick.
     for(const on of [!initial,initial]){
      const before=origins.length;
      control.dispatchEvent(new PointerEvent('pointermove',{clientX:700,clientY:300,bubbles:true}));
      control.click();
      await until(()=>state.avoidText===on&&origins.length>before);
     }
     const slider=classic.getElementById('size'),track=slider.getBoundingClientRect();
     const base=origins.at(-1)[2];
     for(const size of [30,105,48]){
      const frames=origins.length;
      const expected=base*(.7+.3*(size-30)/75)/(.7+.3*(48-30)/75);
      slider.value=size;slider.dispatchEvent(new Event('input'));slider.dispatchEvent(new Event('change'));
      await until(()=>state.size===size&&origins.length>=frames+(still?1:3)&&Math.abs(origins.at(-1)[2]-expected)<.01);
      const r=slider.getBoundingClientRect();
      if(track.x!==r.x||track.width!==r.width||track.y!==r.y)throw Error('Size track shifted');
     }
     if(classic.getElementById('amount').textContent!=='100%')throw Error('Expected default size');
     for(const button of classic.querySelectorAll('#moves button')){
      const before=origins.length;
      button.click();
      await until(()=>origins.length>before);
     }
     const [x,y]=origins[0];
     if(origins.some(([a,b])=>!(Math.hypot(a-x,b-y)<.01)))throw Error('Classic stage drift');
     log('Classic: 12 undistorted cards, fixed origin through settings and 6 actions, import removed');
    }finally{rig.draw=draw}
    classic.querySelector('#groups button:nth-child(3)').click();
    classic.querySelector('#moves button:nth-child(4)').dispatchEvent(new Event('pointerenter'));
    await until(()=>classic.querySelector('#moves button:nth-child(4)').getAttribute('aria-pressed')==='true');
    classic.querySelector('#pets button').click();
    await until(()=>state.coat==='jumping'&&rig.coat==='jumping');
    const small=hero.clientWidth;
    $('showInspector').click();
    await until(()=>hero.clientWidth>small&&!classic.getElementById('side').clientWidth);
    $('closeup').click();
    await until(()=>!hero.clientWidth&&live.CatRig.coat==='jumping'&&pixels());
    $('showInspector').click();
    await until(()=>classic.getElementById('side').clientWidth>0&&pixels());
    if(live!==scene.contentWindow||classic!==inspector.contentDocument)throw Error('Replaced playground during close-up');
    log('Playground and inspector stayed mounted through close-up and resizing');
    save({coat:'black'});await until(()=>state.coat==='black');
    log('Classic preview, species, coat details and summary OK');
    changePage('settings');await until(()=>$('settings').offsetWidth>0);
    // Exercise the actual settings -> native -> overlay -> panel round trip.
    // Test preferences are isolated, so the user's choice never changes.
    for(const mark of ['paw','dot']){
     save({mark});
     await until(()=>state.mark===mark&&state.replaceArrow===true&&!$('markPreview').hidden&&
       ['markLight','markDark'].every(id=>{
        const image=$(id);
        return image.complete&&image.naturalWidth>0&&
          Math.abs(image.getBoundingClientRect().width*devicePixelRatio-image.naturalWidth)<.1;
       }));
     log('Panel preview at device scale: '+mark);
    }
    save({mark:'system'});await until(()=>state.mark==='system'&&!state.replaceArrow&&$('markPreview').hidden);
   }
   chrome.webview.postMessage('passed');
  }catch(e){chrome.webview.postMessage("diagnostic:"+String(e).slice(0,180));chrome.webview.postMessage('failed')}
 });
})();
