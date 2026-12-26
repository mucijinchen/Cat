// Execute the supplied overlay in a separate VM with stubbed OS hooks. Compare world-space poses.
const vm=require('vm'),fs=require('fs'),read=p=>fs.readFileSync(p,'utf8');
const mac=require('./mac-gesture.cjs');
function setup(orig,dragReplay=false){
 let time,got,cries=[];
 const ctx=new Proxy({},{get:(o,k)=>o[k]||(()=>{})});
 const cv=()=>({style:{},getContext:()=>ctx,cloneNode:cv});
 const w=vm.createContext({performance:{now:()=>time}, document:{querySelector:cv,getElementById:cv,body:{append(){}}},requestAnimationFrame:()=>1,cancelAnimationFrame(){},innerWidth:1440,innerHeight:900,devicePixelRatio:2,addEventListener(){},clearTimeout(){},setTimeout(){},matchMedia:()=>({matches:false,addEventListener(){}}),__TAURI__:{core:{invoke(){}},event:{}},Settings:{now:{size:.64,coat:'black',on:true,off:[],ink:{},mark:'dot'},set(){}},Actions:{on:()=>true,tune(){}},Mark:{draw(){}},webkit:{messageHandlers:{status:{postMessage(){}}}}});
 w.window=w;const run=s=>vm.runInContext(s,w);
 for(const [,p] of read('Resources/index.html').matchAll(/src="([^"]+)"/g)){
 if(p==='mixer.js'&&orig)break;
 run(read(orig?'Vendor/Original/'+p:p==='yarn.js'?'Vendor/CatCursor/Resources/yarn.js':['mixer.js','desktop.js'].includes(p)?'Resources/'+p:'Vendor/Original/'+p));
 }
 w.capture=(g,p,o)=>{got=JSON.stringify([p,o.x-o.view[0],o.y-o.view[1]],(_,v)=>typeof v==='number'?+v.toFixed(7):v)};
 w.cry=v=>cries.push(v);
 run('CatRig.draw=capture');
 if(orig){
 const html=read('Tests/OriginalOverlay.html');
 run(html.slice(html.indexOf('const { core:'),html.indexOf('// ---- tray'))+';apply(Settings.now);sound.meow=cry;window.render=e=>{if(e.send!==false)input({payload:e});frame()}');
 }else{
 run(read('Resources/bridge.js'));run('muciSettings({});sound.meow=cry;window.render=e=>{input(e.x/2,e.y/2,"black",.64,e.ev[0]?.[0]==="wheel"?"scroll":"",0,e.ev[0]?.[2]);if(e.ev[0]?.[0]==="vol")window.muciMeow(e.ev[0][1]);tick(performance.now())}');
 }
 if(dragReplay&&!orig){
   const motion=dragReplay==='windows' ? require('../Windows/state.cjs').tracker(
     ({x,y},action)=>w.input(x,y,'black',.64,action,0,0)) : null;
   w.render=e=>{
     if(e.send!==false){
       if(motion)motion.step({x:e.x/2,y:e.y/2},e.button,0,0,time);
       else w.input(e.x/2,e.y/2,'black',.64,e.command,0,0);
     }
     w.tick(time);
     if(run('held || !!yarn'))throw Error('ordinary drag spawned a toy');
   };
 }
 return (t,e)=>{time=t;got=null;w.render(e);if(!got)throw Error('no frame');return [got,cries.join(',')]};
}
for(const hz of [60,120]){
 const a=setup(true),b=setup(false);let diff=[0,0,0],r;
 for(let i=0;i<8*hz;i++){
 const t=1000+i*1000/hz,u=i/hz,e={x:1000+Math.min(i,2*hz)*.5,y:800,show:true,dpi:2,ev:u>=2&&u<6?[['wheel',0,Math.floor(u*5)%2?16:-16]]:u===6||u===7?[['vol',u-6]]:[]};
 const l=a(t,e);r=b(t,e);if(l[0]!==r[0]||l[1]!==r[1])diff[u<2?0:u<6?1:2]++;
 }
 if(diff.some(Boolean)||r[1]!=='0,1')process.exitCode=1;
 console.log(hz,'Hz',8*hz,'frames, different micro/roll/volume',diff,'cries',r[1]);
}

mac.boundaries();
const paths=['mac'];
if(fs.existsSync('Windows/reliability-test.cjs'))paths.push('windows');
for(const route of paths)for(const hz of [60,120]){
 const a=setup(true,route),b=setup(false,route);
 const frames=Array.from({length:6*hz},(_,i)=>{
   const t=i/hz;
   return {time:1000+i*1000/hz,x:1000+Math.round(400*Math.max(0,Math.min(t-1,1))),y:800,dpi:2,show:true,
     down:t>=1&&t<2,send:i===0||(t>=1&&t<=2),button:t===1?'left':t===2?'up':'',ev:t===1?[['left']]:[]};
 });
 if(route==='mac'){
   const sent=frames.filter(e=>e.send);
   const native=sent.map(e=>({x:e.x/2,y:e.y/2,now:e.time/1000,action:e.button==='left'?'left':'',
     down:e.down,hit:'pointer',allowDrag:true}));
   const expected=sent.map(()=>''),down=sent.findIndex(e=>e.button==='left');
   expected[down]='left';expected[sent.findIndex(e=>e.down&&e.x>1008)]='hold';
   expected[sent.length-1]='release';
   mac.commands(native,expected).forEach((c,i)=>sent[i].command=c);
 }
 let different=0,first=null;
 frames.forEach((event,i)=>{
   if(a(event.time,event)[0]!==b(event.time,event)[0]){different++;first??=i}
 });
 console.log(route==='mac'?mac.label:'Windows tracker',hz,'Hz',frames.length,'frames, different ordinary drag',different,'first difference',first);
 if(different)process.exitCode=1;
}
