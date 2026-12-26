// Opt-in --measure. No pointer positions, window names or audio data leave the page.
(() => {
  const send = data => webkit.messageHandlers.status.postMessage('sample '+JSON.stringify(data));
  const oldInput=input, oldDraw=drawYarn;
  let micro=0, moves=0, wheel=0, turns=0, sign=0, when=-Infinity, last=0, rows=[], near=0;
  input=function(x,y,c,k,a,dx,dy){
    if (lastMove && (x!==lastMove.x || y!==lastMove.y)) {
      moves++;
      if (Math.hypot(x-lastMove.x,y-lastMove.y)<=2) micro++;
    }
    if (a==='scroll' && dy) {
      wheel++;
      const t=performance.now();
      if(sign*dy<0 && t-when<350){ turns++;near=4; for(const r of rows.slice(-3))r[3]=1; }
      sign=Math.sign(dy);when=t;
    }
    return oldInput.apply(this,arguments);
  };
  let seen=0;
  drawYarn=function(p,dt,t){
    oldDraw(p,dt,t);
    if(last)rows.push([t-last,micro>seen?1:0,p.state==='roll'?1:0,near>0?1:0]);
    last=t; seen=micro; if(near)near--;
  };
  const original=sound.meow;
  sound.meow=function(loud){
    original(loud);
    setTimeout(()=>send({coat:CatRig.coat,loud,...sound.diagnostics()}),130);
  };
  setInterval(()=>{
    if(!rows.length&&!moves&&!wheel)return;
    // Keep three intervals for a reversal just across a reporting boundary.
    const batch=rows.splice(0,Math.max(0,rows.length-3));
    send({coat:CatRig.coat,moves,micro,wheel,turns,frames:batch.length,
      stats:[1,2,3].map(i=>{const a=batch.filter(r=>r[i]).map(r=>r[0]);return [a.length,a.reduce((x,y)=>x+y,0),Math.max(0,...a),a.filter(d=>d>25).length]})});
    seen=moves=micro=wheel=turns=0;
  },2000);
})();
