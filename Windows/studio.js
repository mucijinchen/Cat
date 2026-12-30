'use strict';
// Keep the host as sole owner of editing and persistence. The trusted
// same-origin inspector displays these controls in a single scroll view.
const settingsNode=document.getElementById('settings'),soundNode=document.getElementById('soundOptions');
const $=id=>document.getElementById(id)||(id==='settings'?settingsNode:settingsNode.querySelector('#'+id)||soundNode.querySelector('#'+id));
const send=window.catHost.send,followButtons=document.querySelectorAll('#followMode button'),markButtons=document.querySelectorAll('#mark button');
function mountControls(){
 const d=inspector.contentDocument;
 if(!d?.getElementById('side'))return;
 for(const [slot,options] of [['advanced',settingsNode],['soundSlot',soundNode]]){
  const host=d.getElementById(slot);
  if(!host||host.shadowRoot)continue;
  const root=host.attachShadow({mode:'open'}),style=d.createElement('style');
  style.textContent=[...document.styleSheets[0].cssRules].map(r=>r.cssText).join('\n');
  root.append(style,options);
 }
 d.getElementById('directory').onchange=e=>{
  const id=e.target.value,node=d.getElementById(id)||settingsNode.querySelector('#'+id);
  const side=d.getElementById('side');
  if(node)side.scrollTop+=node.getBoundingClientRect().top-side.getBoundingClientRect().top-42;
 };
 placeMarks();
}
let scene=$('scene'),blocked=false,pendingPage,guiding=false;
const names=['站立','走路','奔跑','坐下','加载','趴下','睡觉','醒来','左爪','右爪','双爪','转晕摔倒','呼噜转身','拉伸','喵叫','翻滚'];
let state,animals,page='',ready=false,index=-1,active=false,sceneGeneration=0,route='',loadTimer;
const save=patch=>send('settings',patch);
let inspector=$('inspector'),inspectorReady=false,panelFailed=false,showSide=false;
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
 if(ready)scene.contentWindow.postMessage(data,'*');
}
function panelMessage(data){
 if(inspectorReady)inspector.contentWindow.postMessage(data,'*');
}
function ownership(){
 const active=!blocked&&(inInspector||inScene);
 if(active!==ownsPointer){ownsPointer=active;send('inside',active)}
}
function galleryState(){
 return {index,active,direction:$('direction').selectedIndex,rate:+$('rate').value,bone:guiding&&$('bone').checked};
}
function guides(){
 return guiding?{joints:$('bone').checked,path:$('path').checked,targets:$('targets').checked}:null;
}
function layoutPlayground(){
 document.body.dataset.side=String(showSide);
 document.body.dataset.guides=String(guiding);
 $('showInspector').setAttribute?.('aria-pressed',showSide);
 $('showGuides').setAttribute?.('aria-pressed',guiding);
 if(!panelFailed)$('status').textContent=index<0?playStatus:names[index];
 if(!guiding){$('legend').hidden=true;$('details').setAttribute?.('aria-expanded',false)}
 ownership();
 panelScale();
 message({blocked,guides:guides(),hidePointer:$('hidePointer').checked});
 panelMessage({layout:{showSide},bone:guiding&&$('bone').checked});
}
$('showGuides').onclick=()=>{guiding=!guiding;layoutPlayground()};
$('showInspector').onclick=()=>{showSide=!showSide;layoutPlayground()};
$('details').onclick=()=>{
 $('legend').hidden=!$('legend').hidden;
 $('details').setAttribute('aria-expanded',!$('legend').hidden);
};
$('playback').onchange=e=>document.body.dataset.controls=String(e.target.checked);
$('hidePointer').onchange=e=>message({hidePointer:e.target.checked});
$('walk').onclick=()=>{resumePlay();message({slowWalk:true})};
$('recenter').onclick=()=>$('reset').click();
$('speaker').onclick=()=>{
 $('demoVolume').hidden=!$('demoVolume').hidden;
 $('speaker').setAttribute?.('aria-expanded',!$('demoVolume').hidden);
};
function reportFailure(){
 panelFailed=true;document.body.dataset.error='true';
 $('retry').hidden=false;$('status').textContent='加载失败';
}
$('retry').onclick=()=>changePage(guiding?'joints':showSide?'settings':'play');
// The file exists only inside the playground. Pointer capture ends on
// release or cancellation, including a release outside the scene.
const fileToy=$('documentToy');
let fileDrag;
function placeFile(x,y){
 const box=$('stage');
 fileToy.style.left=Math.max(0,Math.min(x,box.clientWidth-fileToy.offsetWidth))+'px';
 fileToy.style.top=Math.max(guiding?38:0,Math.min(y,box.clientHeight-fileToy.offsetHeight-51))+'px';
}
fileToy.onpointerdown=e=>{
 if(e.button!==0||!e.isPrimary)return;
 fileToy.setPointerCapture(e.pointerId);
 fileDrag={id:e.pointerId,x:e.clientX-fileToy.offsetLeft,y:e.clientY-fileToy.offsetTop};
};
fileToy.onpointermove=e=>{
 if(fileDrag?.id===e.pointerId)placeFile(e.clientX-fileDrag.x,e.clientY-fileDrag.y);
};
fileToy.onlostpointercapture=()=>{fileDrag=null};
function openDocument(){
 $('fileInfo').hidden=false;resumePlay();message({documentDemo:true});
}
fileToy.ondblclick=openDocument;
fileToy.onclick=e=>{if(!e.detail)openDocument()};
$('closeFile').onclick=()=>{$('fileInfo').hidden=true};
if(window.ResizeObserver)new ResizeObserver(()=>{
 if(fileToy.style.left)placeFile(fileToy.offsetLeft,fileToy.offsetTop);
}).observe($('stage'));
let disabledDemos;
function sceneReady(value){
 ready=value;
 for(const id of ['forward','back','reset','mockVolume'])$(id).disabled=!value;
 if(!ready)disabledDemos=undefined;
 $('mockVolume').disabled=!ready||!disabledDemos||disabledDemos[14];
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
 const d=showSide?(window.devicePixelRatio||1):0;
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
 if(!state)return;
 showSide=next==='settings';
 guiding=next==='joints';
 // Both buttons expose layers of the live home. Only replace browsing
 // contexts on first load or recovery from a failed document.
 if(route&&ready&&inspectorReady&&!panelFailed){layoutPlayground();return}
 page='play';
 document.body.dataset.error='false';$('retry').hidden=true;
 if(window.chrome?.webview){chrome.webview.postMessage('pcm:0:');chrome.webview.postMessage('pcm:1:')}
 inScene=inInspector=panelFailed=inspectorReady=false;
 sceneReady(false);document.body.dataset.page=page;
 index=-1;setPlay(false,false);
 $('status').textContent=playStatus='站立';
 layoutPlayground();
 panelScale();
 route='?mode='+page+'&nav='+(++sceneGeneration);
 // A navigation on the same iframe keeps its WindowProxy. Replace it so
 // queued hover/audio messages from the previous page lose their identity.
 const nextFrame=document.createElement('iframe');
 nextFrame.id='scene';nextFrame.title=scene.title;
 nextFrame.src='scene.html'+route+'#'+page;
 scene.replaceWith(nextFrame);scene=nextFrame;
 const panel=document.createElement('iframe');
 panel.id='inspector';panel.title=inspector.title;
 if(page==='play')panel.src='scene.html'+route+'#classic';
 inspector.replaceWith(panel);inspector=panel;
 window.clearTimeout?.(loadTimer);
 loadTimer=window.setTimeout?.(()=>{
   if(!ready||(page==='play'&&!inspectorReady)){
     reportFailure();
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
  if(key==='fullRoll')input.disabled=state.off.includes('scroll');
  if(key==='rest'||key==='dragBall')input.disabled=state.off.includes(key==='rest'?'rest':'drag');
 });
 $(group).append(label);
}
option('follow','distance','跟随距离',[0,60,1,' px']);option('follow','speed','跟随速度',[.5,2,.05,'×']);
option('follow','sensitivity','摇晃灵敏度',[.65,1.7,.05,'×']);
option('rest','rest','休息时间',[.5,4,.1,'×']);option('rest','debug','显示点击点与落爪十字');
option('drag','dragBall','普通拖动时带出临时毛线球');
followButtons.forEach(b=>b.onclick=()=>save({chase:b.value==='chase'}));
option('audio','volume','音效音量',[0,1,.01,'']);option('desk','updates','每天自动检查更新');
for(const [id,title] of Object.entries({
 click:'点击时挥爪',drag:'长按或拖动时抓握、拉伸',scroll:'滚动时翻滚',shake:'快速摇晃时转晕摔倒',purr:'轻轻抚摸时呼噜转身',rest:'静止时坐下、趴下和睡觉',meow:'音量变化时叫一声'
})){
 const label=document.createElement('label'),name=document.createElement('span'),input=document.createElement('input');
 name.textContent=title;input.type='checkbox';input.id='action-'+id;label.append(name,input);
 input.onchange=()=>save({action:{id,on:input.checked}});
 controls.push(()=>{input.checked=!state.off.includes(id)});
 $('reactions').append(label);
 if(id==='scroll')option('reactions','fullRoll','始终完整翻滚');
}

option('pointerOptions','busyCursor','跟随系统忙碌光标');
$('enableAll').onclick=()=>save({off:[]});
markButtons.forEach(button=>button.onclick=()=>save({mark:button.value}));
function markInk(ink){if(state.mark!=='system')save({ink:{[state.mark]:ink}})}
$('markInk').onchange=e=>markInk(e.target.value);
$('markReset').onclick=()=>markInk(null);
function styleControls(m){
 const {mark,ink,off}=state;
 followButtons.forEach(b=>b.setAttribute('aria-pressed',state.chase===(b.value==='chase')));
 $('enableAll').disabled=!off.length;
 markButtons.forEach(b=>b.setAttribute('aria-pressed',b.value===mark));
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
 if(page==='play'&&state.reduced&&!old?.reduced)setPlay(false);
 $('saveWarning').hidden=!m.saveIssue;
 $('saveIssue').textContent=m.saveIssue||'';
 for(const render of controls)render();
 styleControls(m);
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
 if('displayHz'in m){
   window.catDisplay.set(m.displayHz);
   message(m);panelMessage(m);
   return;
 }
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
 const m=e.data;
 if(!route||!m||m.route!==route)return;
 // Both live frames share a navigation number. Only the inspector
 // may edit preferences. Only the playground can send sound or status.
 if(page==='play'&&e.source===inspector.contentWindow){
  if(m.loaded==='classic'){
   inspectorReady=true;
   if(ready){panelFailed=false;window.clearTimeout?.(loadTimer)}
   panelMessage({displayHz:window.catDisplay?.hz,state,animals,actions:names,blocked,layout:{showSide},...galleryState()});
  }else if(m.mounted&&inspectorReady){
   mountControls();
  }else if(m.sceneFailed){
   inspectorReady=inInspector=false;reportFailure();layoutPlayground();
  }else if(inspectorReady&&!blocked){
   if(m.edit&&showSide)save(m.edit);
   if(m.previewFrame && ready)message({previewFrame:m.previewFrame});
   if(!panelFailed){
    if(Number.isInteger(m.select)&&m.select>=0&&m.select<names.length)playClip(m.select);
   }
   if('inside'in m){inInspector=m.inside;ownership()}
  }
  return;
 }
 if(e.source!==scene.contentWindow)return;
 if(m.loaded && m.loaded===page && m.route===route){
  if(page!=='play'||inspectorReady){panelFailed=false;window.clearTimeout?.(loadTimer)}
  sceneReady(true);message({displayHz:window.catDisplay?.hz,state,animals,blocked,guides:guides(),hidePointer:$('hidePointer').checked});
  if(inspectorReady)panelMessage({layout:{showSide}});
  return;
 }
 if(m.sceneFailed){
   window.clearTimeout?.(loadTimer);
   // Destroy the failed browsing context too. Dropping its messages alone
   // would leave an already running Web Audio loop in the old document.
   route='';inScene=inInspector=inspectorReady=false;sceneReady(false);layoutPlayground();
     const blank=document.createElement('iframe');
   blank.id='scene';blank.title=scene.title;
   scene.replaceWith(blank);scene=blank;
   if(window.chrome?.webview){chrome.webview.postMessage('pcm:0:');chrome.webview.postMessage('pcm:1:')}
   reportFailure();
   return;
 }
 if(!ready)return;
 if(Array.isArray(m.disabledDemos)&&m.disabledDemos.length===names.length){
   disabledDemos=m.disabledDemos;sceneReady(true);
 }
 if(typeof m.pcm==='string'&&m.pcm.startsWith('pcm:')&&(!blocked||/^pcm:[01]:$/.test(m.pcm)))window.chrome?.webview?.postMessage(m.pcm);
 if(blocked)return;
 if(m.manual)resumePlay();
 if(m.status?.action&&!panelFailed){playStatus=names[m.status.id]||m.status.action;if(index<0)$('status').textContent=playStatus}
 if(guiding&&m.status){
   if(Number.isFinite(m.status.speed))$('metrics').textContent='移动速度　'+m.status.speed+' 像素/秒';
   if(m.status.lift)$('feet').textContent=m.status.lift.map((n,i)=>['左前','右前','左后','右后'][i]+(n<0?'接地':'抬起 '+n/10)).join('　');
 }
 if(guiding&&typeof m.status?.below==='boolean')$('legend').classList.toggle('below',m.status.below);
 if('inside'in m){inScene=m.inside;ownership()}

});
$('login').onchange=e=>send('login',e.target.checked);
$('retrySave').onclick=()=>send('retrySave');
$('check').onclick=()=>send('updates');$('exit').onclick=()=>send('quit');
const defaultDemoVolume=50;
let level=defaultDemoVolume;
function mock(v){
 level=v;
 $('mockVolume').value=v;
 fillTrack($('mockVolume'),v);
 $('mockValue').textContent=v+'%';
}
mock(level);
$('mockVolume').oninput=e=>{
 const v=Number(e.target.value);
 if(!$('mockVolume').disabled&&v!==level){resumePlay();message({simulate:v===0?-1:Number(v>level)})}
 mock(v);
};
$('reset').onclick=()=>{
 resumePlay();mock(defaultDemoVolume);$('fileInfo').hidden=true;
 if(fileToy.style)fileToy.style.left=fileToy.style.top='';
 panelMessage({rewind:true});message({reset:true});
};
$('defaults').onclick=()=>send('defaults');
$('purrPreview').onclick=()=>send('purr');
$('voicePreview').onclick=()=>send('voice');
$('direction').onchange=e=>panelMessage({direction:e.target.selectedIndex});
for(const key of ['bone','targets','path'])$(key).onchange=layoutPlayground;
$('rate').onchange=e=>panelMessage({rate:+e.target.value});
function setPlay(value,notify=true){
 active=value;
 $('toggle').textContent=active?'暂停':'播放';
 if(notify)panelMessage({active});
}
function resumePlay(){
 if(index<0&&!active)return;
 index=-1;setPlay(false,false);
 $('status').textContent=playStatus;
 panelMessage({index,active});
}
function playClip(i){
 index=i;setPlay(true,false);
 $('status').textContent=index<0?'全部动作':names[index];
 panelMessage({index,active});
}
$('all').onclick=()=>playClip(-1);
$('toggle').onclick=()=>setPlay(!active);
$('back').onclick=()=>{setPlay(false);panelMessage({step:-1})};
$('forward').onclick=()=>{setPlay(false);panelMessage({step:1})};
sceneReady(false);
send('ready');
