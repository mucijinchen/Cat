// Self-checks use an isolated profile. CI can also time the first desktop
// paint of a normal launch without enabling the synthetic input checks.
(()=>{
 if(!window.chrome?.webview)return;
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 async function until(f){
  for(let n=0;n<140;n++){if(f())return;await wait(65)}
  throw Error(String(f));
 }
 const log=s=>chrome.webview.postMessage('diagnostic:'+String(s).slice(0,180));
 addEventListener('error',e=>log(e.message+' at line '+e.lineno));
 // Separate controllers use the actual WebView2 gesture code without
 // changing the user's pointer, view, sound, or the live animation clock.
 function checkFollow(view,label){
   for(const hz of [60,120,240,360]){
     const make=()=>view.CatController.create({x:173,y:290,scale:.64});
     const leg=hz/4;
     let peak=0,spins=0;
     const c=make(),s=make();
     s.on('state',e=>{if(e.state==='spinFall')spins++});
     for(let i=0;i<=hz;i++){
       const t=1000+i*1000/hz;
       const x=173+640*(1-Math.abs(1-Math.min(3,i/leg)%2));
       c.pointerMove(x,290,t);
       const p=c.update(1/hz,t);
       peak=Math.max(peak,Math.abs(p.x-x));
       if(p.state==='spinFall'||p.state==='purr360')throw Error(label+' false shake');
       s.pointerMove(173+120*Math.sin(2*Math.PI*6*i/hz),290,t);
       s.update(1/hz,t);
     }
     log('follow '+label+' simulatedHz='+hz+' maxRootGap='+peak.toFixed(1)+' spins='+spins);
     if(!(peak<(label==='desktop'?43:60))||spins!==1)throw Error(label+' follow or shake');
   }
 }
 // Sample only Cat's final canvas. Keep GPU readback out of timed draws.
 async function measure(view,label,drive,moving=false,drag=false){
   const rate=view.catDisplay,original=view.paintCat;
   const mode=drag?'drag':moving?'move':'roll';
   if(rate.hz==null||!original)throw Error(label+' missing display or renderer');
   let grips=0,peak=0,raf=0,paints=0,changed=0,pitch,id,previous,maximum=0,active=false;
   view.paintCat=function(p){
     original(p);
     if(!active)return;
     const t=view.performance.now();
     if(previous)maximum=Math.max(maximum,t-previous);
     previous=t;paints++;
     const value=moving?p.x:p.pose.root.pitch;
     if((moving||p.state==='roll')&&value!==pitch)changed++;
     if(drag){
       if(p.state==='stretch')grips++;
       if(pitch!=null)peak=Math.max(peak,Math.abs(value-pitch));
     }
     pitch=value;
   };
   function next(){
     if(active)raf++;
     drive();
     id=view.requestAnimationFrame(next);
   }
   try{
     next();await wait(280);
     const start=performance.now();active=true;
     await wait(1550);active=false;
     const elapsed=(performance.now()-start)/1000;
     log('cadence '+label+' '+mode+' modeHz='+rate.hz+' callbacks='+raf+' draws='+paints+' changed='+changed+
         ' callbackHz='+(raf/elapsed).toFixed(1)+' bodyHz='+(paints/elapsed).toFixed(1)+' maxMs='+maximum.toFixed(1));
     if(raf<10||Math.abs(paints-raf)>2||changed<paints*.75)throw Error(label+' missed body updates');
     if(drag){
       log('grip '+label+' frames='+grips+'/'+paints+' peakStep='+peak.toFixed(1));
       if(grips<paints*.75||peak>40)throw Error(label+' drag interrupted');
     }
     const c=view.document.querySelector('canvas'),g=c.getContext('2d');
     let last,unique=0;
     for(let i=0;i<5;i++){
       await wait(85);
       const pixels=g.getImageData(0,0,c.width,c.height).data;
       let hash=0;
       for(let n=3;n<pixels.length;n+=4)hash=(Math.imul(hash,31)+pixels[n])|0;
       if(hash&&hash!==last)unique++;
       last=hash;
     }
     log('pixels '+label+' '+mode+' changed='+unique+'/5 size='+c.width+'x'+c.height);
     if(unique<2)throw Error(label+' frozen canvas');
   }finally{
     view.cancelAnimationFrame(id);view.paintCat=original;
   }
 }
 // The controller gradually lowers its paws after mouse-up. Observe the
 // release separately, so the next roll test only measures wheel frames.
 async function releaseGrip(view,label,up){
   const paint=view.paintCat,start=performance.now();
   let frames=0,freeSince=0,maxStep=0,prev;
   view.paintCat=function(p){
     paint(p);
     frames++;
     if(prev)maxStep=Math.max(maxStep,Math.hypot(p.x-prev.x,p.y-prev.y));
     prev={x:p.x,y:p.y};
     if(p.grip||p.state==='stretch')freeSince=0;
     else if(!freeSince)freeSince=performance.now();
   };
   try{
     up();
     while((!freeSince||performance.now()-freeSince<85)&&performance.now()-start<1000)await wait(16);
     log('release '+label+' frames='+frames+' peakStep='+maxStep.toFixed(1)+' ms='+Math.round(performance.now()-start));
     if(!freeSince||performance.now()-freeSince<85||frames<3||maxStep>40)throw Error(label+' did not release smoothly');
   }finally{view.paintCat=paint}
 }
 let started=false,desktopPassed=false;
 chrome.webview.addEventListener('message',async({data:m})=>{
  if(m.traceTurn&&window.CatModels&&!started){
    const base=alignTurn;
    let previous,stats;
    alignTurn=function(p){
      const raw=p.x;
      base(p);
      const cur={t:last,px:p.hotspot.x,x:p.x,raw};
      const old=previous;
      previous=cur;
      if(!old)return;
      const dx=cur.px-old.px;
      if(Math.abs(dx)>70){stats=null;return}
      if(!stats&&dx>0&&dx<20)stats={t:last,quiet:last,max:0,back:0,n:0,peak:0,cap:0,states:0,c:0};
      if(!stats)return;
      if(dx)stats.quiet=last;
      if(last-stats.quiet>240){stats=null;return}
      const elapsed=last-stats.t;
      if(elapsed>500){
        if(!stats.sent){
          const v=[Math.round(stats.max*10),Math.round(stats.back*10),stats.n,Math.round(stats.peak*10),stats.cap,stats.states,stats.c];
          chrome.webview.postMessage('turnMetric:'+v.join(' '));
          stats.sent=true;
        }
        return;
      }
      if(elapsed<80)return;
      stats.max=Math.max(stats.max,old.x-cur.x);
      stats.back=Math.max(stats.back,old.raw-raw);
      stats.peak=Math.max(stats.peak,p.x-raw);
      stats.cap+=p.x-raw>=Math.round(48*p.scale)-.5?1:0;
      stats.states|=1<<(['walk','run','idle','sit'].indexOf(p.state)+1);
      stats.n++;stats.c+=window.muciCloseFollow?1:0;
    }
  }
  if(m.startupProbe&&window.CatModels&&!started){
    // One read on the disposable desktop, before the first point packet.
    // Don't report success on merely showing a transparent, empty HWND.
    const draw=drawYarn;
    drawYarn=function(p,dt,t){
      drawYarn=draw;
      draw(p,dt,t);
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let opaque=0;
      for(let i=3;i<pixels.length&&opaque<100;i+=4)if(pixels[i]>127)opaque++;
      if(opaque>=100)chrome.webview.postMessage('firstPaint');
    };
    return;
  }
  if(m.desktopPassed)desktopPassed=true;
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
    checkFollow(window,'desktop');
    log('Audio '+JSON.stringify(sound.diagnostics()));
    log('Host reduced motion='+matchMedia('(prefers-reduced-motion: reduce)').matches+' isolated timing profile=full');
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
    await measure(window,'desktop',()=>probe('follow'),true);
    probe('dragStart');
    try{await measure(window,'desktop',()=>probe('dragMove'),true,true)}
    finally{await releaseGrip(window,'desktop',()=>probe('dragEnd'))}
    rows.length=0;
    for(let i=0;i<144;i++){probe(Math.floor(i/18)%2?'up':'down');await wait(27)}
    stats('roll');CatRig.draw=render;
    await measure(window,'desktop',()=>probe('down'));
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
    // Keep interaction ownership and timing tests isolated even on slow CI.
    for(let i=0;i<400&&!desktopPassed;i++)await wait(90);
    if(!desktopPassed)throw Error('desktop tests did not finish');
    const pixels=()=>{
     const c=scene.contentDocument?.querySelector('canvas');
     return c&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x);
    };
    await until(()=>ready&&page==='play'&&pixels()&&!$('mockVolume').disabled);
    const originalWindow=scene.contentWindow;
    log('Play ready');
    await until(()=>inspectorReady);
    if(showSide||guiding||$('player').clientWidth||document.querySelector('#modes,[data-tab]'))throw Error('Legacy layout');
    if(!$('documentToy').clientWidth||$('mockVolume').clientWidth)throw Error('Home accessories');
    $('speaker').click();await until(()=>$('mockVolume').clientWidth);
    const surface=scene.contentWindow;
    await until(()=>surface.catDisplay?.hz===window.catDisplay.hz&&surface.muciPlay);
    checkFollow(surface,'studio');
    const begin=performance.now();
    await measure(surface,'studio',()=>surface.muciPlay.move(
      surface.innerWidth*(.26+.48*((performance.now()-begin)%2400)/2400),surface.innerHeight*.48),true);
    const dragStart=performance.now(),y=surface.innerHeight*.48;
    const x=()=>surface.innerWidth*(.73-.42*Math.min(1,(performance.now()-dragStart)/2500));
    surface.muciPlay.down(x(),y,'left');
    try{await measure(surface,'studio',()=>surface.muciPlay.move(x(),y,true),true,true)}
    finally{await releaseGrip(surface,'studio',()=>surface.muciPlay.up(x(),y))}
    await measure(surface,'studio',()=>surface.muciPlay.scroll(surface.innerWidth*.45,surface.innerHeight*.53,0,32));
    await wait(550);
    const slider=$('mockVolume');
    if(!slider.clientWidth)throw Error('Missing free play volume slider');
    slider.value=74;slider.dispatchEvent(new Event('input'));
    await until(()=>$('status').textContent==='喵叫');
    $('speaker').click();log('Simulated volume slider OK');
    for(const a of animals){
     const id=a.variants[0].id;save({coat:id});
     await until(()=>state.coat===id&&scene.contentWindow.CatRig.coat===id&&pixels());
    }
    save({coat:'black'});
    for(const name of ['sheet','joints','play']){
     log(name);changePage(name);await until(()=>ready&&inspectorReady&&pixels());
     if(scene.contentWindow!==originalWindow||guiding!==(name==='joints'))throw Error('Guide continuity');
     if(name==='sheet'){
      if(scene.contentWindow!==originalWindow)throw Error('Lost the live playground');
      const moves=inspector.contentDocument.querySelectorAll('#moves button');
      if(moves.length!==16||document.getElementById('pause'))throw Error('Gallery controls');
      if([...moves].slice(0,6).map(b=>b.textContent.trim()).join(',')!=='走路,双爪,翻滚,转晕摔倒,睡觉,喵叫')throw Error('Unexpected rail order');
      moves[15].click();
      await until(()=>moves[15].getAttribute('aria-pressed')==='true'&&active);
      $('forward').click();await until(()=>!active);
      if(inspector.contentDocument.querySelectorAll('#moves button').length!==16)throw Error('Unexpected detail page');
     }
    }
    $('showInspector').click();
    await until(()=>inspectorReady&&inspector.contentDocument?.querySelectorAll('#pets button').length===3&&$('settings').offsetWidth>0);
    $('reset').click();
    await wait(260);
    const live=scene.contentWindow,classic=inspector.contentDocument,dashboard=inspector.contentWindow.muciClassic;
    const hero=live.document.querySelector('canvas');
    if(!hero.clientWidth||!classic.getElementById('side').clientWidth||document.querySelector('#tricks,#demos,#export')||$('hint').clientWidth)
      throw Error('Missing unified playground controls');
    await until(()=>showSide&&scene.clientWidth>320&&hero.width>0&&hero.getContext('2d').getImageData(0,0,hero.width,hero.height).data.some(x=>x));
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
    const rig=live.CatRig,draw=live.muciDrawCoverage,origins=[];
    const rail=control('rail'), track=control('moves');
    const inView=()=>[...track.children].filter(b=>{
      const r=b.getBoundingClientRect(),box=track.getBoundingClientRect();
      return r.left>=box.left-1&&r.right<=box.right+1;
    });
    const n=rail.clientWidth>=560?6:4;
    if(inView().length!==n)throw Error('Wrong card count');
    const swipe=dx=>rail.dispatchEvent(new WheelEvent('wheel',{deltaX:dx,bubbles:true,cancelable:true}));
    swipe(50);swipe(25);swipe(20);
    await until(()=>inView()[0]===track.children[n]&&inView().length===n);
    swipe(-50);await until(()=>inView()[0]===track.children[0]&&inView().length===n);
    log('Carousel: '+n+' visible, both directions');
    const still=state.reduced||inspector.contentWindow.matchMedia('(prefers-reduced-motion: reduce)').matches;
    log('Live home reduced motion='+still);
    live.muciDrawCoverage=function(g,p,o,d){
     if(g.canvas===hero){
      const rect=hero.getBoundingClientRect();
      origins.push([rect.x+o.x,rect.y+o.y,o.scale]);
     }
     return draw(g,p,o,d);
    };
    try{
     const avoid=classic.querySelector('#avoidText'),initial=avoid.checked;
     // Reduced motion paints on demand. Measure each actual settings
     // round trip instead of waiting for an idle animation to tick.
     for(const on of [!initial,initial]){
      const before=origins.length;
      avoid.dispatchEvent(new PointerEvent('pointermove',{clientX:700,clientY:300,bubbles:true}));
      avoid.click();
      await until(()=>state.avoidText===on&&origins.length>before);
     }
     const slider=classic.getElementById('size'),sliderRect=slider.getBoundingClientRect();

     for(const size of [30,105,48]){
      const frames=origins.length;
      const expected=size<=48?2*size/75:1.28+.42*(size/75-.64);
      slider.value=size;slider.dispatchEvent(new Event('input'));slider.dispatchEvent(new Event('change'));
      await until(()=>state.size===size&&origins.length>=frames+(still?1:3)&&Math.abs(origins.at(-1)[2]-expected)<.01);
      const r=slider.getBoundingClientRect();
      if(sliderRect.x!==r.x||sliderRect.width!==r.width||sliderRect.y!==r.y)throw Error('Size track shifted');
     }
     if(classic.getElementById('amount').textContent!=='100%')throw Error('Expected default size');
     const [x]=origins.at(-1);
     const layout=()=>JSON.stringify([...track.children].map(b=>[b.offsetWidth,b.offsetHeight,b.offsetTop]));
     const initialLayout=layout();
     for(const button of classic.querySelectorAll('#moves button')){
      const before=origins.length;
      button.click();
      await until(()=>origins.length>before&&button.getAttribute('aria-pressed')==='true');
     }
     if(!origins.every(([x,y])=>Math.abs(x-live.innerWidth*.5)<1&&Math.abs(y-live.innerHeight*.605)<1))
       throw Error('Home drifted off the center of the yellow mat');
     const mats=[...classic.querySelectorAll('#moves canvas')].filter(c=>{
       const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
       let count=0;
       for(let k=0;k<data.length;k+=4)if(data[k]===239&&data[k+1]===182&&data[k+2]===70&&data[k+3]===255)count++;
       return count>20;
     });
     if(mats.length!==1)throw Error('Expected just one selected action highlight, saw '+mats.length);
     log('Home anchored at mat center, selected thumbnail highlighted');
     if(layout()!==initialLayout)throw Error('Card layout shifted');
     if(!origins.every(v=>v.every(Number.isFinite)))throw Error('Invalid pose');
     if(Math.abs(origins.at(-1)[0]-x)>1)throw Error('Unexpected horizontal shift');
     log('Playground: 12 pet cards, stable controls, 16 playable actions');
    }finally{live.muciDrawCoverage=draw}
    classic.querySelector('#groups button:nth-child(3)').click();
    classic.querySelector('#moves button:nth-child(4)').click();
    await until(()=>classic.querySelector('#moves button:nth-child(4)').getAttribute('aria-pressed')==='true');
    classic.querySelector('#pets button').click();
    await until(()=>state.coat==='jumping'&&rig.coat==='jumping');
    const small=scene.clientWidth;
    $('showInspector').click();
    await until(()=>scene.clientWidth>small&&!classic.getElementById('side').clientWidth);
    $('showGuides').click();
    await until(()=>guiding&&live.CatRig.coat==='jumping'&&pixels());
    $('showGuides').click();
    $('showInspector').click();
    await until(()=>classic.getElementById('side').clientWidth>0&&pixels());
    if(live!==scene.contentWindow||classic!==inspector.contentDocument)throw Error('Replaced playground during guide change');
    log('Playground and inspector stayed mounted through guides and resizing');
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
