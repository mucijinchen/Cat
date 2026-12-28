'use strict';
const $=id=>document.getElementById(id),send=window.catHost.send;
let scene=$('scene'),blocked=false,pendingPage;
const names=['站立','走路','奔跑','坐下','加载','趴下','睡觉','醒来','左爪','右爪','双爪','转晕摔倒','呼噜转身','拉伸','喵叫','翻滚'];
let state,animals,page='',ready=false,index=-1,active=true,sceneGeneration=0,route='',loadTimer;
const save=patch=>send('settings',patch);
function message(data){if(ready)scene.contentWindow.postMessage(data,'*')}
const tricks=[];
let disabledDemos;
function sceneReady(value){
 ready=value;
 for(const id of ['forward','back','time','export','reset','mockVolume'])$(id).disabled=!value;
 if(!ready)disabledDemos=undefined;
 $('mockVolume').disabled=!ready||!disabledDemos||disabledDemos[14];
 for(const [i,b] of tricks)b.disabled=!ready||!disabledDemos||disabledDemos[i];
}
function drawGrid(){
 $('grid').classList.toggle('detail',index>=0);
 $('grid').replaceChildren(...(index<0?names:[names[index]]).map(name=>{let item=document.createElement('div');item.textContent=name;return item}));
 $('status').textContent=index<0?'全部动作':names[index];
}
let panelDpr=0,imageKey='';
function expectedMark(){
 if(!state||state.mark==='system'||!panelDpr)return '';
 return JSON.stringify([state.coat,state.size/75,state.mark,state.ink[state.mark],panelDpr]);
}
function placeMarks(){
 if($('markPreview').hidden||!imageKey||!panelDpr)return;
 const size=2*Math.ceil(Math.max(16,25*Math.sqrt(state.size/75))*panelDpr)+1;
 for(const id of ['markLight','markDark']){
   const image=$(id),rect=image.parentElement.getBoundingClientRect();
   // Snap the image origin, not its centre. The marker bitmap is odd-sized.
   const aligned=v=>Math.round(v*panelDpr-size/2)/panelDpr;
   image.style.width=image.style.height=(size/panelDpr)+'px';
   image.style.left=aligned(rect.left+rect.width/2)-rect.left+'px';
   image.style.top=aligned(rect.top+rect.height/2)-rect.top+'px';
 }
}
function showMark(data){
 if(!data.key||data.key!==expectedMark()||!data.png?.startsWith('data:image/png;base64,'))return;
 imageKey=data.key;
 $('markLight').src=$('markDark').src=data.png;
 $('markPreview').hidden=false;placeMarks();
}
function panelScale(){
 const d=page==='settings'?(window.devicePixelRatio||1):0;
 if(panelDpr!==d){
   panelDpr=d;imageKey='';$('markPreview').hidden=true;
   send('markPreview',d);
 }else placeMarks();
}
// A change of monitor DPI without a CSS resize still needs a fresh bitmap.
let resolution;
function watchScale(){
 resolution?.removeEventListener?.('change',watchScale);
 panelScale();
 if(typeof window.matchMedia!=='function')return;
 resolution=window.matchMedia('(resolution: '+(window.devicePixelRatio||1)+'dppx)');
 resolution.addEventListener?.('change',watchScale);
}
watchScale();
window.addEventListener('resize',panelScale);
function changePage(next){
 if(!state||(page===next&&(ready||next==='settings')))return;
 if(window.chrome?.webview){chrome.webview.postMessage('pcm:0:');chrome.webview.postMessage('pcm:1:')}
 send('inside',false);sceneReady(false);page=next;document.body.dataset.page=page;
 panelScale();
 document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('on',b.dataset.tab===page));
 index=-1;setPlay(page!=='sheet'||!state.reduced);
 $('status').textContent='站立';
 $('hint').textContent=page==='sheet'?'点击动作放大，使用时间轴逐帧查看':page==='joints'?'移动指针观察落爪和跟随轨迹':'移动指针、双指滚动，或按住左键拖动毛线球';
 if(page==='sheet')drawGrid();
 route='?mode='+page+'&nav='+(++sceneGeneration);
 // A navigation on the same iframe keeps its WindowProxy. Replace it so
 // queued hover/audio messages from the previous page lose their identity.
 const nextFrame=document.createElement('iframe');
 nextFrame.id='scene';nextFrame.title=scene.title;
 if(page!=='settings')nextFrame.src='scene.html'+route+'#'+page;
 scene.replaceWith(nextFrame);scene=nextFrame;
 window.clearTimeout?.(loadTimer);
 if(page!=='settings')loadTimer=window.setTimeout?.(()=>{
   if(!ready)$('status').textContent='加载失败，请重新点击当前页签';
 },10000);
}
const controls=[];
function option(group,key,title,range){
 const label=document.createElement('label'),name=document.createElement('span'),input=document.createElement('input'),out=document.createElement('output');
 name.textContent=title;label.append(name,input);input.type=range?'range':'checkbox';
 if(range){[input.min,input.max,input.step]=range;label.append(out)}
 input.oninput=()=>save({[key]:range?+input.value:input.checked});
 controls.push(()=>{if(range){input.value=state[key];out.textContent=key==='volume'?Math.round(state[key]*100)+'%':state[key]+range[3]}else input.checked=state[key]});
 $(group).append(label);
}
option('follow','size','宠物大小',[30,105,1,' px']);option('follow','distance','跟随距离',[0,60,1,' px']);option('follow','speed','跟随速度',[.5,2,.05,'×']);
option('follow','chase','追逐模式');option('follow','sensitivity','摇晃灵敏度',[.65,1.7,.05,'×']);
option('rest','rest','休息等待',[.5,4,.1,'×']);option('rest','fullRoll','始终完整翻滚');option('rest','debug','显示落爪位置');
option('rest','dragBall','普通拖动带出临时毛线球');
option('follow','outlineBlack','黑色短毛猫浅色描边');
option('audio','audio','启用音效');option('audio','volume','音效音量',[0,1,.01,'']);option('desk','updates','每天自动检查更新');
for(const [id,title] of Object.entries({
 click:'点击挥爪',drag:'拖动抓握',scroll:'滚动翻滚',shake:'猛摇转晕',purr:'轻摇呼噜',rest:'自动休息',meow:'音量键叫声'
})){
 const label=document.createElement('label'),name=document.createElement('span'),input=document.createElement('input');
 name.textContent=title;input.type='checkbox';input.id='action-'+id;label.append(name,input);
 input.onchange=()=>save({action:{id,on:input.checked}});
 controls.push(()=>{input.checked=!state.off.includes(id)});
 $('reactions').append(label);
}
option('pointerOptions','avoidText','输入文字时让开');
option('pointerOptions','busyCursor','跟随系统忙碌光标');
$('enableAll').onclick=()=>save({off:[]});
$('mark').onchange=e=>save({mark:e.target.value});
function markInk(ink){if(state.mark!=='system')save({ink:{[state.mark]:ink}})}
$('markInk').onchange=e=>markInk(e.target.value);
$('markReset').onclick=()=>markInk(null);
function stripe(change){if(state.stripes[state.coat])save({stripes:{[state.coat]:change}})}
$('stripeOn').onchange=e=>stripe({on:e.target.checked});
$('stripeInk').onchange=e=>stripe({ink:e.target.value});
$('stripeReset').onclick=()=>stripe({ink:null});
function styleControls(m){
 const {mark,ink,off,stripes,coat}=state;
 $('enableAll').disabled=!off.length;
 $('mark').value=mark;
 $('markControls').hidden=mark==='system';
 if(!imageKey||imageKey!==expectedMark()){$('markPreview').hidden=true;imageKey=''}
 else placeMarks();
 $('markInk').value=ink[mark]||m.fur||'#2b2b2e';
 $('markReset').disabled=!ink[mark];
 $('markLabel').textContent=ink[mark]?'标记颜色':'标记随毛色';
 const row=stripes[coat];
 $('stripes').hidden=!row;
 if(row){
   $('stripeOn').checked=row.on;
   $('stripeInk').disabled=!row.on;
   $('stripeInk').value=row.ink||m.tabby||'#2b2b2e';
   $('stripeLabel').textContent=row.ink?'条纹颜色':'条纹随毛色';
   $('stripeReset').disabled=!row.on||!row.ink;
 }
}
function select(list,items){list.replaceChildren(...items.map(([name,key])=>new Option(name,key)))}
function update(m){
 const old=state;state=m.state;animals=m.animals;
 // A system request for less motion pauses the viewer. Explicit Play still
 // works, and unrelated settings messages must not restart the animation.
 if(page==='sheet'&&state.reduced&&!old?.reduced)setPlay(false);
 $('saveWarning').hidden=!m.saveIssue;
 $('saveIssue').textContent=m.saveIssue||'';
 if(!old)select($('pets'),animals.map((a,i)=>[a.name,i]));
 if(!old||old.coat!==state.coat){
   const pet=animals.findIndex(a=>a.variants.some(p=>p.id===state.coat));
   $('pets').value=pet;select($('coat'),animals[pet].variants.map(p=>[p.title,p.id]));$('coat').value=state.coat;
 }
 for(const render of controls)render();
 styleControls(m);
 $('pause').textContent=state.paused?'▶':'Ⅱ';$('pause').title=state.paused?'继续桌面互动':'暂停桌面互动';
 $('purrPreview').disabled=$('voicePreview').disabled=!state.audio||!state.volume||state.paused;
 $('login').checked=m.login||m.oldLogin;
 $('login').disabled=!!(m.oldLogin||m.loginConflict);
 $('login').previousElementSibling.textContent=m.loginFailed?'登录项读写失败，请检查权限后重试':
   m.loginConflict?'登录项名称已被其他程序使用，已保留原设置':
   m.oldLogin?'其他目录的 Cat 已设置登录启动，请先在原版本中关闭':'登录时启动';
 $('volumeState').textContent=state.off.includes('meow')?'已关闭音量键反应，仍可手动试听。':
   !m.volumeOK?'未连接音量通知。可在试玩场点击「喵叫」。':
   !state.audio||!state.volume?'系统音量变化时只做动作，不发声。':'系统音量变化时触发叫声。';
 $('mouseState').textContent=m.mouse?'桌面层穿透点击。':'全局鼠标事件不可用，桌面仍可跟随指针。';
 message({state,blocked});
}
catHost.receive(m=>{
 if(m.requestPreviewDpr&&panelDpr)send('markPreview',panelDpr);
 if(m.markPreview)showMark(m.markPreview);
 if('blocked'in m){blocked=m.blocked;message({blocked})}
 if(m.state)update(m);
 if(m.page)pendingPage=m.page;
 if(state&&pendingPage){const next=pendingPage;pendingPage=undefined;changePage(next)}
 if(m.deactivate||m.cancel||('voice'in m&&!blocked))message(m);
});
window.addEventListener('message',e=>{
 if(e.source!==scene.contentWindow||page==='settings')return;
 const m=e.data;
 if(!route||!m||m.route!==route)return;
 if(page==='classic' && m.edit && !blocked){save(m.edit);return}
 if(m.loaded && m.loaded===page && m.route===route){
  window.clearTimeout?.(loadTimer);
  sceneReady(true);message({state,animals,blocked,index,active,direction:$('direction').selectedIndex,rate:+$('rate').value,bone:$('bone').checked});
  return;
 }
 if(m.sceneFailed){
   window.clearTimeout?.(loadTimer);
   // Destroy the failed browsing context too. Dropping its messages alone
   // would leave an already running Web Audio loop in the old document.
   route='';sceneReady(false);send('inside',false);
   const blank=document.createElement('iframe');
   blank.id='scene';blank.title=scene.title;
   scene.replaceWith(blank);scene=blank;
   if(window.chrome?.webview){chrome.webview.postMessage('pcm:0:');chrome.webview.postMessage('pcm:1:')}
   $('status').textContent='动画页面出错，请重新点击当前页签';
   return;
 }
 if(!ready)return;
 if(Array.isArray(m.disabledDemos)&&m.disabledDemos.length===names.length){
   disabledDemos=m.disabledDemos;sceneReady(true);
 }
 if(typeof m.pcm==='string'&&m.pcm.startsWith('pcm:')&&(!blocked||/^pcm:[01]:$/.test(m.pcm)))chrome.webview.postMessage(m.pcm);
 if(blocked)return;
 if(m.status?.action)$('status').textContent=names[m.status.id]||m.status.action;
 if('inside'in m)send('inside',m.inside);
 if(m.select>=0&&m.select<16){index=m.select;if(state.reduced)setPlay(false);drawGrid();message({index})}
 if(m.progress!=null)$('time').value=m.progress;
 if(m.png?.startsWith('data:image/png;base64,')){
  const a=document.createElement('a');a.href=m.png;a.download='Cat-动作图鉴.png';a.click();
 }
});
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>changePage(b.dataset.tab));
$('pets').onchange=e=>{
 const {variants}=animals[e.target.value];
 const remembered=Object.values(state.last).find(id=>variants.some(p=>p.id===id));
 save({coat:remembered||variants[0].id});
};
$('coat').onchange=e=>save({coat:e.target.value});
$('pause').onclick=()=>save({paused:!state.paused});
$('login').onchange=e=>send('login',e.target.checked);
$('retrySave').onclick=()=>send('retrySave');
$('check').onclick=()=>send('updates');$('exit').onclick=()=>send('quit');
let level=54;
function mock(v){level=v;$('mockVolume').value=v;$('mockValue').textContent=v+'%'}
$('mockVolume').oninput=e=>{
 const v=Number(e.target.value);
 if(!$('mockVolume').disabled&&v!==level)message({simulate:v===0?-1:Number(v>level)});
 mock(v);
};
$('reset').onclick=()=>{mock(54);message({reset:true})};
$('defaults').onclick=()=>send('defaults');
$('purrPreview').onclick=()=>send('purr');
$('voicePreview').onclick=()=>send('voice');
$('direction').onchange=e=>message({direction:e.target.selectedIndex});
$('bone').onchange=e=>message({bone:e.target.checked});
$('rate').onchange=e=>message({rate:+e.target.value});
$('export').onclick=()=>message({export:true});
$('all').onclick=()=>{index=-1;drawGrid();message({index})};
function setPlay(v){active=v;$('toggle').textContent=active?'暂停':'播放';message({active})}
$('toggle').onclick=()=>setPlay(!active);
$('back').onclick=()=>{setPlay(false);message({step:-1})};
$('forward').onclick=()=>{setPlay(false);message({step:1})};
$('time').oninput=e=>{setPlay(false);message({time:+e.target.value})};
for(const [i,sym] of [[1,'↝'],[2,'⇢'],[8,'↖'],[9,'↗'],[10,'↑'],[13,'↔'],[15,'↻'],[14,'♪'],[12,'♡'],[11,'◌'],[3,'↓'],[6,'☾']]){
 const b=document.createElement('button');b.innerHTML='<span>'+sym+'</span>'+names[i];b.onclick=()=>{if(!b.disabled)message({trigger:i})};tricks.push([i,b]);$('tricks').append(b);
}
sceneReady(false);
send('ready');
