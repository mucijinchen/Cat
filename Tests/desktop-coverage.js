(function(){
 try{
  let check=(x,n)=>{if(!x)throw Error(n)};
  check(window.muciDesktop&&!window.localSpriteOutput,'wrong page');
  const d=devicePixelRatio;
  const paint=window.muciDrawCoverage;
  let aa=0;
  const counted=(...a)=>{aa++;return paint(...a)};
  if(paint)window.muciDrawCoverage=counted;
  CatRig.coat='black';CatClips.animal=CatRig.animal;scaleGoal=scaleNow=.64;
  function draw(name,t) {
    const pose=CatClips.clips[name].pose(t,-.7);
    pose.root.yaw-=.7;
    const old=pose.fx?.zzz;
    paintCat({x:360,y:240,hotspot:{x:360,y:240},pose,scale:.64,state:name});
    check(old===pose.fx?.zzz,'mutated');
    check(canvas.width===Math.ceil(250*.64*d)&&canvas.height===Math.ceil(235*.64*d),'bitmap');
    check(ctx.getTransform().a===d&&ctx.getTransform().d===d,'DPI');
  }
  const read=()=>Array.from(ctx.getImageData(0,0,canvas.width,canvas.height).data);
  let report={d,shapes:[]};
  for(const n of ['walk','sleep','roll']){
    draw(n,.31);
    const data=read(), a=data.filter((_,i)=>i%4===3), mixed=a.filter(x=>x>0&&x<255).length;
    check(mixed>25&&a.some(x=>x===255),'coverage');
    draw(n,.49); draw(n,.31);
    const again=read();check(data.every((v,i)=>again[i]===v),'stale pixels');
    const item={name:n,mixed};
    if(paint) {
      window.muciDrawCoverage=null;
      draw(n,.31); const raw=read();
      item.changed=raw.filter((v,i)=>v!==data[i]).length;
      check(item.changed>15,'missing AA');
      window.muciDrawCoverage=counted;
    }
    report.shapes.push(item);
  }
  for(const n of CatClips.names)draw(n,.25);
  if(paint) check(aa===9+CatClips.names.length,'route '+aa);
  report.special=aa;report.canvas=[canvas.width,canvas.height];
  report.frames=CatClips.names.length;
  document.body.textContent='PASS '+JSON.stringify(report);
 }catch(e){ document.body.textContent='FAIL '+e.message+' '+e.stack; }
})();
