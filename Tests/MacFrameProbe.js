// Inject after desktopUI.js in the two independent macOS WebKit probes.
// Measure the rendered pitch, keeping wheel requests separate from output.
(() => {
  const count = window.catProbeFrames;
  if (count !== 180 && count !== 1800) throw Error('Unexpected frame count');
  const gaps=[], finish=[], original=drawYarn;
  let pitch, previousT, direction=0, requested=0, prevRequest=0, turns=0, roll=0, timer;
  desktopOptions({audio:true,test:true,volume:.65});
  drawYarn=(p,dt,t)=>{
    original(p,dt,t);
    finish.push(performance.now());
    if(previousT!==undefined)gaps.push(t-previousT);
    previousT=t;
    const x=p.pose.root.pitch;
    if(p.state==='roll'){
      roll++;
      if(pitch!==undefined){
        const delta=Math.atan2(Math.sin(x-pitch),Math.cos(x-pitch));
        if(Math.abs(delta)>.0001){
          if(delta*direction<0)turns++;
          direction=Math.sign(delta);
        }
      }
    }
    pitch=x;
    if(gaps.length!==count)return;
    clearInterval(timer);
    drawYarn=original;
    const late=gaps.map((x,i)=>[i,x,finish[i+1]-finish[i]]).filter(r=>r[1]>24||r[2]>24);
    const avg=1000*count/gaps.reduce((a,b)=>a+b,0);
    const expected=count/15-1;
    const info={frames:count,roll,requested,turns,late,max:Math.max(...gaps),
      over25:gaps.filter(n=>n>25).length,steadyMax:Math.max(...gaps.slice(60)),
      turnMax:Math.max(...gaps.filter((_,i)=>i>=12&&(i%15<4||i%15>=12))),avg};
    let retries=0;
    function report(){
      const {decoded,muted}=sound.diagnostics();
      if(decoded<43 && retries++<20){setTimeout(report,250);return}
      const ok=Number.isFinite(avg)&&avg>=55&&roll>=count*.95&&requested===expected&&
        turns===expected&&decoded===43&&muted;
      webkit.messageHandlers.status.postMessage('cold '+(ok?'PASS ':'FAIL ')+JSON.stringify({...info,decoded,muted}));
    }
    report();
  };
  function wheel(){
    const sign=Math.floor(gaps.length/15)%2?-1:1;
    if(sign*prevRequest<0)requested++;
    prevRequest=sign;
    input(122,110,'black',.667,'scroll',0,sign*30);
  }
  wheel();
  timer=setInterval(wheel,9);
})();
