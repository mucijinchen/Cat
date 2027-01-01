'use strict'
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')
// Run from the Cat project root. No native pointer or audio output is used.
const read = f => fs.readFileSync(f, 'utf8')
let failed = 0, total = 0
function test(name, run) {
  total++
  try { run(); console.log('PASS', name) }
  catch (error) { failed++; console.log('FAIL', name, error.message) }
}
function page(play = false, dpr = 2) {
  let time = 1000, serial = 0
  const listeners = {}, raf = new Map(), appended = [], messages=[]
  const ink = new Proxy({getTransform: () => ({a:1,b:0})}, {get:(o,k) => o[k] ?? (()=>{})})
  const surface = () => ({style:{}, getContext:()=>ink, cloneNode:surface})
  const main = surface()
  const w = vm.createContext({
    Path2D:class {moveTo(){} ellipse(){}},
    innerWidth:800, innerHeight:600, devicePixelRatio:dpr, performance:{now:()=>time},
    document:{querySelector:()=>main, createElement:surface, body:{append:c=>appended.push(c)}},
    addEventListener:(k,f)=>(listeners[k]??=[]).push(f),
    requestAnimationFrame:f=>{raf.set(++serial,f);return serial},
    cancelAnimationFrame:id=>raf.delete(id),
    webkit:{messageHandlers:{status:{postMessage:m=>messages.push(m)}}}
  })
  w.window = w
  const run = s => vm.runInContext(s, w)
  for (const [,f] of read('Resources/index.html').matchAll(/<script src="([^"]+)"/g)) {
    const dir = f==='yarn.js' ? 'Vendor/CatCursor/Resources/' :
      ['desktop.js','mixer.js'].includes(f) ? 'Resources/' : 'Vendor/Original/'
    run(read(dir+f))
  }
  run(read('Resources/paws.js'))
  for (const n of play ? ['bridge','sheet','play'] : ['bridge','desktopUI']) run(read('Resources/'+n+'.js'))
  run('CatRig.draw=(g,p)=>CatRig.solve(p); const rawUpdate=CatController.create; CatController.create=o=>{const c=rawUpdate(o), next=c.update; c.update=(...a)=>{const p=next(...a);window.probeHot=p.hotspot;return p};return c}')
  if (play) {
    w.muciPlay.configure('black', .64, {joints:true,targets:true,path:true}, {audio:false})
    w.muciPlay.place(300,200,true)
  } else w.desktopOptions({audio:false})
  function step(n=1,hz=60,beforeFrame) {
    while (n--) {
      time += 1000/hz
      beforeFrame?.()
      const jobs=[...raf.values()]
      raf.clear()
      for(const f of jobs) f(time)
    }
  }
  function point(size=48, coat='black', x=300, y=200) {
    w.muciScale=size/75
    w.input(x,y,coat,w.muciScale,'',0,0)
    step(3)
  }
  return {run, w, main, appended, messages, point, step, jobs:()=>raf.size, resize:(event)=>{for(const f of listeners.resize||[]) f(event)}}
}
test('贴近光标转身期间合并输入也不倒退',()=>{
  for(const hz of [60,64,120,240,360]) for(const gap of [50,70]){
    const p=page(false,1)
    p.w.muciScale=.64
    p.run('const paint=paintCat;paintCat=p=>{paint(p);window.center=p.x}')
    const move=x=>p.w.input(x,410,'black',.64,'',0,0)
    move(700);p.step(hz,hz)
    move(225);p.step(Math.round(hz*1.3),hz)
    let peak=-Infinity
    for(let i=1;i<=hz;i++){
      const ms=i*1000/hz
      if(ms<=200||ms>=200+gap)move(225+Math.floor(550*ms/2600))
      p.step(1,hz)
      peak=Math.max(peak,p.w.center)
      assert.ok(peak-p.w.center<=2,hz+' Hz gap '+gap+' ms retreated '+(peak-p.w.center))
    }
    assert.ok(peak>375)
  }
})
test('转身中连续缺少指针样本或一次迟绘，起步不回弹，停稳后释放校正',()=>{
  for(const dpr of [1,1.25,2]) for(const dir of [1,-1]) for(const late of [false,true]){
    const p=page(false,dpr)
    p.w.muciScale=.64
    p.run('const paint=paintCat;paintCat=p=>{paint(p);window.center=p.x}')
    const start=dir>0?225:575
    const move=dx=>p.w.input(start+dir*dx,290,'black',.64,'',0,0)
    move(275)
    p.step(27,1000/46)
    move(0)
    p.step(28,1000/46);p.step(1,1000/12)
    // 202 -> 250 ms is the 48 ms pair seen on Server 2022. Vary
    // whether the missed cursor packets also cost a display callback.
    let t=0,peak=-Infinity
    for(const [ms,x] of [[10,0],[26,4],[58,11],[106,20],[122],[138],[154],[170],[186],[202],[250]]){
      if(late&&ms>106&&ms<202)continue
      p.step(1,1000/(ms-t),()=>{if(x!==undefined)move(x)});t=ms
      peak=Math.max(peak,dir*p.w.center)
      assert.ok(peak-dir*p.w.center<=1.1/dpr,'retreat at '+ms+' ms dpr='+dpr+' dir='+dir+' late='+late)
    }
    assert.equal(p.w.probeHot.x,start+dir*20)
    p.step(90,120)
    assert.ok(p.run('!pivot?.stroke'),'turn correction retained after stop')
    for(let i=1;i<=80;i++){move(20+165*i/80);p.step(1,120)}
    assert.ok((p.w.center-start)*dir>130,'stale correction after motion resumed')
  }
})
test('直线越过宠物时按已收到的位移前进，不预测，也不在原地等完整个转身',()=>{
  for(const hz of [32,60,64,120,240,360]) for(const dir of [1,-1]){
    const p=page(false,1)
    p.w.muciScale=.64
    p.run('const paint=paintCat;paintCat=p=>{paint(p);window.center=p.x}')
    const start=dir===1?125:675
    const move=x=>p.w.input(start+dir*x,290,'black',.64,'',0,0)
    move(275);p.step(hz,hz);move(0);p.step(Math.round(1.3*hz),hz)
    let crossed,lastX
    for(let i=1;i<=Math.ceil(.30*hz);i++){
      const travel=Math.floor(550*i/(2.6*hz))
      p.step(1,hz,()=>move(travel))
      lastX=dir*(p.w.center-start)
      if(crossed==null&&travel>=lastX)crossed=lastX
      if(crossed!=null)assert.ok(lastX<=travel+.5,'advanced past cursor')
    }
    assert.ok(lastX-crossed>5,'no progress at '+hz+' Hz, dir '+dir)
  }
})
test('系统忙碌光标不丢失转身校正，切回箭头也不回跳',()=>{
  for(const hz of [30,60,64,120,240,360]) for(const dir of [1,-1]){
    const p=page(false,1)
    p.w.muciScale=.64
    p.run('const paint=paintCat;paintCat=p=>{paint(p);window.center=p.x;window.label=p.state}')
    const start=dir===1?125:675
    const move=x=>p.w.input(start+dir*x,290,'black',.64,'',0,0)
    move(275);p.step(hz,hz);p.w.muciBusy(true);move(0);p.step(Math.round(hz*1.3),hz)
    let peak=-Infinity,busy=0
    for(let i=1;i<=hz;i++){
      if(i===Math.ceil(hz*.32))p.w.muciBusy(false)
      move(Math.floor(550*i/(hz*2.6)));p.step(1,hz)
      if(p.w.label==='loading')busy++
      const x=dir*(p.w.center-start)
      peak=Math.max(peak,x)
      assert.ok(peak-x<=2,'busy retreat '+(peak-x)+' at '+hz+' Hz')
    }
    assert.ok(busy>=hz*.2 && p.w.label!=='loading' && peak>148)
    p.step(hz,hz)
    assert.ok(p.run('!pivot?.stroke'),'busy indicator held the turn after stopping')
  }
})
test('贴近光标转身时不随前爪向反方向倒退',()=>{
  for(const hz of [60,64,120,240,360]){
    const p=page(false,1), scale=.64
    p.w.muciScale=scale
    p.run('const paint=paintCat;paintCat=p=>{paint(p);window.center=p.x}')
    const move=x=>p.w.input(x,290,'black',scale,'',0,0)
    move(600);p.step(hz,hz)
    for(const dir of [1,-1]){
      const start=dir===1?125:675
      move(start);p.step(Math.round(hz*1.3),hz)
      let farthest=-Infinity
      for(let i=1;i<=hz;i++){
        move(start+dir*Math.floor(550*i/(hz*2.6)))
        p.step(1,hz)
        const x=dir*p.w.center
        farthest=Math.max(farthest,x)
        assert.ok(farthest-x<=2, hz+'Hz direction '+dir+' retreated '+(farthest-x))
      }
      assert.ok(farthest-start*dir>150, 'did not resume forward travel')
    }
  }
})
test('快速大幅折返保持跟随，保留猛摇和轻抚的判断',()=>{
  for(const play of [false,true]){
    const p=page(play)
    for(const hz of [60,120,240,360]){
      const trace=(cycles,amplitude,seconds)=>{
        const c=p.w.CatController.create({x:400,y:260,scale:.64}), states=[]
        c.on('state',e=>states.push(e.state))
        let peak=0
        for(let i=0;i<=seconds*hz;i++){
          const t=1000+i*1000/hz
          const x=400+amplitude*Math.sin(2*Math.PI*cycles*i/hz)
          c.pointerMove(x,260,t)
          const pose=c.update(1/hz,t)
          peak=Math.max(peak,Math.abs(pose.x-x))
        }
        return {peak,states}
      }
      // Three wide strokes cannot count as a confirmed four-stroke shake.
      const sweep=trace(2,320,.75)
      assert(sweep.peak<(play?60:43),'wide sweep lag at '+hz+' Hz: '+sweep.peak)
      for(const [speed,arc,duration,action] of [[6,120,1,'spinFall'],[3,30,1.5,'purr360']]){
        const {states}=trace(speed,arc,duration)
        assert.equal(states.filter(s=>s===action).length,1,action+' at '+hz+' Hz')
      }
    }
  }
})
test('文本避让淡出后停绘，保留手动试听和恢复',()=>{
  const p=page()
  p.point()
  p.run(`window.meows=[];sound.meow=(level,auto)=>window.meows.push([level,auto])
    window.draws=0;const originalDraw=CatRig.draw
    CatRig.draw=(...args)=>{draws++;return originalDraw(...args)}`)
  p.w.muciText(true);p.step(12)
  p.w.muciMeow(1,true);p.w.muciMeow(1,false);p.w.muciMeow(-1,true)
  assert.equal(JSON.stringify(p.w.meows),'[[1,false]]')
  p.run('draws=0');p.step(120)
  assert.equal(p.main.style.opacity,'0')
  assert.equal(p.w.draws,0)
  assert(p.jobs()>0)
  p.w.muciText(false);p.step(2)
  assert.equal(p.main.style.opacity,'1')
  assert(p.w.draws>0)
})
test('默认短毛猫 2× 画布',()=>{
  const p=page()
  p.point()
  assert.deepEqual([p.main.width,p.main.height],[320,301])
})
test('跨屏同时改大小，内部像素不变',()=>{
  const p=page()
  p.point(36)
  p.w.muciStop()
  p.w.devicePixelRatio=1
  p.point(72)
  assert.deepEqual([p.main.style.width,p.main.style.height],['240px','226px'])
  p.w.muciStop()
  p.w.devicePixelRatio=2
  p.point(36)
  assert.deepEqual([p.main.style.width,p.main.style.height],['120px','113px'])
})
test('新坐标先到、视口稍后扩大',()=>{
  const p=page()
  p.point()
  p.point(48,'black',1100,710)
  p.w.innerWidth=1440
  p.w.innerHeight=900
  p.resize()
  p.step(20)
  assert.deepEqual([p.w.probeHot.x,p.w.probeHot.y],[1100,710])
})
test('静止毛线球复用原像素，旋转、移动、线头、缩放和替换球立即重绘',()=>{
  const p=page(true)
  p.w.localSpriteOutput=true
  p.run('yarn=createYarn();yarn.b.tail=[{x:2,z:3}]')
  const reuse=()=>p.run('reuseStudioToy(yarn.b,0,0)')
  const pack=()=>p.run("toyFrame.packed=[0,0,'sprite']")
  assert.equal(reuse(),false)
  assert.equal(reuse(),false)
  for(const change of ['yarn.b.m[0]+=.001','yarn.b.x+=.01','yarn.b.y+=.01','yarn.b.z+=.01',
                        'yarn.b.tail[0].x+=.01','yarn.b.r+=.01','ratio+=.5','sizeBallCanvas()',
                        'yarn={b:JSON.parse(JSON.stringify(yarn.b))}']){
    pack()
    assert.equal(reuse(),true)
    p.run(change)
    assert.equal(reuse(),false,change)
  }
})
test('放球后同物种改色',()=>{
  const p=page()
  p.point()
  p.w.pinBall(true)
  p.point(48,'orange')
  assert.equal(p.run('!!yarn && !ballCanvas.hidden'),true)
})
test('放球后黑猫换狗',()=>{
  const p=page()
  p.point()
  p.w.pinBall(true)
  p.step()
  p.point(48,'dog')
  p.step(90)
  assert.equal(p.run('!!yarn && !ballCanvas.hidden'),true)
})
test('放球后大小从 48 改 72',()=>{
  const p=page()
  p.point()
  p.w.pinBall(true)
  p.step()
  const r=p.run('yarn.b.r')
  p.point(72)
  const after=p.run('yarn.b.r')
  assert.ok(Math.abs(after-r*1.5)<1e-6, r+' -> '+after)
})
for(const event of [true,false]) test('关节层 1× 到 2×，resize '+event,()=>{
  const p=page(true,1)
  p.step()
  p.w.devicePixelRatio=2
  if(event) p.resize()
  p.step(5)
  const overlay=p.appended.at(-1)
  assert.deepEqual([overlay.width,overlay.height],[1600,1200])
})
test('收球后切换物种不复活旧球',()=>{
  const p=page()
  p.point()
  p.w.pinBall(true)
  p.step()
  p.w.pinBall(false)
  p.point(48,'dog')
  assert.equal(p.run('!held && !yarn && ballCanvas.hidden'),true)
})
test('缩小视口时点击位置限制到新边界',()=>{
  const p=page()
  p.point()
  p.w.innerWidth=500
  p.w.innerHeight=350
  p.resize()
  p.step()
  p.point(48,'black',720,500)
  assert.deepEqual([p.w.probeHot.x,p.w.probeHot.y],[500,350])
})
function audio() {
  let t=0, queue=[], context
  const log=[]
  class AudioContext {
    state='suspended'
    currentTime=1
    constructor(){context=this}
    createGain(){return {gain:new Proxy({},{get:()=>()=>{}}),connect(){return this}}}
    createAnalyser(){return {...this.createGain(),getFloatTimeDomainData(){}}}
    createBufferSource(){return {playbackRate:{},connect:g=>g,start:()=>log.push('web+'),stop:()=>log.push('web-')}}
    decodeAudioData(bytes,cb){queue.push([t+80,()=>cb({})])}
    resume(){queue.push([t+30,()=>this.state='running'])}
    suspend(){this.state='suspended'}
  }
  const w=vm.createContext({
    AudioContext, performance:{now:()=>t}, atob:()=>'',setTimeout:(f,d)=>queue.push([t+d,f]),
    CatRig:{animal:'cat',coat:'black'},CatSounds:{voices:{cat:{happy:'a',loud:['a'],soft:['a']}},a:'YQ==',fall:'YQ==',roll:'YQ==',loops:{roll:[0,.25]}}
  })
  w.window=w
  vm.runInContext(read('Resources/mixer.js')+'\nwindow.player=sound',w)
  const s=w.player
  s.set(true,.65)
  function to(end){
    for(;t<=end;t++){
      const jobs=queue
      queue=[]
      for(const [when,fn] of jobs) if(when<=t)fn();else queue.push([when,fn])
    }
  }
  return {w,s,to,context,log}
}
for (const mode of ['冷启动','已预热','重新启用','取消']) test('呼噜试听 '+mode,()=>{
  const {s,to,log}=audio()
  if(mode==='已预热'||mode==='重新启用') to(110)
  if(mode==='重新启用'){s.set(false);s.set(true)}
  s.preview()
  if(mode==='取消')s.set(false)
  to(750)
  assert.equal(log.filter(x=>x==='web+').length,mode==='取消'?0:1)
})
test('循环音效在 Web 和原生 PCM 间切换',()=>{
  const {w,s,to,context,log}=audio()
  w.catPCM={start(){log.push('pcm+');return {stop(){log.push('pcm-')}}},stop(){}}
  to(120)
  s.frame('roll')
  context.state='suspended'
  for(let i=1;i<=20;i++){to(120+i*17);s.frame('roll')}
  context.state='running'
  for(let i=1;i<=4;i++){to(460+i*17);s.frame('roll')}
  assert.deepEqual(log,['web+','web-','pcm+','pcm-','web+'])
})
test('呼噜未就绪时切换外观，取消旧请求',()=>{
  const {w,s,to,log}=audio()
  s.preview()
  w.CatRig.coat='orange'
  to(750)
  assert.deepEqual(log,[])
})
test('预览连点不叠音',()=>{
  const {s,to,log}=audio()
  s.preview()
  to(15)
  s.preview()
  to(750)
  assert.deepEqual(log,['web+'])
})
test('原生摔倒音效遇到空状态可取消',()=>{
  const {w,s,to,context,log}=audio()
  w.catPCM={start(){log.push('pcm+');return {stop(){log.push('pcm-')}}},stop(){}}
  to(150)
  context.state='suspended'
  s.change('spinFall','idle')
  s.frame('')
  assert.deepEqual(log,['pcm+','pcm-'])
})
test('过期热区标记不复用，静止球也重新通知',()=>{
 const p=page();p.point()
 p.w.muciEpoch=7;p.w.pinBall(true);p.step(2)
 const before=p.messages.filter(m=>m.startsWith('ball ')).at(-1)
 assert.match(before,/^ball 7 /)
 p.w.muciEpoch=8;p.step(2)
 const after=p.messages.filter(m=>m.startsWith('ball ')).at(-1)
 assert.equal(after,before.replace('ball 7 ','ball 8 '))
 p.w.pinBall(false);p.step()
 assert.equal(p.w.muciToyHit(398,236),null)
})
const mac=require('./mac-gesture.cjs')
mac.boundaries()
// Hold the animation queue still after mouse-up. A temporary toy
// needs to retire on the same deadline even if no RAF callback arrives.
function releasedToy() {
 const p=page()
 p.point()
 let now=3000, id=0
 const timers=new Map()
 p.w.performance.now=()=>now
 p.w.setTimeout=(f,ms)=>{
   const key=++id
   timers.set(key,{f:()=>{timers.delete(key);f()},ms})
   return key
 }
 p.w.clearTimeout=i=>timers.delete(i)
 const act=a=>p.w.input(320,250,'black',.64,a,0,0)
 act('drag')
 p.step(3)
 act('drop')
 assert(p.run('!held && yarn && !ballCanvas.hidden'))
 const timer=(ms=900)=>[...timers.values()].find(t=>t.ms===ms)?.f
 return {...p,act,timer,at:ms=>now=3000+ms}
}
test('桌面没有新画面时按 900 毫秒回收临时球，不提前清掉',()=>{
 const p=releasedToy(),f=p.timer()
 assert.equal(typeof f,'function')
 p.at(899);f()
 assert(p.run('!!yarn && !ballCanvas.hidden'))
 p.at(900);p.timer(1)()
 assert(p.run('!held && !yarn && ballCanvas.hidden'))
})
test('旧到期回调不删除重新抓取或再次放开的球',()=>{
 const p=releasedToy(),first=p.timer()
 p.at(720);p.act('drag')
 p.at(900);first()
 assert(p.run('held && !!yarn'))
 p.act('drop')
 const second=p.timer()
 assert.notEqual(first,second)
 p.at(1500);first()
 assert(p.run('!held && !!yarn'))
 p.at(1800);second()
 assert(p.run('!held && !yarn && ballCanvas.hidden'))
})
test('临时球到期不删除菜单常驻球或下一轮的球',()=>{
 for(const restart of [false,true]){
   const p=releasedToy(),old=p.timer()
   if(restart){p.w.muciStop();p.point()}
   p.w.pinBall(true);p.step(3)
   const fixed=p.run('yarn')
   p.at(2000);old()
   assert(fixed && p.run('yarn')===fixed && p.run('!ballCanvas.hidden'))
 }
})
function macToy(){
 const p=page()
 p.point();p.w.pinBall(true);p.step(3)
 function play(events){
   const packets=events.map(([x,y,action,down,hit],i)=>({x,y,action,down,hit,allowDrag:true,now:1+i*.017}))
   mac.commands(packets,events.map(v=>v[5])).forEach((cmd,i)=>{
      p.w.input(packets[i].x,packets[i].y,'black',.64,cmd,0,0);p.step()
   })
 }
 return {...p,play,toy:p.run('yarn')}
}
test('Mac 球外按下拖过球只抓握手势，不生成新球',()=>{
 const p=macToy(),{x,y}=p.toy.center()
 p.play([[300,200,'left',true,'pointer','left'],[x,y,'',true,'ball','hold'],[x+25,y,'',true,'pointer',''],[x+25,y,'',false,'pointer','release']])
 assert(p.run('yarn')===p.toy && !p.run('held'))
})
test('Mac 已放出球的拖放与轻点',()=>{
 const p=macToy(),{x,y}=p.toy.center()
 p.play([[x,y,'left',true,'ball',''],[x+15,y,'',true,'pointer','drag'],[x+42,y,'',true,'pointer',''],[x+42,y,'',false,'pointer','drop']])
 p.step(90)
 assert(p.run('!held && !ballCanvas.hidden') && p.toy===p.run('yarn'))
 const q=p.toy.center()
 p.play([[q.x,q.y,'left',true,'ball',''],[q.x,q.y,'',false,'ball','tap']])
 assert(Math.hypot(p.toy.b.vx,p.toy.b.vz)>0)
})
test('Mac 拉线后取消不抛球',()=>{
 const p=macToy(),end=p.toy.b.tail.at(-1),sin=p.run('sin'),x=end.x,y=end.z*sin
 p.play([[x,y,'left',true,'tail',''],[x+45,y+20,'',true,'pointer','dragTail']])
 p.step(4)
 assert(p.run('held && tailHeld'))
 assert(Math.hypot(end.x-x-45,end.z*sin-y-20)<.001)
 p.w.input(x+45,y+20,'black',.64,'cancel');p.step()
 assert(!p.run('held || tailHeld'));assert.equal(Math.hypot(p.toy.b.vx,p.toy.b.vz),0)
})
test('Mac 改变视口宽度时球不回到指针附近',()=>{
 const p=macToy(),x=p.toy.center().x
 p.point(48,'black',620,200);p.w.innerWidth=820;p.resize();p.step(3)
 assert.equal(p.toy,p.run('yarn'));assert.equal(p.toy.center().x,x)
})
// A checkout with the cross-platform R3 adapter retains its additional host tests.
if(fs.existsSync('Windows/reliability-test.cjs')){
function client(){
 const p=page()
 let deliver
 p.w.catHost={receive:fn=>{deliver=fn},send(){}}
 p.run(read('Windows/desktop-client.js'))
 deliver({state:{scale:.64,coat:'black',audio:false}})
 let t=0
 const actions=[]
 const motion=require('../Windows/state.cjs').tracker(({x,y},a)=>{
   if(a)actions.push(a)
   deliver({input:[x,y,a,0,0]})
 },({x,y})=>p.w.muciToyHit(x,y))
 const point=(x,y,button='')=>{motion.step({x,y},button,0,0,t+=17);p.step()}
 point(300,200);deliver({toy:true});p.step(3)
 return {...p,point,deliver,actions}
}
test('Windows 桌面端从球外按下并经过球，不改变目标',()=>{
 const p=client(),yarn=p.run('yarn'),{x,y}=yarn.center()
 p.point(300,200,'left');p.point(x,y);p.point(x+25,y);p.point(x+25,y,'up')
 assert.deepEqual(p.actions,['left','hold','release'])
 assert(p.run('yarn')===yarn && !p.run('held'))
})
test('Windows 抓球、抛球和轻点均保留同一只球',()=>{
 const p=client(),yarn=p.run('yarn'),{x,y}=yarn.center()
 p.point(x,y,'left');p.point(x+15,y);p.point(x+42,y)
 assert(p.run('held && !tailHeld') && yarn===p.run('yarn'))
 p.point(x+42,y,'up');p.step(90)
 assert.deepEqual(p.actions,['drag','drop'])
 assert(p.run('!held && !ballCanvas.hidden') && yarn===p.run('yarn'))
 const q=yarn.center()
 p.point(q.x,q.y,'left');p.point(q.x,q.y,'up')
 assert.equal(p.actions.at(-1),'tap')
})
test('Windows 线头跟随、取消时不抛球',()=>{
 const p=client(),toy=p.run('yarn'),end=toy.b.tail.at(-1),sin=p.run('sin')
 const x=end.x,y=end.z*sin
 assert.equal(p.w.muciToyHit(x,y),'tail')
 p.point(x,y,'left');p.point(x+45,y+20);p.step(4)
 assert(p.run('held && tailHeld'))
 assert(Math.hypot(end.x-x-45,end.z*sin-y-20)<.001)
 assert(toy.center().x>398)
 p.deliver({input:[x+45,y+20,'cancel',0,0]});p.step()
 assert(!p.run('held || tailHeld'));assert(Math.hypot(toy.b.vx,toy.b.vz)<.001)
})
test('Windows 调整宽度时不把球移到指针附近',()=>{
 const p=client(),toy=p.run('yarn'),x=toy.center().x
 p.point(620,200);p.w.innerWidth=820;p.resize();p.step(3)
 assert.equal(toy,p.run('yarn'));assert.equal(toy.center().x,x)
})
}
test('静音时只做口型，恢复与正常调低音量仍可叫',()=>{
 for(const p of [page(),page(true)]){
   if(!p.w.muciPlay)p.point()
   p.run('window.calls=[];sound.meow=v=>calls.push(v)')
   const voice=p.w.muciPlay?.meow||p.w.muciMeow
   voice(-1);p.step(2)
   assert.equal(p.run('cat.state'),'meow');assert.equal(p.w.calls.length,0)
   voice(1);voice(0);assert.deepEqual([...p.w.calls],[1,0])
 }
})
test('静音取消尚未解码的叫声和延时第二声',()=>{
 const {w,s,to,log}=audio()
 w.CatSounds.voices.cat.again=.36
 s.meow(1);s.silenceVoice();to(160);assert.deepEqual(log,[])
 s.meow(1);to(190);s.silenceVoice();to(390);s.meow(0);to(850)
 assert.deepEqual(log,['web+','web+'])
})
test('仅黑色短毛猫受描边开关控制',()=>{
 const p=page()
 p.run('window.borders=[]; CatRig.draw=(g,p,o)=>borders.push(o.outline)')
 p.run(read('Resources/bridge.js'))
 p.w.desktopOptions({outlineBlack:true});p.point()
 assert.equal(p.w.borders.at(-1),true)
 p.w.desktopOptions({outlineBlack:false});p.point()
 assert.equal(p.w.borders.at(-1),false)
 p.point(48,'orange');assert.equal(p.w.borders.at(-1),undefined)
})
test('Windows 125%、150% 倍率与跨屏缩放的物理像素对齐',()=>{
 const p=page()
 for(const dpr of [1,1.25,1.5,2,1.25]){
   p.w.devicePixelRatio=dpr;p.point(48,'orange',310.75,120.5)
   // The integer CSS layout box and its correction must together map
   // to the exact physical backing size, including fractional DPR.
   const scale=p.main.style.transform.match(/scale\(([^,]+),([^)]+)\)/)
   assert(scale && p.main.style.transformOrigin==='0 0')
   for(const [i,key] of ['width','height'].entries()){
     const box=parseFloat(p.main.style[key])
     assert(Number.isInteger(box))
     assert(Math.abs(p.main[key]-box*Number(scale[i+1])*dpr)<.00001)
   }
   const coords=p.main.style.transform.match(/translate3d\(([^p]+)px,([^p]+)px,/)
   for(const value of coords.slice(1))assert(Math.abs(value*dpr-Math.round(value*dpr))<.00001)
 }
})
test('7 项动作可以分别关闭，已保存的轻摇开关继续有效',()=>{
 const {w}=page()
 const ids=['click','drag','scroll','shake','purr','rest','meow']
 for(const off of ids){
   w.desktopOptions({off:[off]})
   for(const id of ids)assert.equal(w.muciAction(id),off!==id)
 }
 w.desktopOptions({petting:false});assert.equal(w.muciAction('purr'),false)
 w.desktopOptions({});assert(ids.every(id=>w.muciAction(id)))
})
test('关闭自动反应后保留跟随、显式呼叫和毛线球',()=>{
 const p=page(),{w,run}=p;p.point()
 w.desktopOptions({off:['click','drag','scroll','meow']})
 run("window.events=[];for(const id of ['grab','press','scroll','meow']){ const f=cat[id];cat[id]=(...a)=>{events.push(id);return f(...a)} }")
 const input=a=>w.input(312,202,'black',.64,a,0,10)
 for(const a of ['left','right','both','hold','release','scroll'])input(a)
 w.muciMeow(1);p.step()
 assert.equal(w.probeHot.x,312)
 assert.equal(w.events.length,0)
 w.muciMeow(.6,true);w.pinBall(true);input('drag')
 assert.equal(run('held'),true);input('drop')
 assert.deepEqual([...w.events],['meow','grab'])
 w.desktopOptions({})
 for(const a of ['left','hold','scroll'])input(a)
 w.muciMeow(.8)
 assert.deepEqual([...w.events].slice(-4),['press','grab','scroll','meow'])
})
test('拖住中途关掉拖拽能松开，试玩场也遵循开关',()=>{
 const p=page();p.point()
 p.w.input(300,200,'black',.64,'hold');p.step(15)
 assert.equal(p.run('cat.update(.016,performance.now()).grip.on'),true)
 p.w.desktopOptions({off:['drag']});p.step(35)
 assert.equal(p.run('!!cat.update(.016,performance.now()).grip?.on'),false)
 const q=page(true);q.w.muciSettings({off:['drag','meow']})
 q.run("window.g=0;cat.grab=()=>++g;cat.meow=()=>++g")
 q.w.muciPlay.down(300,200,'left');q.w.muciPlay.move(380,200,true)
 q.w.muciPlay.meow(.5);assert.equal(q.w.g,0)
 q.w.muciPlay.meow(.5,true);assert.equal(q.w.g,1)
})
test('强摇、轻摇独立识别并屏蔽强摇减速段的误判',()=>{
 const {w}=page(),shaker=new w.CatController.Shake()
 const pattern=(len,dur,t)=>{
   shaker.reset()
   for(let i=0;i<=5;i++)shaker.add(i%2*len,0,t-(5-i)*dur)
   return shaker.read(t).kind
 }
 assert.equal(pattern(110,65,1200),'hard')
 assert.equal(pattern(32,180,2300),'soft')
 w.desktopOptions({off:['shake']})
 assert.equal(pattern(110,65,3000),null);assert.equal(pattern(32,180,3190),null)
 assert.equal(pattern(32,180,4300),'soft')
 w.desktopOptions({off:['purr']})
 assert.equal(pattern(32,180,5400),null);assert.equal(pattern(110,65,6300),'hard')
})
test('关闭休息立即唤醒，重新开启按设置的休息延迟运行',()=>{
 const p=page();p.point();p.step(390)
 assert.equal(p.run('cat.state'),'sleep')
 p.w.desktopOptions({off:['rest']});p.step(390)
 assert.equal(p.run('cat.state'),'idle')
 p.w.desktopOptions({rest:1.5});p.step(480)
 assert.equal(p.run('cat.state'),'sleep')
})
test('系统忙碌切换、恢复和换物种',()=>{
 const p=page()
 p.w.muciBusy(true);p.point();p.step(25)
 assert.equal(p.run('cat.state'),'loading')
 p.point(48,'dog');p.step(25);assert.equal(p.run('cat.state'),'loading')
 p.w.muciBusy(false);p.step(50)
 assert.notEqual(p.run('cat.state'),'loading')
 p.w.muciBusy(true);p.w.muciStop();p.point();p.step(15)
 assert.notEqual(p.run('cat.state'),'loading')
})
test('六种短毛猫条纹相互独立并可恢复，拒绝无效颜色',()=>{
 const p=page(),c=p.w.CatRig.COATS
 const ids=p.run('CatColours.cat');assert.equal(ids.length,6)
 const initial=ids.map(id=>!!c[id].stripe)
 for(const id of ids){
   p.w.desktopOptions({stripes:{[id]:{on:true,ink:'#43a059'}}})
   for(const other of ids)assert.equal(c[other].stripe,other===id?'#43a059':initial[ids.indexOf(other)]?c[other].tabby:null)
   p.w.desktopOptions({stripes:{[id]:{on:true,ink:'invalid'}}})
   assert.equal(c[id].stripe,c[id].tabby)
   p.w.desktopOptions({stripes:{[id]:{on:false}}});assert.equal(c[id].stripe,null)
 }
 p.w.desktopOptions({});assert.deepEqual(ids.map(id=>!!c[id].stripe),initial)
})
test('爪印和圆点固定在实际点击像素，切换和停止清理标记',()=>{
 const p=page(false,1.25);p.point()
 const n=p.appended.length
 p.w.desktopOptions({mark:'paw'});p.point(48,'orange',325.6,240)
 const m=p.appended.at(-1)
 assert.equal(p.appended.length,n+1);assert.equal(m.width,51)
 assert.equal(m.style.transform,'translate3d(305.6px,220px,0)')
 p.w.desktopOptions({mark:'dot',ink:{dot:'#ffffff'}})
 p.w.devicePixelRatio=2;p.step()
 assert.equal(m.width,81);assert.equal(m.style.width,'40.5px')
 p.w.desktopOptions({mark:'system'});assert.equal(m.hidden,true)
 p.w.desktopOptions({mark:'paw'});p.step();assert.equal(m.hidden,false)
 p.w.muciStop();assert.equal(m.hidden,true);assert.equal(p.appended.length,n+1)
})
test('放大与缩小平滑过渡，边界对应 0.4 和 1.4',()=>{
 const p=page();p.point(30);assert.equal(p.run('scaleNow'),.4)
 p.point(105);assert(p.run('scaleNow>.4 && scaleNow<1.4'))
 p.step(40);assert(Math.abs(p.run('scaleNow')-1.4)<1e-9)
 p.point(30);p.step(40);assert.equal(p.run('scaleNow'),.4)
})
test('闲置降帧被新输入唤醒，停止时取消定时器',()=>{
 const p=page(),jobs=new Map();let count=0
 p.w.setTimeout=(fn,ms)=>{jobs.set(++count,{fn,ms});return count}
 p.w.clearTimeout=id=>jobs.delete(id)
 p.point();p.step(60);assert.equal(jobs.size,1);assert.equal([...jobs.values()][0].ms,25)
 p.point(48,'black',305,205);assert.equal(jobs.size,0);assert.equal(p.w.probeHot.x,305)
 p.step(120);assert.equal(jobs.size,1)
 p.w.muciStop();assert.equal(jobs.size,0)
})
test('图鉴首屏能区分三种挥爪、转晕和呼噜，导出与首屏使用同一姿势',()=>{
 const {w}=page(true)
 const {names}=w.CatClips
 const grid={width:890,height:513,direction:5,black:'black',playing:false,rate:1,action:-1,elapsed:0}
 const poses=[]
 w.CatRig.draw=(_,pose)=>poses.push(pose)
 w.muciSheet(grid)
 const first=poses.splice(0)
 assert.equal(first.length,16)
 const byName=Object.fromEntries(names.map((n,i)=>[n,first[i]]))
 assert.equal(new Set(first.map(p=>JSON.stringify(p))).size,16)
 for(const [n,left,right] of [['pawLeft',true,false],['pawRight',false,true],['pawBoth',true,true]]){
   assert.equal(byName[n].legFL.y>40,left,n)
   assert.equal(byName[n].legFR.y>40,right,n)
 }
 assert(byName.spinFall.fx.stars>0 && byName.spinFall.eyes.dizzy>0)
 assert(byName.purr360.fx.hearts>0 && byName.meow.fx.meow>0)
 w.muciSheet({...grid,playing:true})
 assert.deepEqual(poses.splice(0),first)
 w.muciSheet({...grid,elapsed:.18})
 assert.notDeepEqual(poses.splice(0),first)
 const surface=w.document.createElement
 w.document.createElement=()=>({...surface(),toDataURL:()=>'png'})
 w.muciOverview(names.map(n=>[n,n]))
 assert.deepEqual(poses.filter((_,i)=>i%2),first)
})
test('图鉴逐帧覆盖 16 个动作的 446 帧，8 个单次动作均可停在结束姿势',()=>{
 const {w}=page(true)
 const {names,clips}=w.CatClips
 const state={width:600,height:420,direction:5,black:'orange',playing:false,rate:1}
 let frames=0,ends=0
 w.CatRig.draw=()=>{}
 for(const [action,name] of names.entries()){
   const c=clips[name],pose=c.pose
   let phase
   c.pose=(u,yaw)=>{phase=u;return pose(u,yaw)}
   for(let i=0;i<c.frames;i++){
     phase=undefined
     w.muciSheet({...state,action,elapsed:i*c.duration/c.frames})
     const expected=i/(c.loop?c.frames:c.frames-1)
     assert.ok(Math.abs(phase-expected)<1e-9,name+' '+i+': '+phase)
     frames++
   }
   if(phase===1)ends++
   w.muciSheet({...state,action,elapsed:c.duration*.999999})
   if(!c.loop)assert.equal(phase,1)
   w.muciSheet({...state,action,playing:true,elapsed:c.duration*.3137})
   assert.ok(Math.abs(phase-.3137)<1e-9)
   c.pose=pose
 }
 assert.deepEqual([names.length,frames,ends],[16,446,8])
})
test('图鉴条纹跟随设置，导出成功或失败均不改变当前品种和颜色',()=>{
 const {w}=page(true)
 const {CatRig:R,CatClips:C}=w,labels=C.names.map(n=>[n,n])
 const shown={orange:{on:true,ink:'#123456'}}
 const exported={orange:{on:true,ink:'#654321'}}
 const painted=[]
 R.draw=()=>painted.push(R.COATS.orange.stripe)
 w.muciSheet({width:600,height:420,direction:5,black:'dog',playing:false,action:5,elapsed:0,stripes:shown})
 assert.equal(painted.pop(),'#123456')
 const surface=w.document.createElement
 w.document.createElement=()=>({...surface(),toDataURL:()=> 'png'})
 const check=()=>assert.deepEqual([R.coat,C.animal,R.COATS.orange.stripe],['dog','dog','#123456'])
 assert.equal(w.muciOverview(labels,false,exported),'png')
 assert.equal(painted.length,32)
 assert.ok(painted.every(x=>x==='#654321'));check()
 assert.equal(w.muciOverview(labels),'png')
 assert.equal(painted.at(-1),'#123456');check()
 R.draw=()=>{throw Error('export test')}
 assert.throws(()=>w.muciOverview(labels,false,exported),/export test/)
 check()
})
// Repeat each gesture with the actual bridge and controller, including cancellation.
test('动作原理放大不改变试玩场大小，关节、脚掌和指针在缩放和四角移动后仍对齐',()=>{
 const p=page(true),w=p.w,a=w.muciPlay
 const layers={joints:true,path:true,targets:true}
 let body,overlay
 const draw=w.CatRig.draw,joints=w.muciJoints
 w.CatRig.draw=(g,pose,opts)=>{
   const xy=p.main.style.transform.match(/translate3d\(([^p]+)px,([^p]+)px/)
   body={x:+xy[1]+opts.x,y:+xy[2]+opts.y,scale:opts.scale,pose}
   return draw(g,pose,opts)
 }
 w.muciJoints=(g,pose,opts)=>{
   overlay={...opts,pose,feet:joints(g,pose,opts)}
   return overlay.feet
 }
 for(const [width,height,dpr] of [[890,489,2],[790,424,1.25],[1080,567,1.75]]){
   Object.assign(w,{innerWidth:width,innerHeight:height,devicePixelRatio:dpr});p.resize()
   for(const size of [.4,.64,1.4]){
     a.configure('black',size,layers,{audio:false})
     a.place(width*.43,height*.66,true);p.step(3)
     assert(body.scale>size)
     if(size===.64)assert.equal(body.scale,1.6)
     const k=body.scale
     for(const x of [1,width-1])for(const y of [1,height-1]){
       a.move(x,y);p.step(44)
       assert.equal(w.probeHot.x,x);assert.equal(w.probeHot.y,y)
       assert.equal(body.scale,k);assert.equal(body.scale,overlay.scale)
       assert.equal(body.pose,overlay.pose)
       assert(Math.hypot(body.x-overlay.x,body.y-overlay.y)<1e-6)
       const rig=w.CatRig.solve(body.pose)
       for(const joint of [rig.earL.tip,rig.earR.tip,rig.head,...rig.tail]){
         const j=w.CatRig.project(joint),u=body.x+j.x*k,v=body.y+j.y*k
         assert(u>0&&u<width&&v>0&&v<height)
       }
       for(const [leg,foot] of Object.entries(overlay.feet)){
         const j=w.CatRig.project(rig[leg].foot)
         assert(Math.hypot(body.x+j.x*k-foot.x,body.y+j.y*k-foot.y)<1e-6)
       }
     }
     a.configure('black',size,{...layers,joints:false},{audio:false})
     p.step();assert.equal(body.scale,k)
   }
 }
 a.configure('black',.64,null,{audio:false});a.place(300,200,true);p.step()
 assert.equal(body.scale,.64)
})
test('试玩场改大小无需再移动，模型、爪印和画布一起刷新',()=>{
 const p=page(true),a=p.w.muciPlay
 for(const [size,body,mark] of [[.64,320,81],[.4,200,65],[1.4,700,121],[.64,320,81]]){
   a.configure('black',size,null,{audio:false,mark:'paw'});p.step(2)
   assert.deepEqual([p.main.width,p.appended.at(-1).width],[body,mark])
 }
})
test('试玩场拖球时取消不会变成抛球',()=>{
 const p=page(true),a=p.w.muciPlay
 a.configure('black',.64,null,{audio:false});a.place(300,200,true);p.step(3)
 const b=p.run('yarn.b'),c=p.run('yarn.center()')
 a.down(c.x,c.y,'yarn')
 for(let j=0;j<9;j++){a.move(c.x+j*12,c.y,true);p.step()}
 assert(Math.hypot(b.vx,b.vz)>100)
 a.cancel()
 const x=b.x,z=b.z
 p.step(12)
 assert.deepEqual([b.vx,b.vz,b.x,b.z],[0,0,x,z])
})
for(const stop of ['continue','cancel','release','disable'])test('转晕期间开始普通拖拽 '+stop,()=>{
 const p=page();p.point();p.run("cat.trigger('spinFall')");p.step(4)
 const send=(x,a='')=>p.w.input(x,200,'black',.64,a,0,0)
 assert.equal(p.run('cat.state'),'spinFall')
 send(300,'hold');p.step(3)
 if(stop==='cancel'||stop==='release')send(300,stop)
 if(stop==='disable'){p.w.desktopOptions({off:['drag']});p.w.desktopOptions({})}
 for(let i=0;i<255;i++){send(300+i*.1);p.step()}
 assert.equal(p.run('!!cat.update(.016,performance.now()).grip?.on'),stop==='continue')
 send(335,'release');p.step(15)
 assert.equal(p.run('!!cat.update(.016,performance.now()).grip?.on'),false)
})
test('试玩场普通拖动阈值与桌面一致，长按、松开和取消均生效',()=>{
 const p=page(true),a=p.w.muciPlay
 let count=0
 p.run('cat').grab=()=>{count++;return true}
 a.down(300,200,'left');a.move(304,200,true);assert.equal(count,0)
 a.move(304.5,200,true);assert.equal(count,1);a.up(310,200)
 a.down(310,200,'left');p.step(12);assert.equal(count,1);p.step(3);assert.equal(count,2)
 a.up(310,200)
 a.down(310,200,'left');a.cancel();p.step(16);assert.equal(count,2)
 a.down(310,200,'left');a.up(310,200);p.step(16);assert.equal(count,2)
 a.down(310,200,'left');a.leave();p.step(16);assert.equal(count,2)
 a.down(310,200,'left');a.configure('black',.64,{}, {off:['drag']});a.configure('black',.64,{},{});p.step(16)
 assert.equal(count,2)
})
test('试玩演示遵循开关，包括已排队尚未播放的动作，图鉴保留全部 16 项',()=>{
 const p=page(true),a=p.w.muciPlay,c=p.run('cat'),calls=[]
 c.trigger=id=>calls.push(id)
 a.trigger('purr360')
 a.configure('black',.64,{}, {off:['click','drag','purr','scroll','shake','rest','meow']})
 p.step(3)
 const allowed=['walk','run','loading','idle']
 for(const id of p.w.CatClips.names)a.trigger(id)
 assert.deepEqual(calls.sort(),allowed.sort());assert.equal(p.w.CatClips.names.length,16)
 a.configure('black',.64,{},{});a.trigger('roll');assert.equal(calls.at(-1),'roll')
})
test('125% 和 175% 等倍率下毛线球图层原点落在物理像素上',()=>{
 const p=page(false,1.25);p.point();p.w.pinBall(true)
 for(const d of [1.25,1.75,1.33,2,1]){
   p.w.devicePixelRatio=d;p.step(2)
   const el=p.run('ballCanvas')
   assert.equal(el.style.zIndex,'0')
   assert.equal(p.run('canvas.style.zIndex'),'1')
   const xy=el.style.transform.match(/translate3d\(([^p]+)px,([^p]+)px,/)
   for(const v of xy.slice(1))assert(Math.abs(v*d-Math.round(v*d))<1e-7,d+' '+v)
 }
})
test('图鉴暂停时仅改变屏幕倍率也会重新绘制',()=>{
 const p=page(true),w=p.w;let change
 w.matchMedia=q=>({addEventListener:(name,f)=>{if(name==='change')change=f}})
 const state={width:600,height:420,direction:5,black:'orange',playing:false,action:8,elapsed:.1}
 w.muciSheet(state)
 assert.equal(p.main.width,1200)
 w.devicePixelRatio=1.25;change?.();assert.equal(p.main.width,750)
 w.devicePixelRatio=1.5;change?.();assert.equal(p.main.width,900)
 w.muciSheet(null);w.devicePixelRatio=2;change?.();assert.equal(p.main.width,900)
})
test('呼噜已开始后再次试听，上一段应先停止',()=>{
 const {s,to,log}=audio()
 to(160);s.preview();to(260);s.preview()
 assert.deepEqual(log,['web+','web-','web+'])
})
test('Mac 试玩点击演示不会在动画播放时转为长按',()=>{
 const p=page(true),a=p.w.muciPlay
 const swift=read('Sources/LabCanvas.swift')
 assert.match(swift,/muciPlay\.down\([^\n]+;muciPlay\.up\(/)
 const c=p.run('cat'),actions=[]
 c.grab=()=>{actions.push('grab');return true}
 c.press=side=>actions.push(side)
 for(const side of ['left','right','both']){
   a.down(285,200,side);a.up(285,200);p.step(28)
 }
 assert.deepEqual(actions,['left','right','both'])
})
test('每次重建桌面控制器只发送一次首帧通知，切换同物种毛色不重复',()=>{
 const p=page()
 for(const id of ['black','orange','dog','black','orange'])p.point(48,id)
 p.step(12)
 assert.equal(p.messages.filter(m=>m==='drawn').length,3)
 p.w.muciStop()
 p.point(48,'orange')
 assert.equal(p.messages.filter(m=>m==='drawn').length,4)
})
test('无可用音频设备时仍可启动桌面，设备恢复后可重新启用声音',()=>{
 const p=page()
 let opened=0
 p.w.AudioContext=class{constructor(){opened++;throw Error('Audio device unavailable')}}
 p.w.desktopOptions({audio:true})
 p.point()
 assert(p.messages.includes('drawn'))
 assert.equal(opened,1)
 p.w.AudioContext=class extends audio().w.AudioContext {
   constructor(){super();opened++}
   resume(){this.state='running'}
 }
 p.w.atob=()=>'';p.w.setTimeout=()=>0
 p.w.desktopOptions({audio:true})
 assert.equal(opened,2)
 assert(p.run('sound.diagnostics().running && !sound.diagnostics().muted'))
 p.w.desktopOptions({audio:false})
})
test('一个录音解码失败时，其他音效和桌面仍能继续启动',()=>{
 const p=page()
 let count=0
 p.w.AudioContext=class extends audio().w.AudioContext {
   decodeAudioData(b,done){if(++count===1)throw Error('invalid buffer');done({})}
 }
 p.w.atob=()=>'';p.w.setTimeout=f=>f()
 p.w.desktopOptions({audio:true})
 p.point()
 assert(p.messages.includes('drawn'))
 assert(count>3)
 assert.equal(p.run('sound.diagnostics().decoded'),count-1)
})
test('长帧前半步报错后唤醒阈值仍可恢复',()=>{
 const p=page()
 p.point();p.step(410)
 const c=p.run('cat'),before=p.w.CatController.TUNE.wakePx
 assert.equal(c.state,'sleep')
 c.update=()=>{throw Error('interrupt update')}
 assert.throws(()=>p.run('tick(performance.now()+95)'),/interrupt update/)
 assert.equal(p.w.CatController.TUNE.wakePx,before)
})
test('已取消的试玩抓球不会在下一次演示中保留抛出速度',()=>{
 const p=page(true),a=p.w.muciPlay
 a.configure('black',.64,null,{audio:false});a.place(300,200,true);p.step(3)
 const toy=p.run('yarn'),c=toy.center()
 a.down(c.x,c.y,'yarn')
 a.move(c.x+95,c.y,true);p.step(4)
 assert(Math.hypot(toy.b.vx,toy.b.vz)>60)
 a.place(300,200)
 assert.equal(p.run('yarn'),toy)
 assert.deepEqual([toy.b.vx,toy.b.vz],[0,0])
})
test('Mac 首帧等候窗口和屏幕倍率，收到新鼠标位置后仍按正确倍率落点',()=>{
 const p=page(false,1)
 p.w.muciExpectedViewport={width:1440,height:900,dpr:2}
 p.point(48,'black',1100,710)
 assert(!p.messages.includes('drawn'))
 p.w.innerWidth=1440;p.w.innerHeight=900;p.step(2)
 p.point(48,'black',1120,755)
 assert(!p.messages.includes('drawn'))
 p.w.devicePixelRatio=2;p.step(2)
 assert.equal(p.messages.filter(t=>t==='drawn').length,1)
 assert.deepEqual([p.main.width,p.main.height],[320,301])
 assert.deepEqual([p.w.probeHot.x,p.w.probeHot.y],[1120,755])
})
test('Mac 只变倍率、只变视口、同倍率与分数取整分别正确',()=>{
 for(const [d,w,h,draw] of [[1,800,600,false],[2,800,500,false],[2,800,600,true],[2,799.75,600.25,true]]){
  const p=page()
  p.w.muciExpectedViewport={width:w,height:h,dpr:d};p.point()
  assert.equal(p.messages.includes('drawn'),draw)
 }
})
test('Mac 等待超时仍能绘制，之后真实倍率到达会重绘',()=>{
 const p=page(false,1)
 p.w.muciExpectedViewport={width:1440,height:900,dpr:2}
 p.point(48,'black',1100,710)
 assert(!p.messages.includes('drawn'))
 p.step(24)
 assert(p.messages.includes('drawn'))
 assert.equal(p.main.width,160)
 p.w.devicePixelRatio=2;p.w.innerWidth=1440;p.w.innerHeight=900;p.step()
 assert.deepEqual([p.main.width,p.main.height],[320,301])
 assert.deepEqual([p.w.probeHot.x,p.w.probeHot.y],[1100,710])
})
test('Mac 停止等待后不会重放旧屏首帧',()=>{
 const p=page()
 p.w.muciExpectedViewport={width:1440,height:900,dpr:1}
 p.point()
 p.w.muciStop();p.step(40)
 assert(!p.messages.includes('drawn'))
 p.w.muciExpectedViewport={width:800,height:600,dpr:2}
 p.point()
 assert.equal(p.messages.filter(t=>t==='drawn').length,1)
})
test('Mac 桌面首帧、心跳、球、脚本错误均走当前页面的消息通道',()=>{
 const p=page(),seen=[]
 p.w.muciReport=t=>seen.push(t)
 p.point();p.w.pinBall(true);p.step(225);p.w.onerror('test')
 assert(seen.includes('drawn')&&seen.includes('error:test'))
 for(const k of ['fps ','ball '])assert(seen.some(v=>v.startsWith(k)))
 assert.deepEqual(p.messages,['ready'])
})
test('Mac 试玩隐藏时取消抓球并暂停，换外观后恢复只有一个动画循环',()=>{
 const p=page(true),a=p.w.muciPlay
 a.configure('black',.64,null,{audio:false});a.place(300,200,true);p.step(3)
 const c=p.run('yarn.center()')
 a.down(c.x,c.y,'yarn');a.move(c.x+80,c.y,true);p.step(3)
 assert(p.run('held'));a.visible(false);a.visible(false)
 assert(!p.run('held'));assert.equal(p.jobs(),0)
 a.configure('dog',.72,null,{audio:false});a.place(300,200,true)
 p.step(30);assert.equal(p.jobs(),0)
 a.visible(true);a.visible(true)
 assert.equal(p.jobs(),1);p.step(5)
 assert.equal(p.jobs(),1);assert.equal(p.w.CatRig.coat,'dog')
 assert.equal(p.main.width,360)
})
test('Mac 已隐藏的关节页不播放动作或抢占声音',()=>{
 const p=page(true),a=p.w.muciPlay,events=[]
 p.w.muciReport=t=>events.push(t)
 p.step(4);assert(events.some(t=>t.startsWith('play ')))
 const n=events.length
 a.visible(false)
 p.run("window.audioCalls=[];sound.set=on=>audioCalls.push(on)")
 a.configure('black',.64,{joints:true},{audio:true});a.audioFocus(true)
 a.down(300,200,'left');a.trigger('roll');a.scroll(310,210,0,50);p.step(24)
 assert(!p.w.audioCalls.some(Boolean))
 assert.equal(p.jobs(),0);assert.equal(events.length,n)
 a.visible(true);p.step(5)
 assert(!['roll','pawLeft','stretch'].includes(p.run('cat.state')))
 assert.equal(p.jobs(),1)
})
for (const manual of [false,true])test('关闭音量反应时'+(manual?'保留手动试听':'取消还在解码的自动叫声'),()=>{
 const p=page(),q=audio();p.point()
 p.w.AudioContext=q.w.AudioContext;p.w.setTimeout=q.w.setTimeout;p.w.atob=q.w.atob
 p.w.desktopOptions({audio:true})
 p.w.muciMeow(1,manual);q.to(20)
 p.w.desktopOptions({audio:true,off:['meow']});q.to(600)
 assert.deepEqual(q.log,manual?['web+']:[])
})
test('关闭后又开启音量反应不会重放自动叫声第二段',()=>{
 const p=page(),q=audio();p.point()
 p.w.AudioContext=q.w.AudioContext;p.w.setTimeout=q.w.setTimeout;p.w.atob=q.w.atob
 p.run("CatSounds.voices.cat.again=.36")
 p.w.desktopOptions({audio:true});q.to(300)
 p.w.muciMeow(1);q.to(330)
 assert.deepEqual(q.log,['web+'])
 p.w.desktopOptions({audio:true,off:['meow']})
 assert.deepEqual(q.log,['web+','web-'])
 p.w.desktopOptions({audio:true});q.to(1000)
 assert.deepEqual(q.log,['web+','web-'])
})
test('切屏等待中再次换屏，按新目标独立等候且不被重复配置延期',()=>{
 const p=page(false,1)
 p.w.muciExpectedViewport={width:1440,height:900,dpr:2}
 p.point();p.step(16)
 for(let i=0;i<8;i++){p.w.muciExpectedViewport={width:1920,height:1080,dpr:2};p.step()}
 assert(!p.messages.includes('drawn'))
 for(let i=0;i<17;i++){p.w.muciExpectedViewport={width:1920,height:1080,dpr:2};p.step()}
 assert.equal(p.messages.filter(m=>m==='drawn').length,1)
})
test('试玩场连续收窄再放宽时恢复真实鼠标位置，不需要额外移动',()=>{
 const p=page(true)
 p.step(2);p.w.muciPlay.move(710,560);p.step(2)
 p.w.innerWidth=400;p.w.innerHeight=300;p.resize()
 p.w.innerWidth=800;p.w.innerHeight=600;p.resize()
 p.step(2)
 assert.deepEqual([p.w.probeHot.x,p.w.probeHot.y],[710,560])
})
test('试玩场隐藏时的空窗口不会把毛线球移到左上角',()=>{
 const p=page(true),a=p.w.muciPlay
 a.configure('black',.64,null,{});a.place(300,200,true);p.step(3)
 const ball=p.run('yarn'),expected=ball.center()
 a.visible(false)
 p.w.innerWidth=0;p.w.innerHeight=0;p.resize()
 p.w.innerWidth=800;p.w.innerHeight=600;p.resize()
 a.visible(true);p.step(2)
 assert.deepEqual(ball.center(),expected)
})
for(const kind of ['drag','dragTail']) test('桌面持球时调整大小，球与手同步重绘 '+kind,()=>{
 const p=page()
 p.point();p.w.pinBall(true);p.step(2)
 const toy=p.run('yarn'),center=toy.center(),end=toy.b.tail.at(-1)
 const x=kind==='drag'?center.x:end.x,y=kind==='drag'?center.y:end.z*p.run('sin')
 p.w.input(x,y,'black',.64,kind);p.step(15)
 p.w.input(x,y,'black',1.4,'');p.step(2)
 assert.equal(toy,p.run('yarn'))
 assert(p.run("held"));assert(Math.abs(toy.b.r-17*1.4)<1e-6)
 p.w.input(x,y,'black',1.4,'cancel');p.step(3)
 assert(!p.run('held'));assert.equal(p.w.muciToyHit(...Object.values(toy.center())),'body')
})
for(const pcm of [false,true])test('关闭自动音量音效后撤销已提交的'+(pcm?'原生离线声源':'网页声源')+'，手动试听保留',()=>{
 const {w,s,to,context,log}=audio()
 to(120)
 if(pcm){
   context.state='suspended'
   w.catPCM={start(){log.push('pcm+');return {stop(){log.push('pcm-')}}},stop(){}}
 }
 const prefix=pcm?'pcm':'web'
 s.meow(1,true)
 assert.deepEqual(log,[prefix+'+'])
 s.cancelAutomaticVoice();s.cancelAutomaticVoice()
 assert.deepEqual(log,[prefix+'+',prefix+'-'])
 s.preview();s.cancelAutomaticVoice()
 assert.deepEqual(log,[prefix+'+',prefix+'-',prefix+'+'])
})
test('已关闭的音频上下文在重新启用时重建，之前的解码回调不能提前播放',()=>{
 const {w,s,to,context,log}=audio()
 to(35);context.state='closed'
 s.set(true);s.meow(1,true)
 to(110);assert.deepEqual(log,[])
 to(300);assert.deepEqual(log,['web+'])
})
test('桌面短暂无尺寸时不误报首帧，恢复后新球和已放出的球保持正常位置',()=>{
 const p=page()
 p.w.innerWidth=0;p.w.innerHeight=0;p.point()
 p.w.pinBall(true);p.step(2)
 assert(!p.messages.includes('drawn'))
 p.w.innerWidth=800;p.w.innerHeight=600;p.step(2)
 assert(p.messages.includes('drawn'))
 const b=p.run('yarn'),center=b.center()
 assert(Math.abs(center.x-398)<.001)
 p.w.innerWidth=0;p.w.innerHeight=0;p.step(2)
 p.w.innerWidth=800;p.w.innerHeight=600;p.step(2)
 assert.deepEqual(b.center(),center)
})
test('试玩场持球时调整大小，双爪抓握高度随半径变化',()=>{
 const p=page(true),a=p.w.muciPlay
 a.configure('black',.64,null,{});a.place(300,200,true);p.step(3)
 p.run('const oldGrab=cat.grab;cat.grab=o=>{window.gripOffset=o.dy;return oldGrab(o)}')
 const c=p.run('yarn.center()')
 a.down(c.x,c.y,'yarn');p.step(4)
 const before=p.w.gripOffset
 a.configure('black',1.28,null,{});p.step(4)
 assert(Math.abs(before*2-p.w.gripOffset)<1e-6)
 assert(p.run('held'))
 a.cancel()
})
test('试玩场静止和睡眠中连续调节大小固定落点，恢复互动后定位不偏移',()=>{
 for(const delay of [150,1100]){
  const p=page(true),a=p.w.muciPlay
  a.configure('black',.64,null,{audio:false});a.place(320,260,true)
  p.run('const beforePaint=paintCat;paintCat=p=>{beforePaint(p);window.projection=[p.x,p.y,p.state,p.scale]}')
  p.step(delay)
  const [x,y]=p.w.projection
  if(delay===1100)assert.equal(p.w.projection[2],'sleep')
  for(const size of [48.75,105,30,51,50,49,48,35,71,37,105]){
    a.configure('black',size/75,null,{audio:false})
    p.step(3)
    const [cx,cy,,k]=p.w.projection
    assert(Math.hypot(cx-x,cy-y)<.001,'stationary scale drift')
    assert.equal(k,size/75)
  }
  a.move(470,290);p.step(30)
  assert.equal(p.w.probeHot.x,470);assert.equal(p.w.probeHot.y,290)
  assert(Math.hypot(p.w.projection[0]-x,p.w.projection[1]-y)>50)
  a.down(410,275,'left');a.up(410,275);p.step(4)
  assert.equal(p.w.probeHot.x,410);assert.equal(p.w.probeHot.y,275)
 }
})
test('动态时钟不叠加 RAF，睡眠低频，输入立即恢复，隐藏时彻底取消',()=>{
  const p=page(true), w=p.w, play=w.muciPlay
  const timers=new Map, tasks=[]
  let id=0
  w.setTimeout=fn=>{timers.set(++id,fn);return id}
  w.clearTimeout=k=>timers.delete(k)
  w.queueMicrotask=f=>tasks.push(f)
  const flush=()=>{while(tasks.length)tasks.shift()()}
  const rate=()=>p.messages.filter(v=>v.startsWith('cadence ')).at(-1)
  play.visible(true,true)
  flush()
  assert.equal(rate(),'cadence motion')
  assert.equal(p.jobs(),0)
  for(let i=0;i<360;i++){
    p.step();play.pulse()
    assert.equal(p.jobs(),0)
    assert.equal(timers.size,1)
  }
  assert.equal(p.run('cat.state'),'sleep')
  assert.equal(rate(),'cadence 15')
  p.step(2)
  play.move(406,311)
  flush()
  assert.equal(rate(),'cadence motion')
  assert.equal(p.run('performance.now()-last'),0)
  const stamp=p.run('last')
  play.pulse()
  assert.equal(p.run('last'),stamp)
  // An interrupted link hands off to RAF only until native delivery returns.
  p.step(4)
  const [key,job]=timers.entries().next().value
  timers.delete(key);job()
  assert.equal(p.jobs(),1)
  p.step(2)
  assert.equal(p.jobs(),1)
  play.pulse()
  assert.equal(p.jobs(),0)
  play.visible(false,true)
  assert.equal(timers.size,0)
  assert.equal(p.jobs(),0)
  const stopped=p.run('last')
  p.step(6);play.move(0,0);play.pulse();flush()
  assert.equal(p.run('last'),stopped)
  play.visible(true,true);flush();p.step(1);play.pulse()
  assert.equal(rate(),'cadence motion')
  assert.equal(p.jobs(),0)
  assert.equal(timers.size,1)
})

test('不同屏幕刷新间隔不误丢正常帧，同一时刻不重复绘制',()=>{
  const p=page(true), w=p.w, play=w.muciPlay
  let now=1000, id=0
  w.performance.now=()=>now
  w.setTimeout=()=>++id; w.clearTimeout=()=>{}
  w.queueMicrotask=f=>f()
  play.visible(true,true)
  p.run('let painted=0;const originalPaint=paintCat;paintCat=p=>{painted++;originalPaint(p)}')
  for(const hz of [60,90,120,144,165,240,360,480,540,60]){
    for(let i=0;i<12;i++){
      now+=1000/hz
      play.move(320+i*4,245)
      const count=p.run('painted')
      play.pulse(hz);play.pulse(hz)
      assert.equal(p.run('painted'),count+1,'Hz '+hz)
      assert.equal(p.jobs(),0)
    }
  }
  play.visible(false,true)
})


test('新版主页在四角保留猫头与真实指针，开关侧栏不重建动画，初始毛线球避开播放条',()=>{
 const p=page(true),w=p.w,a=w.muciPlay
 p.run('const paintBase=paintCat;paintCat=p=>{paintBase(p);const h=CatRig.project(CatRig.solve(p.pose).head);window.headPos=[p.x+p.scale*h.x,p.y+p.scale*h.y];window.ground=[p.x,p.y]}')
 for(const size of [.4,.64,1.4]){
   a.configure('black',size,null,{audio:false},true)
   a.place(330,280,true);p.step(3)
   const rig=p.run('cat')
   for(const [width,height] of [[904,519],[590,549],[476,424],[790,394],[904,519]]){
      Object.assign(w,{innerWidth:width,innerHeight:height});p.resize({type:'resize'});p.step(6)
      assert.equal(p.run('cat'),rig)
      assert(Math.abs(w.ground[0]-width/2)<1e-5 && Math.abs(w.ground[1]-height*.605)<1e-5)
      assert(p.run('yarn.center().y+yarn.b.r')<height-101)
   }
   for(const x of [1,903])for(const y of [1,518]){
      a.move(x,y);p.step(53)
      assert.equal(w.probeHot.x,x);assert.equal(w.probeHot.y,y)
      const [cx,cy]=w.headPos
      assert(cx>0&&cx<904&&cy>0&&cy<519)
   }
 }
})

test('主页开关原理共用当前场景，16 个动作标注与展示姿势同步',()=>{
 const p=page(true), w=p.w,a=w.muciPlay
 a.configure('black',.64,null,{audio:false},true)
 a.place(306,302,true)
 p.run('const drawHome=paintCat;paintCat=p=>{drawHome(p);window.p=p}')
 p.step(4)
 const cat=p.run('cat'), toy=p.run('yarn'), scale=w.p.scale
 const guides={path:true,targets:true,joints:true,details:true}
 a.nativeVisible(true)
 for(let i=0;i<16;i++) {
   a.showPreview({action:i,playing:false,elapsed:0.22,rate:1,direction:5})
   p.step(2)
   const pos=[w.p.x,w.p.y,w.p.scale]
   const body=JSON.stringify(w.p.pose)
   for(const flag of [true,false,true,false]){
     a.setGuides(flag?guides:null);p.step(2)
     assert.equal(p.run('cat'),cat);assert.equal(p.run('yarn'),toy)
     assert.deepEqual([w.p.x,w.p.y,w.p.scale],pos)
     assert.equal(JSON.stringify(w.p.pose),body)
     assert.equal(w.p.displayAction,w.CatClips.names[i])
     assert.equal(!!w.p.contacts,flag)
     assert.equal(!!w.p.marks,flag)
     if(flag)assert(w.p.marks.every(Number.isFinite))
   }
 }
 a.showPreview({action:-1,playing:false,elapsed:0,rate:1,direction:5})
 a.setGuides(guides)
 p.step(2)
 assert.equal(w.p.scale,scale)
 a.setGuides({...guides,joints:false,path:false})
 a.down(260,334,'both');a.up(260,334);p.step(4)
 assert.equal(w.p.contacts,undefined)
 assert.equal(w.p.marks[0],0)
 assert.equal(w.p.marks.length,12)
 a.nativeVisible(false)
 a.move(355,315);p.step(2)
 assert(!w.p.marks)
 assert.equal(p.run('cat'),cat);assert.equal(p.run('yarn'),toy)
})
test('自然趴下不会提前降档，Z 跟随头部，暂停、回到网页和唤醒无残影',()=>{
 const p=page(true),w=p.w,a=w.muciPlay
 let t=1000
 w.performance.now=()=>t
 w.setTimeout=()=>1;w.clearTimeout=()=>{};w.queueMicrotask=f=>f()
 a.configure('black',.64,null,{audio:false},true)
 a.place(330,280,true)
 a.nativeVisible(true)
 p.run('const originalPaint=paintCat;paintCat=p=>{originalPaint(p);window.lastP=p}')
 const rate=()=>p.messages.filter(v=>v.startsWith('cadence ')).at(-1)
 a.visible(true,true)
 let count=0,fade=0
 while(t<6700){
   const r=rate()
   t+=1000/(r==='cadence motion'?120:Number(r.split(' ')[1]))
   a.pulse(120)
   const frame=w.lastP
   if(frame.state==='lieDown'){
     assert.equal(rate(),'cadence motion')
     count++
     if(frame.pose.fx.zzz>.01){
       assert.equal(frame.nap[5],frame.pose.fx.zzz)
       assert(frame.nap.every(Number.isFinite))
       fade++
     }
   }
 }
 assert(count>150 && fade>=12,'lieDown frames '+count+' fade '+fade)
 assert.equal(rate(),'cadence 15')
 assert.equal(w.lastP.nap.length,7)
 assert.equal(w.lastP.nap[5],1)
 a.setGuides({path:true,joints:true,targets:true,details:true})
 t+=80;a.pulse(120)
 assert(w.lastP.nap && w.lastP.marks)
 a.showPreview({action:6,playing:false,direction:5,elapsed:.24,rate:1})
 t+=80;a.pulse(120)
 assert(!w.lastP.nap && w.lastP.pose.fx.zzz>.01)
 a.showPreview({action:-1,playing:false,direction:5,elapsed:0,rate:1})
 a.nativeVisible(false)
 for(let i=0;i<80;i++){t+=10;a.pulse(120)}
 assert(!w.lastP.nap)
 assert.equal(rate(),'cadence motion')
 a.nativeVisible(true);a.move(600,250)
 for(let i=0;i<48;i++){t+=10;a.pulse(120)}
 assert(!w.lastP.nap && w.lastP.state!=='sleep')
 a.visible(false,true)
})
test('宠物位图收掉透明空白后原点对齐且像素不丢失，覆盖边界、跨行和空白帧',()=>{
 for (const dpr of [1,1.25,1.5,1.9/1.6,2]) {
   const p=page(true,dpr), w=p.w,a=w.muciPlay
   w.btoa=s=>Buffer.from(s,'binary').toString('base64')
   w.setTimeout=()=>1;w.clearTimeout=()=>{};w.queueMicrotask=f=>f()
   a.configure('black',.64,null,{audio:false},true)
   a.place(330,280,true)
   a.visible(true,true);a.nativeVisible(true)
   for(const pattern of ['tight','edges','rows','empty','entire','sparse','streaks','alpha']) {
     let source
     p.main.getContext('2d').getImageData=(x,y,width,height)=>{
       const u=new Uint32Array(width*height)
       if(width===p.main.width && height===p.main.height){
         const ink=0xff1296ee,mid=width*Math.floor(height/2)+Math.floor(width/2)
         if(pattern==='tight') {u[mid]=ink;u[mid-2*width+2]=ink}
         if(pattern==='edges') {u[0]=ink;u[u.length-1]=ink}
         if(pattern==='rows') u.fill(ink,2*width-2,3*width+2)
         if(pattern==='entire') u.fill(ink)
         if(pattern==='streaks') for(let j=0;j<u.length;j+=57){
           u.fill(ink,j,j+15);u.fill(0xffbca711,j+15,j+32)
           u.fill(0xff010101,j+32,j+35);u.fill(ink,j+37,j+47)
           u[j+49]=ink
         }
         if(pattern==='alpha')for(let j=0;j<u.length;j++)u[j]=j%40>12?0x800040f0:0xff000010+j%10

         if(pattern==='sparse') for(let j=257;j<u.length;j+=127)u[j]=ink
         source=u
       }
       return {data:new Uint8ClampedArray(u.buffer)}
     }
     p.step()
     const [ratio,left,top,data]=a.nativeFrame(120)
     const [cx,cy]=p.run('[canvasX,canvasY]')
     const dx=(left-cx)*ratio,dy=(top-cy)*ratio
     assert(Math.abs(dx-Math.round(dx))<1e-6 && Math.abs(dy-Math.round(dy))<1e-6)
     const bytes=Buffer.from(data,'base64')
     const packet=new Uint32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
     const [width,height]=packet,restored=new Uint32Array(source.length)
     assert(height>0 && width>0 && height+Math.round(dy)<=p.main.height && width+Math.round(dx)<=p.main.width)
     if(pattern==='tight') assert(width*height<source.length*.1)
     for(let i=2;i<packet.length;){
       const at=packet[i++],v=packet[i++],len=v&0x7fffffff,run=v>>>31
       const color=run?packet[i++]:0
       assert(at+len<=width*height)
       for(let j=at;j<at+len;j++){
         const pos=(Math.floor(j/width)+Math.round(dy))*p.main.width+j%width+Math.round(dx)
         restored[pos]=run?color:packet[i++]
       }
     }
     if(pattern==='alpha')for(let j=0;j<source.length;j++)if(source[j]===0x800040f0)source[j]=0x80002078
     if(pattern==='entire')assert.equal(packet.length,5)
     assert.deepEqual(restored,source)
   }
   a.visible(false,true)
 }
})
test('主页移动、回放、拖球、休息和切屏始终按显示器原生比例绘制',()=>{
 const p=page(true,2), w=p.w, a=w.muciPlay
 w.localSpriteOutput=true
 w.setTimeout=()=>1;w.clearTimeout=()=>{};w.queueMicrotask=f=>f()
 a.configure('black',.64,null,{audio:false},true)
 a.place(330,280,true);a.visible(true,true);a.nativeVisible(true)
 const checkFrame=()=>{
   p.step();a.pulse(120)
   assert.equal(p.run('ratio'),w.devicePixelRatio)
   assert.equal(p.main.width,p.run('Math.ceil(250*scaleGoal*devicePixelRatio)'))
   assert.equal(p.main.height,p.run('Math.ceil(235*scaleGoal*devicePixelRatio)'))
   assert.equal(p.run('ballCanvas.width'),Math.round(300*w.devicePixelRatio))
 }
 for(const dpr of [2,1,1.25,1.5,2]){
    w.devicePixelRatio=dpr
    for(let n=0;n<8;n++){a.move(160+20*n,230);checkFrame()}
    a.showPreview({action:1,rate:1,playing:true,elapsed:0,direction:5})
    checkFrame()
    a.showPreview({action:-1,rate:1,playing:false,elapsed:0,direction:5})
    a.down(318,212,'left');a.move(432,233);checkFrame()
    a.up(432,233);a.scroll(408,240,0,10);checkFrame()
 }
 a.place(310,300,true)
 for(let i=0;i<380;i++)checkFrame()
 assert.equal(p.run('cat.state'),'sleep')
 a.move(550,245)
 checkFrame()
 for(const size of [.4,1.4,1.2,.64]){a.configure('black',size,null,{audio:false},true);checkFrame()}
 a.visible(false,true)
})
console.log('Passed',total-failed,'of',total)
if(failed) process.exitCode=1
