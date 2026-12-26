// Opt-in --measure. No pointer positions, window names or audio data leave the page.
(() => {
  window.muciMeasuring = true;
  const send = data => muciPostStatus('sample '+JSON.stringify(data));
  const oldInput=input, oldDraw=drawYarn;
  let micro=0, moves=0, wheel=0, turns=0, requestedTurns=0, sign=0, when=-Infinity;
  let last, rows=[], near=0, pitch, direction=0, drew=false;
  input=function(x,y,c,k,a,dx,dy){
    if (lastMove && (x!==lastMove.x || y!==lastMove.y)) {
      moves++;
      if (Math.hypot(x-lastMove.x,y-lastMove.y)<=2) micro++;
    }
    const delta=Math.abs(dy)>=Math.abs(dx)?dy:dx;
    if (a==='scroll' && delta && Number.isFinite(delta)) {
      wheel++;
      const t=performance.now();
      if(sign*delta<0 && t-when<350)requestedTurns++;
      sign=Math.sign(delta);when=t;
    }
    return oldInput.apply(this,arguments);
  };
  let seen=0;
  drawYarn=function(p,dt,t){
    oldDraw(p,dt,t);
    // A wheel reversal need not result in a drawn turn. Measure the
    // wrapped pitch difference only between consecutive rolling poses.
    const rolling=p.state==='roll', x=p.pose.root.pitch;
    if(rolling && pitch!==undefined){
      const delta=Math.atan2(Math.sin(x-pitch),Math.cos(x-pitch));
      if(Math.abs(delta)>.0001){
        if(direction*delta<0){
          turns++; near=4;
          for(const row of rows.slice(-3))row[3]=1;
        }
        direction=Math.sign(delta);
      }
    }
    if(!rolling)direction=0;
    pitch=rolling?x:undefined;
    drew=true;
    if(last!==undefined)rows.push([t-last,micro>seen?1:0,rolling?1:0,near>0?1:0]);
    last=t; seen=micro; if(near)near--;
  };
  const original=sound.meow;
  sound.meow=function(loud,automatic){
    original(loud,automatic);
    setTimeout(()=>send({coat:CatRig.coat,loud,...sound.diagnostics()}),130);
  };
  setInterval(()=>{
    if(!rows.length&&!moves&&!wheel&&!drew)return;
    // Keep three intervals for a reversal just across a reporting boundary.
    // Flush the tail once when the scene stops. A suspended page should
    // not emit empty samples forever or count hidden time as a frame.
    const batch=rows.splice(0,drew?Math.max(0,rows.length-3):rows.length);
    if(!drew){ last=pitch=undefined;direction=near=0; }
    drew=false;
    send({coat:CatRig.coat,moves,micro,wheel,requestedTurns,turns,frames:batch.length,
      stats:[1,2,3].map(i=>{const a=batch.filter(r=>r[i]).map(r=>r[0]);return [a.length,a.reduce((x,y)=>x+y,0),Math.max(0,...a),a.filter(d=>d>25).length]})});
    seen=moves=micro=wheel=turns=requestedTurns=0;
  },2000);
})();
