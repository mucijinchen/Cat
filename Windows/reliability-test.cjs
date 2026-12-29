'use strict';
// Run from the repository root. Network, persistence, timers, and WebView are fixtures.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const config=require('./state.cjs');
const animals=[{scale:1,variants:[{id:'black'},{id:'orange'}]},{scale:1,variants:[{id:'dog'},{id:'dog-red'}]}];
const script=name=>fs.readFileSync('Windows/'+name+'.js','utf8');
function load(name,c){c.top=c.window=c;vm.runInNewContext(script(name),c,{filename:name+'.js'})}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const release=(tag_name,name='Cat-Windows-x64.zip')=>({tag_name,assets:[{name}],draft:false,prerelease:false});
const current=release('v1.9.6'),next=release('1.10.0');
function run({rows=[next],storage=new Map(),fail={},resume,version='1.9.6',network,media={matches:false},clock=Date.now()}={}){
 let incoming,auto,calls=0;
 const sent=[],frames=[];
 const c={CatConfig:config,CatVersion:version,CatModels:animals,Date:{now:()=>clock},matchMedia:()=>media,
   chrome:{webview:{postMessage:s=>sent.push(s),addEventListener:(k,f)=>incoming=data=>f({data})}},
   clearTimeout(){},setTimeout(f,n){if(n===30000)auto=f},setInterval(){},
   localStorage:{getItem:k=>storage.get(k)??null,setItem(k,v){if(fail.write)throw Error('quota');storage.set(k,v)}},
   AbortSignal:{timeout:()=>({})},fetch:async (url,options)=>{calls++;return network?network(calls,url,options):{ok:true,json:async()=>rows}}};
 load('host',c);c.catHost.receive(v=>frames.push(v));incoming({hardware:{test:false,resume}});
 return {send:incoming,sent,frames,auto,c,
   results:()=>sent.filter(s=>['offline','newer','current','available'].includes(s)),calls:()=>calls,
   snapshot:()=>sent.filter(v=>v.startsWith('sync:')).map(v=>JSON.parse(v.slice(5))).filter(v=>v.state).at(-1),
   manual:async()=>{incoming({command:'updates'});await tick()}};
}
async function updates(){
 for(const [rows,expected] of [
   [[current],'current'],[[next,current],'newer'],[[current,release('1.8.0')],'current'],
   [[null,{},current,release('nightly'),release('v1.9.6-beta'),release('9.0.0','Cat-darwin-x64.zip'),
     release('9.0.0','Cat.zip'),{...next,prerelease:true},{...next,draft:true}],'current'],
   [[], 'offline'],[[release('nightly')],'offline'],[[release('9.9.9','Cat.zip')],'offline'],[{},'offline']
 ]){
   const app=run({rows});await app.manual();assert.deepEqual(app.results(),[expected]);
 }
 const newerBuild=run({version:'1.11.0'});await newerBuild.manual();assert.deepEqual(newerBuild.results(),['current']);
 const paged=run({network:(n,url,options)=>{
   assert.equal(url,'https://api.github.com/repos/mucijinchen/Cat/releases?per_page=100&page='+n);
   assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');
   assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');
   return {ok:true,headers:{get:()=>n===1?'nextpage; rel="next"':null},json:async()=>n===1?[current]:[next]};
 }});
 await paged.manual();assert.equal(paged.calls(),2);assert.deepEqual(paged.results(),['newer']);
 const clock=100000000000,storage=new Map();
 const initial=run({clock,storage});initial.auto();await tick();assert.deepEqual(initial.results(),['available']);
 assert.equal(JSON.parse(storage.get('updateCheck')).shown,'');
 initial.send({updatePresented:true});
 assert.equal(JSON.parse(storage.get('updateCheck')).shown,'1.10.0');
 const restart=run({clock,storage});restart.auto();await tick();assert.equal(restart.calls(),0);
 const day2=run({clock:clock+86400001,storage});day2.auto();await tick();
 assert.equal(day2.calls(),1);assert.deepEqual(day2.results(),[]);
 await day2.manual();assert.deepEqual(day2.results(),['newer']);
 const day3=run({clock:clock+2*86400001,storage,rows:[release('2.0.0')]});
 day3.auto();await tick();assert.deepEqual(day3.results(),['available']);
 day3.send({updatePresented:true});
 const rollback=run({clock:clock+3*86400001,storage});
 rollback.auto();await tick();assert.deepEqual(rollback.results(),[]);
 const delayed=new Map(),locked=run({resume:{locked:true},storage:delayed});
 locked.auto();await tick();assert.equal(locked.calls(),0);assert.deepEqual(locked.results(),[]);
 locked.send({locked:false});await tick();assert.deepEqual(locked.results(),['available']);
 locked.send({updatePresented:false});assert.equal(JSON.parse(delayed.get('updateCheck')).shown,'');
 locked.send({trayReady:true});locked.send({trayReady:true});
 assert.deepEqual(locked.results(),['available','available']);
 const retry=run({storage:delayed});retry.auto();await tick();
 assert.equal(retry.calls(),0);assert.deepEqual(retry.results(),['available']);
 retry.send({updatePresented:true});retry.auto();await tick();
 assert.deepEqual(retry.results(),['available']);
 const race=run();race.auto();race.send({locked:true});await tick();
 assert.deepEqual(race.results(),[]);race.send({locked:false});await tick();
 assert.equal(race.calls(),1);assert.deepEqual(race.results(),['available']);
 const concurrent=run();concurrent.auto();await Promise.all([concurrent.manual(),concurrent.manual()]);
 assert.equal(concurrent.calls(),1);assert.deepEqual(concurrent.results(),['newer']);
 const failure=run({network:()=>{throw Error('offline')}});
 failure.auto();await tick();assert.deepEqual(failure.results(),[]);
 await failure.manual();assert.deepEqual(failure.results(),['offline']);
 const cancelled=run();cancelled.auto();cancelled.send({settings:{updates:false}});await tick();
 assert.deepEqual(cancelled.results(),[]);cancelled.auto();await tick();assert.equal(cancelled.calls(),1);
 await cancelled.manual();assert.deepEqual(cancelled.results(),['newer']);
 console.log('PASS Windows version/platform filtering, pagination, scheduling, deduplication and failure handling');
}
function preferences(){
 const storage=new Map(),fail={write:true},app=run({storage,fail});
 app.send({settings:{coat:'black',audio:false,volume:.23,speed:1.9,updates:false,paused:true,outlineBlack:true}});
 app.send({command:'defaults'});
 assert.equal(app.sent.filter(s=>s==='saveError').length,1);
 const {state,saveIssue}=app.snapshot();assert.match(saveIssue,/仅本次/);
 assert.deepEqual([state.coat,state.audio,state.volume,state.speed,state.updates,state.paused,state.outlineBlack],
   ['black',false,.23,1,false,true,true]);
 fail.write=false;app.send({command:'retrySave'});assert.equal(app.snapshot().saveIssue,'');
 const after=run({storage}).snapshot().state;
 assert.equal(after.coat,'black');assert(!after.audio&&!after.paused&&after.outlineBlack);
 app.send({settings:{volume:0}});app.send({command:'sound'});
 assert.equal(app.snapshot().state.volume,.23);assert(app.snapshot().state.audio);
 const damaged=new Map([['preferences','{broken']]),bad=run({storage:damaged});
 assert.match(bad.snapshot().saveIssue,/无法读取/);
 bad.send({settings:{coat:'black'}});
 assert([...damaged].some(([k,v])=>k.startsWith('preferences.backup.')&&v==='{broken'));
 console.log('PASS Windows interaction defaults, failed write, retry, backup and tray volume');
}
function preview(){
 const app=run(),calls=[];
 app.c.muciMarkPreview=(...args)=>{calls.push(args);return 'data:image/png;base64,AA=='};
 app.send({settings:{mark:'paw',coat:'dog-red'}});
 assert.equal(calls.length,0,'not in settings');
 app.send({markPreview:1.25});
 assert.deepEqual(calls[0],['dog-red',.64,'paw',null,1.25]);
 assert.equal(JSON.parse(app.sent.at(-1).slice(5)).markPreview.key,JSON.stringify(calls[0]));
 app.send({settings:{speed:1.5}});app.send({settings:{volume:.2}});assert.equal(calls.length,1);
 app.send({settings:{ink:{paw:'#D63C32'}}});assert.equal(calls[1][3],'#D63C32');
 app.send({markPreview:2});assert.equal(calls[2][4],2);
 app.send({settings:{paused:true,size:105,mark:'dot'}});
 assert.deepEqual(calls[3],['dog-red',1.4,'dot',null,2]);
 app.send({settings:{mark:'system'}});app.send({markPreview:0});app.send({settings:{mark:'paw'}});
 assert.equal(calls.length,4);
 console.log('PASS Windows preview uses panel DPR, transparent preview while paused and change-only transmission');
}
function motionPreference(){
 let notify;
 const media={matches:false,addEventListener(k,f){assert.equal(k,'change');notify=f}};
 const app=run({media});app.send({point:[15,44,'',0,0]});
 assert.equal(app.snapshot().state.reduced,false);
 media.matches=true;notify();assert.equal(app.snapshot().state.reduced,true);
 assert.equal(app.frames.at(-2).state.reduced,true);
 assert.equal(app.snapshot().state.fullRoll,true);
 app.send({settings:{fullRoll:false}});notify();assert.equal(app.snapshot().state.fullRoll,false);
 app.send({settings:{fullRoll:true}});notify();assert.equal(app.snapshot().state.reduced,true);
 app.send({locked:true});const n=app.frames.length;
 media.matches=false;notify();assert.equal(app.frames.length,n);
 console.log('PASS Windows live reduced-motion changes, override and lock');
}
function recoveredSettings(){
 const original=JSON.stringify({coat:'dog-red',speed:'invalid',volume:.23,mark:'paw',ink:{paw:'#ffffff',dot:'bad'}});
 const storage=new Map([['preferences',original]]),fail={write:true},app=run({storage,fail});
 const {saveIssue,state}=app.snapshot();
 assert.match(saveIssue,/部分设置/);assert.equal(state.speed,1);assert.equal(state.volume,.23);
 assert.equal(state.coat,'dog-red');assert.deepEqual(state.ink,{paw:'#ffffff',dot:null});
 app.send({settings:{size:52}});assert.equal(storage.get('preferences'),original);
 fail.write=false;app.send({command:'retrySave'});app.send({settings:{size:55}});
 assert.equal(app.snapshot().saveIssue,'');assert.equal(run({storage}).snapshot().state.size,55);
 assert.deepEqual([...storage].filter(([k])=>k.startsWith('preferences.backup.')).map(([,v])=>v),[original]);
 const corrupt=new Map([['preferences','{broken']]);
 let writes=0;
 for(let restart=0;restart<2;restart++){
   const retry=run({storage:corrupt});
   retry.c.localStorage.setItem=(k,v)=>{
     if(k==='preferences')throw Error('quota');
     writes++;corrupt.set(k,v);
   };
   for(let i=0;i<5;i++)retry.send({command:'retrySave'});
 }
 assert.equal(writes,1);assert.equal(corrupt.size,2);
 assert.equal(corrupt.get('preferences.backup.recovery'),'{broken');
 assert.equal(corrupt.get('preferences'),'{broken');
 run({storage:corrupt}).send({command:'retrySave'});
 assert.equal(corrupt.get('preferences.backup.recovery'),'{broken');
 assert.doesNotThrow(()=>JSON.parse(corrupt.get('preferences')));
 const old=new Map([['preferences',JSON.stringify({coat:'black',petting:false})]]);
 const compatible=run({storage:old});assert.equal(compatible.snapshot().saveIssue,'');
 compatible.send({settings:{mark:'paw'}});assert.equal(old.size,1);
 const legacy=new Map([['preferences',JSON.stringify({mark:'paw',replaceArrow:false,speed:1.25})]]);
 const cursor=run({storage:legacy}), replies=[];
 cursor.c.muciCursorHidden=hidden=>replies.push(hidden);
 assert.equal(cursor.snapshot().state.replaceArrow,true);
 assert.equal(cursor.snapshot().saveIssue,'');
 cursor.send({cursorHidden:true});cursor.send({cursorHidden:false});
 assert.deepEqual(replies,[true,false]);
 for(const mark of ['system','dot','paw','system']){
   cursor.send({settings:{mark}});
   assert.equal(cursor.snapshot().state.replaceArrow,mark!=='system');
   assert.equal(cursor.snapshot().state.speed,1.25);
 }
 assert.equal(legacy.size,1);
 console.log('PASS Windows partial settings recovery, backup write failure and valid legacy profiles');
}
function preferencesFromReference(){
 const initial=config.clean({petting:false,last:{dog:'orange',alien:'dog'},size:25},animals);
 assert.deepEqual(initial.off,['purr']);assert.equal(initial.mark,'system');
 assert.deepEqual(initial.last,{cat:'orange'});assert.equal(initial.size,30);
 assert.deepEqual(Object.keys(initial.stripes).filter(k=>initial.stripes[k].on),['orange']);
 const dirty=config.clean({off:['scroll','scroll','fake'],mark:'x',size:200,ink:{paw:13,dot:'#1234'},
   stripes:{black:{on:true,ink:'#D63C32'},orange:{on:[],ink:'bad'},dog:{on:true,outline:false},unknown:{on:true}}},animals);
 assert.deepEqual(dirty.off,['scroll']);assert.equal(dirty.mark,'system');assert.equal(dirty.size,105);
 assert.deepEqual(dirty.ink,{paw:null,dot:null});assert.deepEqual(dirty.stripes.dog,{on:true,ink:null,outline:false});assert.equal(dirty.stripes.unknown,undefined);
 assert.deepEqual(dirty.stripes.black,{on:true,ink:'#D63C32'});assert.deepEqual(dirty.stripes.orange,{on:true,ink:null});
 const storage=new Map(),app=run({storage}),edit=settings=>app.send({settings});
 edit({stripes:{black:{ink:'#1C7FC4'}}});edit({stripes:{black:{on:true}}});edit({stripes:{orange:{on:false}}});
 edit({mark:'paw',ink:{paw:'#e2711d'}});edit({mark:'dot',ink:{dot:'#2e9150'}});
 edit({coat:'dog-red'});edit({stripes:{'dog-red':{outline:false}}});edit({stripes:{'dog-red':{on:true}}});
 edit({stripes:{dog:{on:false,outline:true}}});edit({coat:'orange'});edit({size:51});
 const ids=['click','drag','scroll','shake','purr','rest','meow'];
 for(const id of ids)edit({action:{id,on:false}});
 const state=run({storage}).snapshot().state;
 assert.deepEqual(state.stripes['dog-red'],{on:true,ink:null,outline:false});
 assert.deepEqual(state.stripes.dog,{on:false,ink:null,outline:true});
 assert.deepEqual(state.last,{cat:'orange',dog:'dog-red'});assert.equal(state.size,51);
 assert.equal(state.mark,'dot');assert.deepEqual(state.ink,{paw:'#e2711d',dot:'#2e9150'});
 assert.deepEqual(state.off,ids);assert.equal(state.petting,false);
 assert.deepEqual(state.stripes.black,{on:true,ink:'#1C7FC4'});assert(!state.stripes.orange.on);
 edit({action:{id:'purr',on:true}});assert.equal(app.snapshot().state.petting,true);
 edit({petting:false});assert.deepEqual(app.snapshot().state.off,ids);
 app.send({command:'defaults'});const after=app.snapshot().state;
 assert.deepEqual(after.off,[]);assert.equal(after.mark,'dot');assert.deepEqual(after.stripes,state.stripes);
 edit({stripes:{black:{ink:null}}});edit({ink:{dot:null}});
 assert.deepEqual(app.snapshot().state.stripes.black,{on:true,ink:null});
 assert.deepEqual(app.snapshot().state.ink,{paw:'#e2711d',dot:null});
 console.log('PASS Windows 7 reactions, old profiles, size, remembered coats, marker and stripe preferences');
}
function busyAndVoice(){
 {
  const test=run(),notes=[];
  test.c.sound={meow:v=>notes.push(v),preview:()=>notes.push('purr')};
  test.send({point:[120,70,'',0,0]});
  test.send({controls:true});
  const count=test.frames.length;
  test.send({point:[122,71,'left',0,0]});test.send({point:[300,76,'up',0,0]});
  assert.equal(test.frames.length,count);
  test.send({voice:1,preview:true});test.send({command:'purr'});
  assert.deepEqual(notes,[1,'purr']);
  test.send({controls:false});test.send({point:[222,95,'',0,0]});
  assert.equal(test.frames.at(-1).input[0],222);
  console.log('PASS Windows controls ignore desktop clicks, allow manual sounds and resume outside');
 }
 const app=run(),point={point:[13,23,'',0,0]};
 app.send(point);app.send({busy:true});app.send({busy:true});
 assert.equal(app.frames.filter(m=>m.busy).length,1);
 app.send({...point,screen:1});assert.equal(app.frames.filter(m=>m.busy).length,2);
 app.send({busy:false});assert.equal(app.frames.at(-1).busy,false);
 app.send({busy:true});app.send({locked:true});assert(app.frames.at(-1).stop);
 const n=app.frames.length;app.send({busy:true});app.send({voice:1});assert.equal(app.frames.length,n);
 app.send({locked:false});app.send(point);assert.equal(app.frames.filter(m=>m.busy).length,3);
 app.send({settings:{audio:false}});app.send({voice:1});assert.equal(app.frames.at(-1).voice,-1);
 app.send({settings:{audio:true,volume:0}});app.send({voice:0});assert.equal(app.frames.at(-1).voice,-1);
 app.send({settings:{volume:.8,off:['meow']}});
 const before=app.frames.length;app.send({voice:1});assert.equal(app.frames.length,before);
 app.send({voice:1,preview:true});assert(app.frames.at(-1).preview);
 app.send({inside:true});const count=app.sent.length;app.send({voice:0});assert.equal(app.sent.length,count);
 app.send({voice:1,preview:true});assert.equal(app.sent.at(-1),'sync:{"voice":1,"preview":true}');
 app.send({settings:{audio:false,off:[]}});app.send({voice:1});assert.equal(app.sent.at(-1),'sync:{"voice":-1}');
 let incoming;const log=[];
 const c={catHost:{send(){},receive:f=>incoming=f},muciBusy:b=>log.push(b),muciStop:()=>log.push('stop'),
   sound:{set(){}},muciMeow:(v,p)=>log.push([v,p])};
 load('desktop-client',c);incoming({busy:true});incoming({stop:true});incoming({voice:1,preview:true});incoming({voice:-1});
 assert.deepEqual(log,[true,false,'stop',[1,true],[-1,false]]);
 c.document={documentElement:{style:{}}};
 c.desktopOptions=cfg=>log.push(cfg.mark);c.input=()=>log.push('move');
 incoming({state:{mark:'paw'}});incoming({controls:true});
 assert.equal(c.document.documentElement.style.visibility,'hidden');
 incoming({input:[10,10]});assert.equal(log.at(-1),'system');
 incoming({controls:false});assert.equal(log.at(-1),'paw');
 assert.equal(c.document.documentElement.style.visibility,'');
 console.log('PASS Windows busy cursor transitions, monitor change, lock, preview and independent mute/voice');
}
function resume(){
 const app=run({resume:{paused:true,locked:true,toy:true}});
 const point=(x,a='')=>app.send({point:[x,18,a,0,0]});
 app.send({locked:false});point(8);assert.equal(app.frames.length,0);
 app.send({command:'pause'});point(8);assert.ok(app.frames.at(-1).toy);
 app.send({voice:-1});assert.equal(app.frames.at(-1).voice,-1);
 app.send({inside:true});app.send({voice:-1});assert.equal(app.sent.at(-1),'sync:{"voice":-1}');
 app.send({inside:false});point(6);
 app.c.muciToyHit=()=> 'tail';point(6,'left');point(20);assert.equal(app.frames.at(-1).input[2],'dragTail');
 app.send({cancel:true});assert.equal(app.frames.at(-1).input[2],'cancel');
 point(21,'up');assert.equal(app.frames.at(-1).input[2],'');
 point(6,'left');point(15);app.send({settings:{coat:'black'}});
 assert.equal(app.frames.filter(f=>f.input?.[2]==='cancel').length,2);
 console.log('PASS Windows session restore, silent animation routing and gesture cancellation');
}
function dragSwitch(){
 const app=run(),press=(x,a='')=>app.send({point:[x,3,a,0,0]}),toggle=on=>app.send({settings:{action:{id:'drag',on}}});
 const actions=()=>app.frames.map(m=>m.input?.[2]).filter(Boolean);
 // The first sync can open a native tab, so it must contain settings too.
 const first=JSON.parse(app.sent.find(m=>m.startsWith('sync:')).slice(5));
 assert(first.requestPreviewDpr&&first.state&&first.animals);
 toggle(false);press(10,'left');toggle(true);press(20);press(30,'up');
 press(40,'left');toggle(false);toggle(true);press(60);press(60,'up');
 assert.deepEqual(actions(),['left','left']);
 press(10,'left');press(17);toggle(false);toggle(true);press(24);press(24,'up');
 assert.deepEqual(actions().slice(-3),['left','hold','cancel']);
 press(50,'left');press(56);press(56,'up');
 assert.deepEqual(actions().slice(-3),['left','hold','release']);
 app.send({command:'toy'});app.c.muciToyHit=()=> 'tail';
 press(15,'left');toggle(false);press(22);toggle(true);press(22,'up');
 assert.deepEqual(actions().slice(-2),['dragTail','drop']);
 for(const end of [{cancel:true},{point:[24,10,'up',0,0]}]){
   const test=run();
   test.send({settings:{avoidText:true}});
   test.send({point:[10,10,'left',0,0]});test.send({point:[24,10,'',0,0]});
   test.send({textCursor:true});assert.equal(test.frames.at(-1).textCursor,false);
   test.send(end);test.send({point:[28,10,'',0,0]});
   assert.equal(test.frames.filter(m=>'textCursor' in m).at(-1).textCursor,true);
 }
 const cross=run();
 cross.send({point:[60,70,'left',0,0]});cross.send({point:[68,70,'',0,0]});
 cross.send({point:[1,70,'',0,0],screen:1,viewport:{width:800,height:600,dpr:2}});
 cross.send({point:[25,70,'',0,0]});cross.send({point:[25,70,'up',0,0]});
 assert.deepEqual(cross.frames.map(m=>m.stop?'stop':m.input?.[2]).filter(Boolean),['left','hold','stop']);
 const locked=run({resume:{locked:true,inside:true}});
 locked.send({locked:false});locked.send({point:[5,5,'',0,0]});
 assert.equal(locked.frames.at(-1).input[0],5);
 console.log('PASS first state sync, locked resume and mid-press drag switches with independent toy grip');
}
function studio(){
 let incoming,childMessage,resize,dpiChanged;
 const elements=new Map(),out=[],commands=[],modes=['near','chase'].map(value=>({value,setAttribute(_,v){this.active=v}})),marks=['system','paw','dot'].map(value=>({value,setAttribute(){}}));
 const element=()=>({classList:{toggle(){}},append(){},replaceChildren(){},value:'1',previousElementSibling:{},
   replaceWith(frame){elements.set(frame.id,frame)},contentWindow:{postMessage:m=>out.push(m)}});
 function get(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)}
 const child=()=>get('scene').contentWindow;
 const c={document:{getElementById:get,createElement:element,querySelectorAll:s=>s==='#mark button'?marks:s==='#followMode button'?modes:[],body:{dataset:{}}},
   matchMedia:()=>({addEventListener:(name,fn)=>{if(name==='change')dpiChanged=fn},removeEventListener(){}}),
   Option:function(){},catHost:{send:(k,v)=>commands.push([k,v]),receive:f=>incoming=f},addEventListener:(k,f)=>{if(k==='message')childMessage=f;else if(k==='resize')resize=f}};
 load('studio',c);
 const route=()=>get('scene').src.slice('scene.html'.length).split('#')[0];
 const panel=(data,r=route())=>childMessage({source:get('inspector').contentWindow,data:{route:r,...data}});
 const loaded=r=>{childMessage({source:child(),data:{loaded:'play',route:r}});panel({loaded:'classic'},r)};
 incoming({page:'sheet'});
 incoming({state:config.clean({},animals),animals,saveIssue:'warn',oldLogin:true});
 assert(get('login').checked&&get('login').previousElementSibling.textContent.includes('其他目录'));
 assert.equal(get('login').disabled,true);
 incoming({state:config.clean({},animals),animals,saveIssue:'warn',loginConflict:true});
 assert(get('login').disabled&&get('login').previousElementSibling.textContent.includes('其他程序'));
 incoming({state:config.clean({},animals),animals,saveIssue:'warn',loginFailed:true});
 assert(!get('login').disabled&&get('login').previousElementSibling.textContent.includes('失败'));
 assert.equal(c.document.body.dataset.page,'play');assert.equal(c.document.body.dataset.closeup,'true');
 assert(!get('saveWarning').hidden);assert(get('forward').disabled&&get('reset').disabled);
 assert(get('markControls').hidden&&modes[0].active&&!modes[1].active);
 assert(!elements.has('stripes')&&!elements.has('pets')&&!elements.has('coat'));
 modes[1].onclick();marks[1].onclick();
 incoming({state:config.clean({mark:'paw',chase:true},animals),animals});
 assert(!modes[0].active&&modes[1].active);
 get('markInk').onchange({target:{value:'#1c7fc4'}});modes[0].onclick();
 assert.deepEqual(JSON.parse(JSON.stringify(commands.slice(-4))),[
   ['settings',{chase:true}],['settings',{mark:'paw'}],
   ['settings',{ink:{paw:'#1c7fc4'}}],['settings',{chase:false}]]);
 assert(commands.every(([k,v])=>(k+':'+JSON.stringify(v)).length<400));
 incoming({state:config.clean({coat:'dog-red',mark:'dot'},animals),animals});
 assert(!get('markControls').hidden);
 c.devicePixelRatio=1.25;
 for(const id of ['markLight','markDark'])Object.assign(get(id),{style:{},parentElement:{getBoundingClientRect:()=>({left:.5,top:1.5,width:160,height:74})}});
 incoming({page:'settings'});assert.deepEqual(commands.at(-1),['markPreview',1.25]);
 const image=d=>({key:JSON.stringify(['dog-red',.64,'dot',null,d]),png:'data:image/png;base64,AA=='});
 incoming({markPreview:image(1.25)});
 assert(!get('markPreview').hidden);
 for(const id of ['markLight','markDark']){
   const node=get(id);assert.equal(node.src,image().png);assert.equal(node.style.width,'40.8px');
   assert.equal(Number.isInteger((parseFloat(node.style.left)+.5)*1.25),true);
 }
 c.devicePixelRatio=2;dpiChanged();assert.deepEqual(commands.at(-1),['markPreview',2]);
 const alreadyRequested=commands.length;resize();assert.equal(commands.length,alreadyRequested);
 incoming({markPreview:image(1.25)});assert(get('markPreview').hidden);
 incoming({markPreview:image(2)});assert.equal(get('markDark').style.width,'40.5px');
 incoming({requestPreviewDpr:true});assert.deepEqual(commands.at(-1),['markPreview',2]);
 incoming({page:'sheet'});assert.deepEqual(commands.at(-1),['markPreview',0]);
 const old=route();incoming({page:'play'});
 const reply=data=>childMessage({source:child(),data:{route:route(),...data}});
 reply({loaded:'play'});
 assert(!elements.has('tricks')&&!elements.has('demos')&&!elements.has('export'));
 assert(get('mockVolume').disabled);
 assert.equal(Number(get('mockVolume').value),50);
 assert.equal(get('mockValue').textContent,'50%');
 assert.equal(config.defaults.volume,.5);
 assert.equal(config.clean({volume:.65},animals).volume,.65);
 const locks=Array(16).fill(true);locks[1]=locks[2]=false;
 reply({disabledDemos:locks});
 assert(get('mockVolume').disabled);
 const prior=out.length;get('mockVolume').oninput({target:{value:21}});assert.equal(out.length,prior);
 reply({disabledDemos:Array(16).fill(false)});
 assert(!get('mockVolume').disabled);
 incoming({page:'sheet'});loaded(old);
 assert(get('forward').disabled);loaded(route());assert(!get('forward').disabled&&!get('reset').disabled);
 get('forward').onclick();get('reset').onclick();
 assert.equal(Number(get('mockVolume').value),50);assert.equal(get('mockValue').textContent,'50%');
 assert.equal(out.filter(f=>f.step===1).length,1);assert.equal(out.filter(f=>f.reset).length,1);assert(!out.some(f=>f.export));
 childMessage({source:child(),data:{sceneFailed:true,route:old}});assert(!get('reset').disabled);
 const failed=route(),stale=child();
 childMessage({source:stale,data:{sceneFailed:true,route:failed}});assert(get('reset').disabled);
 assert.notEqual(child(),stale);
 childMessage({source:stale,data:{loaded:'sheet',route:failed}});assert(get('reset').disabled);
 incoming({page:'sheet'});assert.notEqual(route(),failed);
 loaded(route());assert(!get('reset').disabled);
 childMessage({source:stale,data:{sceneFailed:true,route:route()}});assert(!get('reset').disabled);
 const reduced={...config.clean({},animals),reduced:true};
 incoming({state:reduced,animals});
 assert.equal(get('toggle').textContent,'播放');assert.equal(out.at(-3).active,false);
 get('toggle').onclick();assert.equal(out.at(-1).active,true);
 incoming({state:reduced,animals});assert.equal(get('toggle').textContent,'暂停');
 panel({select:2});assert.equal(out.at(-1).active,true);assert.equal(out.at(-1).index,2);
 incoming({page:'settings'});incoming({page:'sheet'});loaded(route());
 assert.equal(out.at(-1).active,false);
 console.log('PASS Windows scene load barrier, stale page rejection, volume gating, no demo menu or export, reset and stepping');
}
function audioOwner(){
 const posts=[],events={},audio=[],timers=new Map();
 let id=0;
 let foreground=true,enabled=true;
 const parent={postMessage:m=>posts.push(m),document:{hasFocus:()=>foreground}};
 const hover={};let cancels=0,capture;
 const c={location:{hash:'#play',search:'?mode=play&nav=3'},parent,performance:{now:()=>1000},
   cat:{},muciDemoEnabled:()=>enabled,CatClips:{names:['idle'],clips:{idle:{}}},innerWidth:800,innerHeight:600,
   document:{body:{style:{},setPointerCapture(v){capture=v},hasPointerCapture(v){return v===capture},releasePointerCapture(){capture=null},addEventListener(k,f){hover[k]=f}}},addEventListener:(k,f)=>events[k]=f,
   setTimeout:f=>{timers.set(++id,f);return id},clearTimeout:i=>timers.delete(i),
   muciPlay:{configure(){},place(){},audioFocus:v=>audio.push(v),cancel(){cancels++},down(){},trigger(){}}};
 load('scene',c);
 const send=data=>events.message({source:parent,data});
 send({state:{coat:'black',scale:.64}});
 assert.deepEqual([...posts.at(-1).disabledDemos],[false]);
 enabled=false;send({trigger:0});send({simulate:1});assert.equal(timers.size,0);assert.equal(audio.length,0);
 enabled=true;send({trigger:0});send({trigger:0});
 assert.equal(timers.size,1);send({deactivate:true});assert.equal(timers.size,0);
 assert.deepEqual(audio,[true,false]);assert.deepEqual(posts.filter(m=>'inside'in m).map(m=>m.inside),[true,false]);
 foreground=false;
 hover.pointerenter();events.pointermove({clientX:10,clientY:12});events.wheel({});
 assert.deepEqual(audio,[true,false]);foreground=true;
 send({trigger:0});events.blur();assert.equal(timers.size,0);
 assert.deepEqual(audio,[true,false,true,false]);
 c.yarn=null;
 events.pointerdown({button:0,pointerId:1,clientX:100,clientY:120});
 const previous=cancels;capture=null;events.lostpointercapture({pointerId:1});assert.equal(cancels,previous+1);
 events.lostpointercapture({pointerId:1});assert.equal(cancels,previous+1);
 assert.equal(audio.at(-1),false);
 assert(posts.every(m=>m.route===c.location.search));
 console.log('PASS Windows exclusive demo audio ownership and teardown on focus loss');
}
function missingScript(){
 for(const main of [true,false])for(const source of ['resource','exception','status']){
   const posts=[];let handler;
   const c={console:{error(){}},chrome:{webview:{postMessage:m=>posts.push(m)}},location:{search:'?mode=play&nav=7'},
     parent:{postMessage:m=>posts.push(m)},addEventListener:(name,f,capture)=>{assert.equal(name,'error');assert(capture);handler=f}};
   c.window=c;c.top=main?c:c.parent;
   vm.runInNewContext(script('runtime'),c);
   handler({target:{tagName:'IMG'}});assert.equal(posts.length,0);
   if(source==='resource')handler({target:{tagName:'SCRIPT'}});
   if(source==='exception')handler({error:new Error('script exception')});
   if(source==='status')c.webkit.messageHandlers.status.postMessage('error:script');
   assert.equal(posts.length,1);
   handler({error:new Error('same script exception')});
   c.webkit.messageHandlers.status.postMessage('error:already seen');
   assert.equal(posts.length,1);
   if(main)assert.equal(posts[0],'rendererFailed');
   else assert.deepEqual({...posts[0]},{route:c.location.search,sceneFailed:true});
 }
 console.log('PASS Windows missing script and exception recovery reports once per host or scene');
}
// Combined Mac and Windows desktop, gallery and playground contracts.
async function combined(){
 let failed=0;
 async function check(name,test){
   try{await test();console.log('PASS',name)}
   catch(err){failed++;console.error('FAIL',name,err.message)}
 }
 await check('Windows screen dimensions reach the first input, even after a stop',()=>{
   const app=run(),seen=[];
   Object.assign(app.c,{muciStop(){app.c.muciExpectedViewport=null},muciText(){},muciBusy(){},sound:{set(){}},desktopOptions(){},
     input(){seen.push(app.c.muciExpectedViewport)}});
   load('desktop-client',app.c);
   for(let i=0;i<20;i++){
     const viewport=i%2?{width:1280,height:720,dpr:1.5}:{width:1536,height:864,dpr:1.25};
     app.send({screen:1,viewport,point:[22,14,'',0,0]});
     assert.deepEqual(seen.at(-1),viewport);
   }
 });
 await check('Windows preserves simultaneous threshold and scroll, right, middle commands',()=>{
   for(const extra of ['scroll','right','both'])for(const hit of [null,'body','tail']){
     const list=[],p=config.tracker((pt,...args)=>list.push(args),()=>hit);
     p.step({x:0,y:0},'left',0,0,4);
     p.step({x:6,y:0},extra,11,-23,104);
     p.step({x:6,y:0},'up',0,0,121);
     assert.deepEqual(list.slice(1),[[hit?(hit==='body'?'drag':'dragTail'):'hold',0,0],[extra,11,-23],[hit?'drop':'release',0,0]]);
   }
   const app=run();
   app.send({settings:{action:{id:'drag',on:false}}});
   app.send({point:[10,10,'left',0,0]});app.send({point:[15,10,'',0,0]});app.send({point:[15,10,'up',0,0]});
   assert.deepEqual(app.frames.map(v=>v.input?.[2]).filter(Boolean),['left']);
 });
 function scene(page,model){
   let now=0,tickId=0,capture=null;
   const events={},posts=[],draws=[],visible=[],timers=new Map(),parent={postMessage:m=>posts.push(m)};
   const c={location:{hash:'#'+page},parent,performance:{now:()=>now},cat:{},yarn:null,
    document:{body:{style:{},addEventListener(){},setPointerCapture:id=>capture=id,releasePointerCapture:()=>capture=null,hasPointerCapture:id=>capture===id}},
    muciDemoEnabled:()=>true,CatClips:model??{names:['idle'],clips:{idle:{duration:2.3,frames:32}}},innerWidth:1024,innerHeight:640,
    muciSheet:s=>draws.push(s),muciPlay:{configure(){},place(){},visible:v=>visible.push(v),down(){},cancel(){},audioFocus(){},trigger(){},meow(){}},
    addEventListener:(k,f)=>events[k]=f,setInterval:f=>{timers.set(++tickId,f);return tickId},
    clearInterval:id=>timers.delete(id),clearTimeout(){},setTimeout:()=>1};
   load('scene',c);
   const send=data=>events.message({source:parent,data});
   send({state:{coat:'black',scale:.64},active:true});
   return {events,posts,draws,send,visible,timers,captured:()=>capture,advance:ms=>{now+=ms}};
 }
 await check('Windows hidden playground and joints suspend, repeated restore does not restart twice',()=>{
   for(const page of ['play','joints']){
     const s=scene(page);
     for(let i=0;i<20;i++){
       s.send({blocked:true});s.send({blocked:true});
       assert.equal(s.visible.at(-1),false);
       s.send({blocked:false});s.send({blocked:false});
       assert.equal(s.visible.at(-1),true);
     }
     assert.equal(s.visible.length,40);
   }
 });
 await check('Windows gallery clock and progress stop on hide and resume without drift',()=>{
   const s=scene('sheet');
   for(let i=0;i<20;i++){
     s.advance(1000);s.send({blocked:true});assert.equal(s.draws.at(-1),null);assert.equal(s.timers.size,0);
     const n=s.draws.length;s.events.resize();assert.equal(s.draws.length,n);
     s.advance(5000);s.send({blocked:false});assert.equal(s.draws.at(-1).elapsed,i+1);
     assert.equal(s.timers.size,1);
   }
 });
 await check('Windows grid crosses 4s without resetting other clips and includes detail endpoint',()=>{
   const s=scene('sheet'),elapsed=()=>s.draws.at(-1).elapsed;
   s.advance(8250);s.send({active:false});assert.equal(s.timers.size,0);
   s.send({step:1});assert.equal(s.timers.size,0);
   assert(Math.abs(s.posts.at(-1).progress-(496/60%4)/4)<1e-8);
   assert.equal(elapsed(),496/60);
   s.send({step:-1});assert.equal(elapsed(),8.25);
   s.send({time:1});assert.equal(elapsed(),239/60);
   s.send({step:1});assert.equal(elapsed(),4);
   s.send({index:-1});s.send({step:-1});assert.equal(elapsed(),239/60);
   s.send({index:0});s.send({time:1});assert.equal(elapsed(),31*2.3/32);
   s.send({step:1});assert.equal(elapsed(),0);
   s.send({step:-1});assert.equal(elapsed(),31*2.3/32);
 });
 await check('Windows detail timeline: 446 frame positions, eight 0.6s holds, loop and grid controls',()=>{
   const clips=require('../Vendor/Original/lib/clips.js');
   const s=scene('sheet',clips),elapsed=()=>s.draws.at(-1).elapsed;
   const progress=()=>{for(const f of s.timers.values())f();return s.posts.at(-1).progress};
   let frames=0,holds=0;
   for(const [index,name] of clips.names.entries()){
     const {duration:d,frames:n,loop}=clips.clips[name],divisor=loop?n:n-1;
     s.send({index,active:false});
     assert.equal(s.draws.at(-1).endHold,loop?0:.6);
     for(let f=0;f<n;f++){
       assert(Math.abs(elapsed()-d*f/divisor)<1e-8,name);
       s.send({step:1});frames++;
     }
     assert.equal(elapsed(),0);
     s.send({time:1});assert(Math.abs(elapsed()-(n-1)*d/divisor)<1e-8);
     if(!loop){
       holds++;assert.equal(elapsed(),d);assert.equal(progress(),1);
       s.send({time:0.59/divisor});assert(Math.abs(elapsed()-d/divisor)<1e-8);
       s.send({index,active:true});s.advance(d*1000+599);assert.equal(progress(),1);
       s.send({rate:1});assert(Math.abs(elapsed()-(d+.599))<1e-8);
       s.advance(1);assert(progress()<1e-8);
       s.advance(d*1000+300);s.send({active:false});
       const frozen=elapsed();assert(Math.abs(frozen-(2*d+.9))<1e-8);
       s.advance(800);assert.equal(progress(),1);s.send({active:true});
       s.advance(299);assert.equal(progress(),1);s.advance(2);assert(progress()<.01);
       s.send({active:false,time:1});s.send({step:1});assert.equal(elapsed(),0);
     }
   }
   assert.equal(holds,8);assert.equal(frames,446);
   s.send({index:-1});assert.equal(s.draws.at(-1).endHold,0);
 });
 await check('Windows gallery ignores gaps and outside clicks, accepts all 16 tile centres',()=>{
   const s=scene('sheet'),click=(x,y)=>s.events.click({clientX:x,clientY:y});
   for(const [x,y] of [[254,50],[20,157],[-1,20],[1030,4],[20,700],[0,0]])click(x,y);
   for(let i=0;i<16;i++)click(128+256*(i%4),80+160*Math.floor(i/4));
   assert.deepEqual(s.posts.filter(v=>'select'in v).map(v=>v.select),Array.from({length:16},(_,i)=>i));
 });
 await check('Windows demo and reset release existing pointer capture',()=>{
   const s=scene('play');
   for(const cmd of [{trigger:0},{simulate:1},{reset:true}]){
     s.events.pointerdown({pointerId:9,button:0,clientX:35,clientY:30});
     assert.equal(s.captured(),9);
     s.send(cmd);assert.equal(s.captured(),null);
   }
 });
 await check('Windows cancelled background fetch does not page or take over a fresh manual check',async()=>{
   let finish;
   const app=run({network:n=>n===1?new Promise(resolve=>finish=resolve):{ok:true,json:async()=>[current]}});
   app.auto();app.send({settings:{updates:false}});
   await app.manual();
   assert.deepEqual(app.results(),['current']);
   finish({ok:true,headers:{get:()=> 'rel="next"'},json:async()=>[next]});await tick();
   assert.equal(app.calls(),2);assert.deepEqual(app.results(),['current']);
 });
 if(failed)throw Error(failed+' combined Windows checks failed');
}
(async()=>{await combined();if(process.argv.includes('--integration-only'))return;await updates();preview();motionPreference();recoveredSettings();missingScript();preferences();preferencesFromReference();busyAndVoice();resume();dragSwitch();studio();audioOwner()})().catch(e=>{console.error(e);process.exitCode=1});
