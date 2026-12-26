'use strict';
const $=id=>document.getElementById(id),send=window.catHost.send;
let scene=$('scene'),blocked=false;
const names=['站立','走路','奔跑','坐下','加载','趴下','睡觉','醒来','左爪','右爪','双爪','转晕摔倒','呼噜转身','拉伸','喵叫','翻滚'];
let state,animals,page='',ready=false,index=-1,active=true;
const save=patch=>send('settings',patch);
function message(data){if(ready)scene.contentWindow.postMessage(data,'*')}
function drawGrid(){
 $('grid').classList.toggle('detail',index>=0);
 $('grid').replaceChildren(...(index<0?names:[names[index]]).map(name=>{let item=document.createElement('div');item.textContent=name;return item}));
 $('status').textContent=index<0?'全部动作':names[index];
}
function changePage(next){
 if(!state||page===next)return;
 if(window.chrome?.webview){chrome.webview.postMessage('pcm:0:');chrome.webview.postMessage('pcm:1:')}
 send('inside',false);ready=false;page=next;document.body.dataset.page=page;
 document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('on',b.dataset.tab===page));
 index=-1;active=true;$('toggle').textContent='暂停';
 $('status').textContent='站立';
 $('hint').textContent=page==='sheet'?'点击动作放大，使用时间轴逐帧查看':page==='joints'?'移动指针观察落爪和跟随轨迹':'移动指针、双指滚动，或按住左键拖动毛线球';
 if(page==='sheet')drawGrid();
 // A navigation on the same iframe keeps its WindowProxy. Replace it so
 // queued hover/audio messages from the previous page lose their identity.
 const nextFrame=document.createElement('iframe');
 nextFrame.id='scene';nextFrame.title=scene.title;
 if(page!=='settings')nextFrame.src='scene.html?mode='+page+'#'+page;
 scene.replaceWith(nextFrame);scene=nextFrame;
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
option('follow','size','宠物大小',[32,92,2,' px']);option('follow','distance','跟随距离',[0,60,1,' px']);option('follow','speed','跟随速度',[.5,2,.05,'×']);
option('follow','chase','追逐模式');option('follow','sensitivity','摇晃灵敏度',[.65,1.7,.05,'×']);
option('rest','rest','休息等待',[.5,4,.1,'×']);option('rest','fullRoll','始终完整翻滚');option('rest','petting','允许轻轻抚摸');option('rest','debug','显示落爪位置');
option('audio','audio','启用音效');option('audio','volume','音效音量',[0,1,.01,'']);option('desk','updates','每天自动检查更新');
function select(list,items){list.replaceChildren(...items.map(([name,key])=>new Option(name,key)))}
function update(m){
 const old=state;state=m.state;animals=m.animals;
 if(!old)select($('pets'),animals.map((a,i)=>[a.name,i]));
 if(!old||old.coat!==state.coat){
   const pet=animals.findIndex(a=>a.variants.some(p=>p.id===state.coat));
   $('pets').value=pet;select($('coat'),animals[pet].variants.map(p=>[p.title,p.id]));$('coat').value=state.coat;
 }
 for(const render of controls)render();
 $('pause').textContent=state.paused?'▶':'Ⅱ';$('pause').title=state.paused?'继续桌面互动':'暂停桌面互动';
 $('purrPreview').disabled=$('voicePreview').disabled=!state.audio||!state.volume||state.paused;
 $('login').checked=m.login||m.oldLogin;
 $('login').previousElementSibling.textContent=m.oldLogin?'登录时启动的是其他目录的 Cat，关闭后重新勾选可切换到本版':'登录时启动';
 $('volumeState').textContent=m.volumeOK?'系统音量变化时触发叫声':'未连接音量通知。可在试玩场点击「喵叫」。';
 $('mouseState').textContent=m.mouse?'桌面层穿透点击，保留系统指针。':'全局鼠标事件不可用，桌面仍可跟随指针。';
 message({state,blocked});
}
catHost.receive(m=>{
 if('blocked'in m){blocked=m.blocked;message({blocked})}
 if(m.state)update(m);
 if(m.page)changePage(m.page);
 if(m.cancel||('voice'in m&&!blocked))message(m);
});
window.addEventListener('message',e=>{
 if(e.source!==scene.contentWindow||page==='settings')return;
 const m=e.data;
 if(m.loaded && m.loaded===page){
  ready=true;message({state,blocked,index,active,direction:$('direction').selectedIndex,rate:+$('rate').value,bone:$('bone').checked});
  return;
 }
 if(!ready)return;
 if(typeof m.pcm==='string'&&m.pcm.startsWith('pcm:')&&(!blocked||/^pcm:[01]:$/.test(m.pcm)))chrome.webview.postMessage(m.pcm);
 if(blocked)return;
 if(m.status?.action)$('status').textContent=names[m.status.id]||m.status.action;
 if('inside'in m)send('inside',m.inside);
 if(m.select>=0&&m.select<16){index=m.select;drawGrid();message({index})}
 if(m.progress!=null)$('time').value=m.progress;
 if(m.png?.startsWith('data:image/png;base64,')){
  const a=document.createElement('a');a.href=m.png;a.download='Cat-动作图鉴.png';a.click();
 }
});
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>changePage(b.dataset.tab));
$('pets').onchange=e=>save({coat:animals[e.target.value].variants[0].id});
$('coat').onchange=e=>save({coat:e.target.value});
$('pause').onclick=()=>save({paused:!state.paused});
$('login').onchange=e=>send('login',e.target.checked);
$('check').onclick=()=>send('updates');$('exit').onclick=()=>send('quit');
let level=54;
function mock(v){level=v;$('mockVolume').value=v;$('mockValue').textContent=v+'%'}
$('mockVolume').oninput=e=>{
 const v=Number(e.target.value);
 if(v!==level)message({simulate:Number(v>level)});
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
 const b=document.createElement('button');b.innerHTML='<span>'+sym+'</span>'+names[i];b.onclick=()=>message({trigger:i});$('tricks').append(b);
}
send('ready');
