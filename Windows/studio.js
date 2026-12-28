'use strict';
const $=id=>document.getElementById(id),send=window.catHost.send;
let scene=$('scene'),blocked=false,pendingPage;
const names=['站立','走路','奔跑','坐下','加载','趴下','睡觉','醒来','左爪','右爪','双爪','转晕摔倒','呼噜转身','拉伸','喵叫','翻滚'];
let state,animals,page='',ready=false,index=-1,active=true,sceneGeneration=0,route='',loadTimer;
const save=patch=>send('settings',patch);
let inspector=$('inspector'),inspectorReady=false,panelFailed=false,closeUp=false,showSide=true;
let inScene=false,inInspector=false,ownsPointer,playStatus='站立';
let overControls=false;
function controlHover(value){
 if(value===overControls)return;
 overControls=value;
 send('controls',value);
}
// The studio owns its controls, including the header and settings. The
// desktop sound channel is still available for explicit preview clicks.
document.body.addEventListener?.('pointerenter',()=>controlHover(true));
document.body.addEventListener?.('pointermove',()=>controlHover(true));
document.body.addEventListener?.('pointerleave',()=>controlHover(false));
window.addEventListener('focus',()=>{if(document.body.matches?.(':hover'))controlHover(true)});
window.addEventListener('blur',()=>controlHover(false));
function message(data){
 if(ready)scene.contentWindow.postMessage(closeUp?{...data,blocked:true}:data,'*');
}
function panelMessage(data){
 if(inspectorReady)inspector.contentWindow.postMessage(data,'*');
}
function ownership(){
 const active=!blocked&&(inInspector||(!closeUp&&inScene));
 if(active!==ownsPointer){ownsPointer=active;send('inside',active)}
}
function layoutPlayground(){
 document.body.dataset.closeup=String(closeUp);
 document.body.dataset.side=String(showSide);
 $('showInspector').textContent=showSide?'收起选项':'展开选项';
 $('closeup').textContent=closeUp?'返回桌面':'宠物特写';
 if(page==='play'&&!panelFailed)$('status').textContent=closeUp?'宠物特写':playStatus;
 $('hint').textContent=closeUp?'移动指针对视，点地面伸爪，悬停卡片预览动作':'移动指针、双指滚动，或按住左键拖动毛线球';
 if(closeUp)inScene=false;
 if(!showSide&&!closeUp)inInspector=false;
 ownership();
 message({blocked});
 panelMessage({layout:{closeUp,showSide}});
}
$('closeup').onclick=()=>{if(page==='play'&&inspectorReady){closeUp=!closeUp;layoutPlayground()}};
$('showInspector').onclick=()=>{if(page==='play'){showSide=!showSide;layoutPlayground()}};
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
 if(!state||(page===next&&(ready||next==='settings')&&(next!=='play'||inspectorReady)))return;
 if(window.chrome?.webview){chrome.webview.postMessage('pcm:0:');chrome.webview.postMessage('pcm:1:')}
 inScene=inInspector=closeUp=panelFailed=inspectorReady=false;
 $('closeup').disabled=true;
 sceneReady(false);page=next;document.body.dataset.page=page;
 layoutPlayground();
 panelScale();
 document.querySelectorAll('[data-tab]').forEach(b=>{
  b.classList.toggle('on',b.dataset.tab===page);
  b.setAttribute('aria-pressed',b.dataset.tab===page);
 });
 index=-1;setPlay(page!=='sheet'||!state.reduced);
 $('status').textContent=playStatus='站立';
 if(page!=='play')$('hint').textContent=page==='sheet'?'点击动作放大，使用时间轴逐帧查看':'移动指针观察落爪和跟随轨迹';
 if(page==='sheet')drawGrid();
 route='?mode='+page+'&nav='+(++sceneGeneration);
 // A navigation on the same iframe keeps its WindowProxy. Replace it so
 // queued hover/audio messages from the previous page lose their identity.
 const nextFrame=document.createElement('iframe');
 nextFrame.id='scene';nextFrame.title=scene.title;
 if(page!=='settings')nextFrame.src='scene.html'+route+'#'+page;
 scene.replaceWith(nextFrame);scene=nextFrame;
 const panel=document.createElement('iframe');
 panel.id='inspector';panel.title=inspector.title;
 if(page==='play')panel.src='scene.html'+route+'#classic';
 inspector.replaceWith(panel);inspector=panel;
 window.clearTimeout?.(loadTimer);
 if(page!=='settings')loadTimer=window.setTimeout?.(()=>{
   if(!ready||(page==='play'&&!inspectorReady)){
     panelFailed=true;$('status').textContent='加载失败，请重新点击当前页签';
   }
 },10000);
}
// Keep every slider's fill in sync for pointer, keyboard and host updates.
function fillTrack(input,value){
 const lo=Number(input.min),hi=Number(input.max);
 if(hi>lo)input.style?.setProperty('--progress',((value-lo)*100/(hi-lo))+'%');
}
const controls=[];
function option(group,key,title,range){
 const label=document.createElement(range?'div':'label'),name=document.createElement('span'),input=document.createElement('input');
 const out=document.createElement(key==='size'?'button':'output');
 name.textContent=title;label.append(name,input);input.type=range?'range':'checkbox';input.id='option-'+key;
 if(range){
  [input.min,input.max,input.step]=range;
  label.className='slider';label.append(out);
  name.id='name-'+key;input.setAttribute?.('aria-labelledby',name.id);
  if(key==='size'){out.title='恢复到 100%';out.onclick=()=>save({size:48})}
 }else label.className='check';
 let dragging=false;
 const show=value=>{
  fillTrack(input,value);
  out.textContent=key==='volume'?Math.round(value*100)+'%':key==='size'?Math.round(value*100/48)+'%':
   (range[3]==='×'?Number(value).toFixed(key==='rest'?1:2):value)+range[3];
  input.setAttribute?.('aria-valuetext',out.textContent);
 };
 input.oninput=()=>{
  if(range){dragging=true;show(+input.value)}
  save({[key]:range?+input.value:input.checked});
 };
 input.onchange=input.onblur=()=>{dragging=false};
 controls.push(()=>{
  if(range){if(!dragging){input.value=state[key];show(state[key])}}
  else input.checked=state[key];
  if(key==='rest'||key==='dragBall')input.disabled=state.off.includes(key==='rest'?'rest':'drag');
 });
 $(group).append(label);
}
option('follow','size','宠物大小',[30,105,.5,'%']);option('follow','distance','跟随距离',[0,60,1,' px']);option('follow','speed','跟随速度',[.5,2,.05,'×']);
option('follow','sensitivity','摇晃灵敏度',[.65,1.7,.05,'×']);
option('rest','rest','休息时间',[.5,4,.1,'×']);option('rest','fullRoll','始终完整翻滚');option('rest','debug','显示点击点与落爪十字');
option('drag','dragBall','普通拖动时带出临时毛线球');
document.querySelectorAll('#followMode button').forEach(b=>b.onclick=()=>save({chase:b.value==='chase'}));
option('audio','audio','启用音效');option('audio','volume','音效音量',[0,1,.01,'']);option('desk','updates','每天自动检查更新');
for(const [id,title] of Object.entries({
 click:'点击时挥爪',drag:'长按或拖动时抓握、拉伸',scroll:'滚动时翻滚',shake:'快速摇晃时转晕摔倒',purr:'轻轻抚摸时呼噜转身',rest:'静止时坐下、趴下和睡觉',meow:'音量变化时叫一声'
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
document.querySelectorAll('#mark button').forEach(button=>button.onclick=()=>save({mark:button.value}));
function markInk(ink){if(state.mark!=='system')save({ink:{[state.mark]:ink}})}
$('markInk').onchange=e=>markInk(e.target.value);
$('markReset').onclick=()=>markInk(null);
function styleControls(m){
 const {mark,ink,off}=state;
 document.querySelectorAll('#followMode button').forEach(b=>b.setAttribute('aria-pressed',state.chase===(b.value==='chase')));
 $('enableAll').disabled=!off.length;
 document.querySelectorAll('#mark button').forEach(b=>b.setAttribute('aria-pressed',b.value===mark));
 $('markControls').hidden=mark==='system';
 $('markInk').disabled=mark==='system';
 if(!imageKey||imageKey!==expectedMark()){$('markPreview').hidden=true;imageKey=''}
 else placeMarks();
 $('markInk').value=ink[mark]||m.fur||'#2b2b2e';
 $('markReset').disabled=mark==='system'||!ink[mark];
 $('markLabel').textContent='标记颜色';
}
function update(m){
 const old=state;state=m.state;animals=m.animals;
 // A system request for less motion pauses the viewer. Explicit Play still
 // works, and unrelated settings messages must not restart the animation.
 if(page==='sheet'&&state.reduced&&!old?.reduced)setPlay(false);
 $('saveWarning').hidden=!m.saveIssue;
 $('saveIssue').textContent=m.saveIssue||'';
 for(const render of controls)render();
 styleControls(m);
 $('pause').textContent=state.paused?'▶':'Ⅱ';
 $('pause').title=state.paused?'继续桌面互动':'暂停桌面互动';
 $('pause').setAttribute?.('aria-label',$('pause').title);
 $('purrPreview').disabled=$('voicePreview').disabled=!state.audio||!state.volume||state.paused;
 $('login').checked=m.login||m.oldLogin;
 $('login').disabled=!!(m.oldLogin||m.loginConflict);
 $('login').previousElementSibling.textContent=m.loginFailed?'登录项读写失败，请检查权限后重试':
   m.loginConflict?'登录项名称已被其他程序使用，已保留原设置':
   m.oldLogin?'其他目录的 Cat 已设置登录启动，请先在原版本中关闭':'登录时自动启动';
 $('volumeState').textContent=state.off.includes('meow')?'已关闭音量键反应，仍可手动试听。':
   !m.volumeOK?'未连接音量通知。可在试玩场模拟音量变化。':
   !state.audio||!state.volume?'系统音量变化时只做动作，不发声。':'系统音量变化时触发叫声。';
 $('mouseState').textContent=m.mouse?'桌面层穿透点击。':'全局鼠标事件不可用，桌面仍可跟随指针。';
 message({state,blocked});panelMessage({state,blocked});
}
catHost.receive(m=>{
 if(m.requestPreviewDpr&&panelDpr)send('markPreview',panelDpr);
 if(m.markPreview)showMark(m.markPreview);
 if(m.deactivate||m.blocked)controlHover(false);
 if((m.deactivate||m.cancel)&&(inScene||inInspector)){
   inScene=inInspector=false;ownership();
 }
 if('blocked'in m){
   blocked=m.blocked;
   if(blocked){inScene=inInspector=false;ownership()}
   message({blocked});panelMessage({blocked});
 }
 if(m.state)update(m);
 if(m.page)pendingPage=m.page;
 if(state&&pendingPage){const next=pendingPage;pendingPage=undefined;changePage(next)}
 if(m.deactivate||m.cancel||('voice'in m&&!blocked))message(m);
});
window.addEventListener('message',e=>{
 if(page==='settings')return;
 const m=e.data;
 if(!route||!m||m.route!==route)return;
 // Both live frames share a navigation number. Only the inspector
 // may edit preferences. Only the playground can send sound or status.
 if(page==='play'&&e.source===inspector.contentWindow){
  if(m.loaded==='classic'){
   inspectorReady=true;$('closeup').disabled=false;
   if(ready){panelFailed=false;window.clearTimeout?.(loadTimer)}
   panelMessage({state,animals,blocked,layout:{closeUp,showSide}});
  }else if(m.sceneFailed){
   panelFailed=true;inspectorReady=false;$('closeup').disabled=true;
   inInspector=closeUp=false;layoutPlayground();
   $('status').textContent='宠物选项加载失败，请重新点击试玩场';
  }else if(inspectorReady&&!blocked&&(showSide||closeUp)){
   if(m.edit)save(m.edit);
   if('inside'in m){inInspector=m.inside;ownership()}
  }
  return;
 }
 if(e.source!==scene.contentWindow)return;
 if(m.loaded && m.loaded===page && m.route===route){
  if(page!=='play'||inspectorReady){panelFailed=false;window.clearTimeout?.(loadTimer)}
  sceneReady(true);message({state,animals,blocked,index,active,direction:$('direction').selectedIndex,rate:+$('rate').value,bone:$('bone').checked});
  return;
 }
 if(m.sceneFailed){
   window.clearTimeout?.(loadTimer);
   // Destroy the failed browsing context too. Dropping its messages alone
   // would leave an already running Web Audio loop in the old document.
   route='';inScene=inInspector=closeUp=inspectorReady=false;sceneReady(false);layoutPlayground();
   $('closeup').disabled=true;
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
 if(typeof m.pcm==='string'&&m.pcm.startsWith('pcm:')&&((!blocked&&!closeUp)||/^pcm:[01]:$/.test(m.pcm)))window.chrome?.webview?.postMessage(m.pcm);
 if(blocked||closeUp)return;
 if(m.status?.action&&!panelFailed)$('status').textContent=playStatus=names[m.status.id]||m.status.action;
 if(page==='joints'&&typeof m.status?.below==='boolean')$('legend').classList.toggle('below',m.status.below);
 if('inside'in m){inScene=m.inside;ownership()}
 if(m.select>=0&&m.select<16){index=m.select;if(state.reduced)setPlay(false);drawGrid();message({index})}
 if(m.progress!=null){$('time').value=m.progress;fillTrack($('time'),m.progress)}
 if(m.png?.startsWith('data:image/png;base64,')){
  const a=document.createElement('a');a.href=m.png;a.download='Cat-动作图鉴.png';a.click();
 }
});
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>changePage(b.dataset.tab));
$('pause').onclick=()=>save({paused:!state.paused});
$('login').onchange=e=>send('login',e.target.checked);
$('retrySave').onclick=()=>send('retrySave');
$('check').onclick=()=>send('updates');$('exit').onclick=()=>send('quit');
let level=54;
function mock(v){
 level=v;
 $('mockVolume').value=v;
 fillTrack($('mockVolume'),v);
 $('mockValue').textContent=v+'%';
}
mock(level);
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
$('time').oninput=e=>{fillTrack(e.target,+e.target.value);setPlay(false);message({time:+e.target.value})};
for(const [i,sym] of [[1,'↝'],[2,'⇢'],[8,'↖'],[9,'↗'],[10,'↑'],[13,'↔'],[15,'↻'],[14,'♪'],[12,'♡'],[11,'◌'],[3,'↓'],[6,'☾']]){
 const b=document.createElement('button');b.innerHTML='<span>'+sym+'</span>'+names[i];b.onclick=()=>{if(!b.disabled)message({trigger:i})};tricks.push([i,b]);$('tricks').append(b);
}
sceneReady(false);
send('ready');
