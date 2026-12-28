'use strict';
// Replay the shared desktop entry point with simulated WebView layout and frame events.
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const noop = () => {};
function desktop(windows=false,warmProbe,encoderProbe) {
    let now = 1000, serial = 0, next, ball, pose, timer, retirement;
    const messages = [], listeners = [], visibility = [];
    const paint = new Proxy({}, {get: () => noop});
    const surface = () => ({style:{}, getContext:()=>paint, cloneNode:surface});
    const canvas = surface();
    canvas.cloneNode = () => ({...surface(), toDataURL:()=>canvas.toDataURL()});
    const w = vm.createContext({
        muciNativeMotion:!windows, muciMeasuring:true,
        performance:{now:()=>now}, innerWidth:800, innerHeight:600, devicePixelRatio:2,
        document:{querySelector:()=>canvas, body:{append:v=>{ball=v}},
            addEventListener:(type,f)=>{if(type==='visibilitychange')visibility.push(f)}},
        webkit:{messageHandlers:{status:{postMessage:text=>messages.push(text)}}},
        requestAnimationFrame:f=>{assert.ok(!next);next=f;return 1},
        cancelAnimationFrame:()=>{next=null},
        setTimeout:(f,delay)=>{
            const job={f,delay,id:++serial};
            // A release deadline and one render watchdog may coexist.
            if(delay===900){assert.ok(!retirement);retirement=job}
            else {assert.ok(!timer);timer=job}
            return job.id;
        },
        clearTimeout:id=>{
            if(timer?.id===id)timer=null;
            if(retirement?.id===id)retirement=null;
        },
        addEventListener:(type,f)=>{if(type==='resize')listeners.push(f)}
    });
    w.window = w;
    if(windows) w.chrome={webview:{}};
    const run = code => vm.runInContext(code,w);
    for (const [,name] of read('Resources/index.html').matchAll(/<script src="([^"]+)"/g)) {
        const dir = name==='yarn.js' ? 'Vendor/CatCursor/Resources/' :
            ['desktop.js','mixer.js'].includes(name) ? 'Resources/' : 'Vendor/Original/';
        run(read(dir+name));
    }
    run(read('Resources/bridge.js'));
    w.CatRig.draw = noop;
    if (warmProbe) w.document.createElement=()=>({...surface(),toDataURL:warmProbe});
    if (encoderProbe) Object.assign(w,encoderProbe);
    run(read('Resources/desktopUI.js'));
    w.capture = p => { pose=p; };
    run('const realDrawYarn=drawYarn; drawYarn=(p,dt,t)=>{capture(p);realDrawYarn(p,dt,t)}');
    const input = (x,y,scale=.64,action='') => w.input(x,y,'orange',scale,action,0,0);
    function tick(ms=1000/60) {
        const f=next;
        next=null;
        pose=null;
        f(now+=ms);
        return pose;
    }
    function timeout() {
        const {f,delay}=timer;
        timer=null;
        pose=null;
        now+=delay;
        f();
        return pose;
    }
    function resize(width,height) {
        w.innerWidth=width;
        w.innerHeight=height;
        for(const listener of listeners) listener();
    }
    function hide() {
        w.document.hidden=true;
        for (const f of visibility) f();
    }
    function showAfter(ms) {
        now+=ms;
        w.document.hidden=false;
        pose=null;
        for (const f of visibility) f();
        return pose;
    }
    function spaceAfter(ms) {
        now+=ms;
        pose=null;
        w.muciSpaceChanged();
        return pose;
    }
    function alarmAfter(ms, deliver) {
        now+=ms;
        pose=null;
        deliver();
        return pose;
    }
    function nativeAfter(ms) {
        now+=ms;
        pose=null;
        w.muciRecoverFrame();
        return pose;
    }
    return {w,canvas,ball,messages,input,tick,resize,run,timeout,hide,showAfter,spaceAfter,nativeAfter,alarmAfter,
            retiring:()=>!!retirement,deadline:()=>timer?.delay,pending:()=>[!!next,!!timer]};
}

// Exercise the shipping path: measurement mode bypasses the idle timer.
// On Mac, sleeping and sitting must still have a pending display callback.
// The Windows rate limit and the animation's real-time clock are separate.
for (const windows of [false, true]) {
    const d=desktop(windows);
    d.w.muciMeasuring=false;
    d.w.document.hidden=false;
    d.input(400,300);
    const states=new Set();
    for (let i=0;i<460;i++) {
        const p=d.tick();
        if (!p) continue;
        states.add(p.state);
        if (windows && !d.pending()[0]) {
            assert.equal(d.deadline(),p.state==='sleep'?50:25);
            assert.equal(d.timeout(),null);
        } else if (!windows) {
            assert.deepEqual(d.pending(),[true,true]);
            assert.equal(d.run('nap == null'),true);
            assert.ok(d.deadline()<=32.001);
        }
    }
    assert.ok(states.has('sit') && states.has('sleep'));
    if (!windows) {
        assert.equal(d.timeout().state,'sleep');
        assert.equal(d.tick(2),null); // no duplicate after the deadline
        assert.equal(d.tick().state,'sleep');
        d.spaceAfter(7);
        assert.deepEqual(d.pending(),[true,true]);
    }
    d.input(640,420);
    for (let i=0;i<36;i++) d.tick();
    assert.notEqual(d.run('cat.state'),'sleep');
    d.run('setSceneVisible(false)');
    assert.deepEqual(d.pending(),[false,false]);
    d.run('setSceneVisible(true)');
    assert.ok(d.tick());
    d.w.muciStop();
    assert.deepEqual(d.pending(),[false,false]);
}
console.log('PASS uninstrumented desktop idle, sleep, recovery, wake and suspend on Mac and Windows');

// First motion must keep the pending RAF. Exercise both winners of
// the race, including a burst of packets between two display callbacks.
for (const hz of [60,90,120]) for (const starved of [false,true]) {
    const d=desktop();
    Object.assign(d.w,{muciNativeSleep:true,muciMeasuring:false,muciDisplayHz:hz});
    d.w.document.hidden=false;
    d.input(400,300);
    const states=new Set();
    for(let i=0;i<460;i++) {
        const p=d.tick();
        states.add(p.state);
        if (['sit','lieDown'].includes(p.state)) {
            assert.ok(d.deadline() <= (hz>=90 ? 17 : 21)+.001);
        }
    }
    assert.ok(states.has('sit') && states.has('lieDown'));
    assert.equal(d.run('cat.state'),'sleep');
    assert.equal(d.deadline(),32);
    const cancel=d.w.cancelAnimationFrame;
    let cancelled=0;
    d.w.cancelAnimationFrame=id=>{cancelled++;cancel(id)};
    d.input(408,300);
    const pending=d.run('recoveryTimer');
    d.input(409,300);
    assert.equal(d.run('recoveryTimer'),pending);
    assert.equal(cancelled,0);
    assert.ok(d.deadline() <= (hz>=90 ? 9 : 17)+.001);
    const first=starved ? d.timeout() : d.tick(1000/hz);
    assert.notEqual(first.state,'sleep');
    assert.equal(cancelled,starved ? 1 : 0);
    assert.deepEqual(d.pending(),[true,true]);
    if(starved)assert.equal(d.tick(1),null);
    for(let i=0;i<45;i++) {
        const p=d.tick();
        if (p?.state==='wake') assert.ok(d.deadline() <= (hz>=90 ? 17 : 21)+.001);
    }
    d.w.muciStop();
    assert.deepEqual(d.pending(),[false,false]);
}
console.log('PASS sleep entry, first wake, late RAF and duplicate pointer coalescing at 60/90/120 Hz');

// Use the same per-navigation pulse bridge as WKWebView. Its two
// interpolations configure the desktop flag and the document generation.
for (const hz of [60,90,120]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciMeasuring=false;
    d.w.muciDisplayHz=hz;
    const source=read('Sources/CursorWeb.swift').split('let forwarding = """')[1].split('"""')[0];
    d.run(source.replace('\\(extra == "desktopUI")','true').replace('\\(current)','1'));
    d.input(400,300);
    for(let i=0;i<210 && d.run('cat.state')!=='lieDown';i++)d.tick();
    assert.equal(d.run('cat.state'),'lieDown');
    const latest=()=>d.messages.map(m=>m.text).filter(s=>s?.startsWith('rest-pace ')).at(-1);
    if(hz===60) { assert.equal(latest(),undefined);continue; }
    const ticket=Number(latest().split(' ')[1]);
    const pulse=(dt,id)=>d.alarmAfter(dt,()=>d.w.muciRestPulse(id));
    assert.equal(pulse(2,ticket),null);
    assert.equal(pulse(7,ticket).state,'lieDown');
    assert.equal(pulse(9,ticket),null);
    const pending=Number(latest().split(' ')[1]);
    assert.notEqual(pending,ticket);
    d.tick(8);
    assert.equal(pulse(9,pending),null);
    assert.deepEqual(d.pending(),[true,true]);
    d.hide();
    assert.equal(pulse(9,Number(latest().split(' ')[1])),null);
    d.w.muciStop();
    assert.deepEqual(d.pending(),[false,false]);
}
console.log('PASS Mac rest display pulses only at high refresh, stale replies and hidden page');

// Block delivery of both Swift and RAF in the middle of a lie-down.
// The Mac page owns one fallback. An old microtask must not postpone
// its replacement or restart the scene on hide.
for (const hz of [60,90,120]) {
    const d=desktop();
    const queue=[];
    d.w.queueMicrotask=work=>queue.push(work);
    d.w.document.hidden=false;
    d.w.muciMeasuring=false;
    d.w.muciDisplayHz=hz;
    const source=read('Sources/CursorWeb.swift').split('let forwarding = """')[1].split('"""')[0];
    d.run(source.replace('\\(extra == "desktopUI")','true').replace('\\(current)','1'));
    d.input(400,300);
    for(let i=0;i<220 && d.run('cat.state')!=='lieDown';i++)d.tick();
    assert.equal(d.run('cat.state'),'lieDown');
    if(hz===60) { assert.equal(queue.length,0);continue; }
    assert.equal(queue.length,1);
    d.tick(8);
    const prior=d.deadline();
    queue.shift()();
    assert.equal(d.deadline(),prior);
    queue.shift()();
    assert.ok(d.deadline()>=6 && d.deadline()<=1000/hz);
    const id=d.run('restTicket');
    assert.equal(d.timeout().state,'lieDown');
    assert.equal(d.alarmAfter(7,()=>d.w.muciRestPulse(id)),null);
    queue.shift()();
    assert.deepEqual(d.pending(),[true,true]);
    d.tick(10);
    d.hide();
    queue.shift()();
    d.w.muciStop();
    assert.deepEqual(d.pending(),[false,false]);
}
console.log('PASS Mac lie-down timer without RAF or Swift, stale pulses, hide and 60 Hz');

// Report real descent only during the moving part of a lie-down.
for (const hz of [60,120]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciMeasuring=false;
    d.w.muciDisplayHz=hz;
    const src=read('Sources/CursorWeb.swift');
    const forwarding=src.split('let forwarding = """')[1].split('"""')[0];
    d.run(forwarding.replace('\\(extra == "desktopUI")','true').replace('\\(current)','1'));
    d.run(src.split('let settleBridge = """')[1].split('"""')[0]);
    d.input(400,300);
    for(let i=0;i<300;i++)d.tick();
    const bodies=d.messages.map(m=>m.text).filter(s=>s?.startsWith('rest-pace ')&&s.split(' ').length===3).map(s=>+s.split(' ')[2]);
    if (hz===60) assert.equal(bodies.length,0);
    else assert.ok(bodies.length>25 && bodies.every(Number.isFinite) && Math.max(...bodies)-Math.min(...bodies)>5);
    assert.equal(d.w.muciPoseHeight,null);
    d.w.muciStop();
}
console.log('PASS Mac body descent only during lie-down at high refresh');

// With the real bridge, sleep deadlines cover focus return even after
// the 850 ms page alarm. They expire without extending a later nap.
for (const hz of [60,90,120]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciMeasuring=false;
    d.w.muciDisplayHz=hz;
    const source=read('Sources/CursorWeb.swift').split('let forwarding = """')[1].split('"""')[0];
    d.run(source.replace('\\(extra == "desktopUI")','true').replace('\\(current)','1'));
    d.input(400,300);
    for(let i=0;i<400 && d.run('cat.state')!=='sleep';i++)d.tick();
    assert.equal(d.run('cat.state'),'sleep');
    assert.equal(d.messages.filter(m=>m.text==='prepare-sleep').length,hz===60?0:1);
    d.spaceAfter(5);
    d.w.muciProtectSleep(2500);
    const ticket=()=>Number(d.messages.filter(m=>m.text?.startsWith('sleep-pace ')).at(-1)?.text.split(' ')[1]);
    for(let i=0;i<90;i++)d.tick();
    const pulse=(id,delay=9)=>d.alarmAfter(delay,()=>d.w.muciRestPulse(id));
    if(hz===60) { assert.ok(Number.isNaN(ticket()));continue; }
    const current=ticket();
    assert.equal(pulse(current,16.5),null);
    assert.equal(pulse(current,1.5).state,'sleep');
    assert.equal(pulse(current),null);
    for(let i=0;i<70;i++)d.tick();
    assert.equal(pulse(ticket()),null);
    d.hide();
    d.w.muciProtectSleep(2500);
    assert.ok(d.run('sleepPaceUntil < performance.now()'));
}
console.log('PASS Mac sleep pacing spans focus return and expires at the native deadline');

// Verify the handoff with a real sleeping pose and a fixed projected head.
for (const native of [false,true]) {
    const d=desktop(!native);
    d.w.document.hidden=false;
    d.w.muciMeasuring=false;
    d.w.muciNativeSleep=native;
    let painted;
    d.w.CatRig.draw=(_,pose)=>{
        painted=pose.fx.zzz;
        return {head:{x:1,y:12,z:0}};
    };
    d.input(400,300);
    d.tick();
    d.run("cat.trigger('sleep')");
    const symbols=()=>d.messages.filter(m=>m.startsWith('sleep '));
    let body;
    for (let i=0;i<30;i++) {
        body=d.tick();
        if(!d.pending()[0]) d.timeout();
    }
    assert.equal(body.state,'sleep');
    assert.equal(body.pose.fx.zzz,1); // never mutate the live controller
    assert.equal(painted,native?0:1);
    if(native) {
        const message=symbols().at(-1).split(' ').slice(1).map(Number);
        assert.equal(message.length,7);
        assert.equal(message[6],0);
        assert.equal(message[4],d.run('CatClips.clips.sleep.duration'));
        assert.ok(message[3]>=0 && message[3]<1);
        assert.equal(message[5],1);
        d.w.muciText(true);
        assert.equal(symbols().at(-1),'sleep off');
        d.w.muciText(false);
        d.tick();
        assert.notEqual(symbols().at(-1),'sleep off');
        d.run('setSceneVisible(false)');
        assert.equal(symbols().at(-1),'sleep off');
        d.run('setSceneVisible(true)');
        d.tick();
        d.input(690,460);
        for (let i=0;i<15;i++) d.tick();
        assert.equal(symbols().at(-1),'sleep off');
    } else assert.equal(symbols().length,0);
    d.w.muciStop();
}
console.log('PASS sleep glyph handoff, unchanged pose and phase, text avoidance, suspend, wake and WebView2');

// Drive the whole normal transition rather than jumping to the sleep clip.
{
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciMeasuring=false;
    d.w.muciNativeSleep=true;
    d.w.CatRig.draw=()=>({head:{x:1,y:12,z:0}});
    d.input(400,300);
    const phases=[];
    let slept=false;
    for(let i=0;i<400;i++) {
        const start=d.messages.length;
        const p=d.tick();
        if (p.state==='sleep') { slept=true; break; }
        if (p.state!=='lieDown' || p.pose.fx.zzz<=.01) continue;
        const command=d.messages.slice(start).find(m=>m.startsWith('sleep '));
        assert.ok(command && command!=='sleep off');
        const [,x,y,scale,phase,period,alpha,fade]=command.split(' ').map(Number);
        assert.ok(Number.isFinite(x+y+scale) && phase>.95 && phase<=1);
        assert.equal(alpha,p.pose.fx.zzz);
        assert.equal(fade,.08*d.run('CatClips.clips.lieDown.duration'));
        const t=1-(1-phase)*period/fade;
        assert.ok(Math.abs(t*t*(3-2*t)-alpha)<1e-6);
        phases.push(phase);
    }
    assert.ok(slept && phases.length>=6 && phases.every((v,i)=>!i || v>phases[i-1]));
    assert.ok(!d.messages.includes('sleep off'));
    d.input(610,350);
    for(let i=0;i<36;i++) d.tick();
    assert.equal(d.messages.filter(m=>m==='sleep off').length,1);
    d.w.muciStop();
}
console.log('PASS continuous native sleep marks from lie-down fade through wake');

// Warm only the disposable Mac surface, never the live pet or WebView2.
for (const windows of [false,true]) {
    let warmed=0;
    const d=desktop(windows,()=>{warmed++;throw Error('unavailable encoder')});
    assert.equal(warmed,windows?0:1);
    d.input(400,300);assert.equal(d.tick().state,'idle');
    assert.equal(d.messages.some(s=>s.startsWith('spin ')),false);
}
console.log('PASS isolated Mac PNG warm-up and unavailable encoder');

// The browser may round fractional layout lengths before applying transforms.
// Reconstruct the final rectangle from the actual integer box and CSS transform.
function checkPixels(layer,dpr) {
    const style=layer.style;
    const width=parseFloat(style.width),height=parseFloat(style.height);
    assert.ok(Number.isInteger(width) && Number.isInteger(height));
    assert.equal(style.transformOrigin,'0 0');
    const parts=style.transform.match(/^translate3d\(([^p]+)px,([^p]+)px,0\) scale\(([^,]+),([^)]+)\)$/);
    assert.ok(parts,style.transform);
    const [x,y,sx,sy]=parts.slice(1).map(Number);
    for (const v of [x*dpr,y*dpr]) assert.ok(Math.abs(v-Math.round(v))<1e-7);
    assert.ok(Math.abs(width*sx*dpr-layer.width)<1e-7);
    assert.ok(Math.abs(height*sy*dpr-layer.height)<1e-7);
}
{
    const d=desktop();
    d.input(1104,805);
    d.tick();
    // AppKit's first mouse packet may arrive before the page adopts its new size.
    d.w.innerWidth=1440; d.w.innerHeight=900;
    const {hotspot}=d.tick();
    assert.deepEqual([hotspot.x,hotspot.y],[1104,805]);
    // The Windows host can also change controller bounds in the resize event.
    d.w.addEventListener('resize',()=>d.run('cat.setBounds(innerWidth,innerHeight)'));
    d.resize(600,440); d.resize(1440,900);
    const restored=d.tick().hotspot;
    assert.deepEqual([restored.x,restored.y],[1104,805]);
    d.resize(600,440);
    const clamped=d.tick().hotspot;
    assert.deepEqual([clamped.x,clamped.y],[600,440]);
}
{
    const d=desktop();
    d.resize(0,0); d.input(300,200);
    assert.equal(d.tick(),null);
    assert.ok(!d.messages.includes('drawn'));
    d.resize(800,600); d.tick();
    assert.equal(d.messages.filter(m=>m==='drawn').length,1);
    assert.deepEqual([d.canvas.width,d.canvas.height],[320,301]);
    checkPixels(d.canvas,2);
    for (const dpr of [1,2,1]) {
        // A simultaneous scale change leaves both backing dimensions unchanged.
        d.w.devicePixelRatio=dpr;
        d.input(300,200,.96/dpr); d.tick();
        assert.deepEqual([d.canvas.width,d.canvas.height],[240,226]);
        checkPixels(d.canvas,dpr);
    }
}
{
    const d=desktop();
    for(const dpr of [1,1.25,1.5,1.75,2,4/3]) {
        d.w.devicePixelRatio=dpr;
        d.input(320.25,225.75,.64,'drag'); d.tick();
        checkPixels(d.canvas,dpr);
        checkPixels(d.ball,dpr);
        assert.equal(d.ball.width,Math.round(300*dpr));
    }
}
// Neither the initial RAF nor a layout retry may strand the pet when
// WebKit misses its callback during activation. No input after construction.
for (const resizing of [false,true]) {
    const d=desktop();
    d.w.document.hidden=false;
    if (resizing) d.w.muciExpectedViewport={width:1280,height:720,dpr:2};
    d.input(350,220);
    assert.deepEqual(d.pending(),[true,true]);
    assert.ok(d.deadline()<=21);
    if (resizing) {
        assert.equal(d.timeout(),null);
        assert.deepEqual(d.pending(),[true,true]);
        assert.ok(!d.messages.includes('drawn'));
        d.resize(1280,720);
    }
    assert.ok(d.timeout());
    assert.equal(d.messages.filter(s=>s==='drawn').length,1);
    assert.equal(d.tick(1),null);
    assert.ok(d.tick());
    d.w.muciStop();
    assert.deepEqual(d.pending(),[false,false]);
    d.input(360,220);
    assert.ok(d.timeout());
    assert.equal(d.messages.filter(s=>s==='drawn').length,2);
}
console.log('PASS Mac first frame, interrupted layout, late RAF and reactivation without new input');
{
    const d=desktop();
    d.w.document.hidden=false;
    d.input(320,240);
    d.tick();
    assert.deepEqual(d.pending(),[true,true]);
    assert.ok(d.tick()); // normal display callback cancels the old timeout
    assert.ok(d.timeout()); // display callback missed
    assert.equal(d.tick(2),null); // late callback must not double-step the pose
    assert.ok(d.tick());
    d.w.document.hidden=true;
    assert.equal(d.timeout(),null);
    assert.deepEqual(d.pending(),[true,false]);
    d.w.document.hidden=false;
    d.tick();
    d.w.muciStop();
    assert.deepEqual(d.pending(),[false,false]);
    d.input(320,240);
    for(let i=0;i<40;i++)assert.ok(d.tick());
    assert.deepEqual(d.pending(),[true,true]);
    assert.ok(Math.abs(d.deadline()-32)<.001);
    // A small change in position must also recover the first frame after
    // rest, even if the pending display callback has already been delayed.
    for(let i=1;i<=4;i++) {
        d.input(320+i*.5,240);
        assert.deepEqual(d.pending(),[true,true]);
        assert.equal(d.timeout().hotspot.x,320+i*.5);
        for(let j=0;j<6;j++)assert.ok(d.tick());
    }
    for(let i=0;i<20;i++)assert.ok(d.tick());
    assert.deepEqual(d.pending(),[true,true]);
    assert.ok(Math.abs(d.deadline()-32)<.001);
    // A roll can start well after the initial WebKit warm-up.
    d.w.input(322,240,'orange',.64,'scroll',0,32);
    assert.equal(d.tick().state,'roll');
    assert.deepEqual(d.pending(),[true,true]);
    assert.equal(d.timeout().state,'roll');
    for(let i=0;i<150;i++)assert.ok(d.tick());
    assert.deepEqual(d.pending(),[true,true]);
    assert.ok(Math.abs(d.deadline()-32)<.001);
    d.w.muciStop();
    d.w.chrome={webview:{}};
    d.input(320,240);d.tick();
    assert.deepEqual(d.pending(),[true,false]);
}
{
    const d=desktop();
    d.w.document.hidden=true;
    d.input(301,199);
    assert.ok(d.showAfter(120)); // no new pointer sample or animation callback
    assert.equal(d.messages.filter(m=>m==='drawn').length,1);
    assert.deepEqual(d.pending(),[true,true]);
    const original=d.run('cat');
    d.w.document.hidden=true;
    assert.equal(d.timeout(),null);
    assert.ok(d.showAfter(650));
    assert.equal(original,d.run('cat'));
    assert.equal(d.showAfter(2),null);
    assert.ok(d.tick());
    d.w.muciStop();
    assert.equal(d.showAfter(50),null);
    assert.deepEqual(d.pending(),[false,false]);
    d.w.chrome={webview:{}};
    d.input(20,30);
    assert.equal(d.showAfter(100),null);
    assert.deepEqual(d.pending(),[true,false]);
}
{
    const d=desktop();
    d.w.document.hidden=false;
    d.input(312,246);
    for(let i=0;i<70;i++)d.tick();
    const cat=d.run('cat'), pointer=d.run('lastMove');
    assert.deepEqual(d.pending(),[true,true]);
    // Physical swipes can begin well before either native notification.
    for(let i=0;i<4;i++) {
        const before=d.run('last');
        assert.ok(d.timeout());
        assert.equal(d.run('last')-before,32);
    }
    assert.ok(d.tick());
    // Activation just after a healthy draw, then a 100+ ms loss of RAF.
    assert.equal(d.spaceAfter(2),null);
    assert.deepEqual(d.pending(),[true,true]);
    const handle=d.run('recoveryTimer');
    for(let i=0;i<120;i++)assert.equal(d.spaceAfter(0),null);
    assert.equal(d.run('recoveryTimer'),handle);
    for(let i=0;i<6;i++) {
        const before=d.run('last');
        assert.ok(d.timeout());
        assert.ok(d.run('last')-before<=21.001);
    }
    assert.equal(d.run('cat'),cat);
    assert.equal(d.run('lastMove'),pointer);
    assert.ok(d.spaceAfter(100)); // already stale at delivery
    for(let i=0;i<55;i++)assert.ok(d.tick());
    assert.deepEqual(d.pending(),[true,true]);
    assert.ok(Math.abs(d.deadline()-32)<.001); // normal deadline restored
    d.w.document.hidden=true;
    assert.equal(d.timeout(),null);
    assert.equal(d.spaceAfter(110),null);
    assert.deepEqual(d.pending(),[true,false]);
    assert.ok(d.showAfter(0));
    d.w.muciStop();
    assert.equal(d.spaceAfter(200),null);
    assert.deepEqual(d.pending(),[false,false]);
    d.w.chrome={webview:{}};
    d.input(10,10);d.tick();
    assert.equal(d.spaceAfter(110),null);
    assert.deepEqual(d.pending(),[true,false]);
}
// The native clock can arrive while *both* WebKit scheduling paths
// are delayed. Never advance more than once or take over a sleeping pet.
for (const spin of [false,true]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.input(320,240);
    assert.equal(d.nativeAfter(30),null); // awaiting the first draw
    d.tick();
    if (spin) d.run("cat.trigger('spinFall')");
    for (let j=0;j<42;j++) {
        if (!spin && j%4===0) d.input(320+j*.125,240);
        d.tick();
    }
    assert.equal(d.nativeAfter(12),null);
    const last=d.run('last');
    for (let i=0;i<3;i++) {
        assert.ok(d.nativeAfter(i===0?10:22));
        assert.equal(d.nativeAfter(0),null);
        assert.deepEqual(d.pending(),[true,true]);
    }
    assert.ok(Math.abs(d.run('last')-last-66)<.01);
    assert.equal(d.tick(2),null); // late RAF
    assert.ok(d.tick());
    if (!spin) {
        for(let j=0;j<30;j++) d.tick();
        assert.equal(d.nativeAfter(45),null);
        assert.ok(d.tick());
    }
    d.hide();
    assert.equal(d.nativeAfter(100),null);
    d.w.muciStop();
    assert.equal(d.nativeAfter(100),null);
    assert.deepEqual(d.pending(),[false,false]);
}
// Execute the exact worker body on a separate clock. Delay delivery,
 // then deliver a stale ticket after another frame or a stop.
for (const backend of ['mac','windows','unsupported','error']) {
    const d=desktop(backend==='windows');
    const messages=[];
    let created=0, revoked=0, stopped=0, source, fail;
    d.w.Blob=class { constructor(parts) {source=parts.join('');} };
    d.w.URL={createObjectURL:()=>'blob:deadline',revokeObjectURL:()=>revoked++};
    d.w.Worker=class {
        constructor(url){
            assert.equal(url,'blob:deadline');
            created++;
            if(backend==='unsupported')throw new Error('worker unavailable');
            fail=()=>this.onerror({preventDefault:noop});
            this.context=vm.createContext({
                setTimeout:(fn,ms)=>{messages.push({ms,fire:fn});return messages.length;},
                clearTimeout:id=>{if(id)messages[id-1].cancelled=true;},
                postMessage:data=>this.onmessage({data})
            });
            vm.runInContext(source,this.context);
        }
        postMessage(data){this.context.onmessage({data});}
        terminate(){stopped++;}
    };
    d.w.document.hidden=false;
    d.input(320,240);
    d.tick();
    assert.equal(created,0);
    for(let i=0;i<30;i++)d.spaceAfter(i===0?4:0);
    assert.equal(created,revoked);
    if(backend==='windows'){assert.equal(created,0);continue;}
    assert.equal(created,1);
    if(backend==='unsupported'||backend==='error'){
        if(backend==='error')fail();
        assert.ok(d.nativeAfter(18));
        assert.equal(created,1);
        assert.equal(stopped,backend==='error'?1:0);
        continue;
    }
    assert.equal(messages.length,1);
    assert.equal(messages[0].ms,17);
    assert.ok(d.tick(12));
    assert.equal(messages[0].cancelled,true);
    assert.equal(messages[1].ms,21);
    assert.equal(d.alarmAfter(21,messages[0].fire),null);
    assert.ok(d.alarmAfter(0,messages[1].fire));
    assert.equal(d.nativeAfter(0),null);
    assert.equal(d.tick(2),null);
    assert.deepEqual(d.pending(),[true,true]);
    const pending=messages.at(-1).fire;
    d.hide();
    assert.equal(stopped,1);
    assert.equal(d.alarmAfter(50,pending),null);
    assert.ok(d.showAfter(25));
    assert.equal(created,2);
    assert.equal(d.alarmAfter(24,pending),null);
    const resumed=messages.at(-1).fire;
    d.w.muciStop();
    assert.equal(stopped,2);
    assert.equal(d.alarmAfter(35,resumed),null);
    assert.deepEqual(d.pending(),[false,false]);
}
console.log('PASS WebKit worker coalescing, late replies, native fallback, visibility, stop and WebView2 isolation');

// Motion can outlive the latest pointer event, e.g. the last part of
// a run or roll. A new pointer sample must not be needed to arm recovery.
for (const action of ['walk','run','roll']) {
    const d=desktop();
    d.w.document.hidden=false;
    d.input(320,240);
    for (let j=0;j<50;j++) d.tick();
    assert.equal(d.nativeAfter(24),null);
    d.run("cat.trigger('"+action+"')");
    for (let j=0;j<12 && d.run('cat.state')!==action;j++) d.tick();
    d.messages.length=0;
    const shown=d.tick();
    assert.equal(shown.state,action);
    assert.ok(d.run('performance.now() >= recoverUntil'));
    assert.ok(d.messages.slice(-3).includes('pace'));
    assert.ok(d.deadline()<=21.001);
    assert.ok(d.nativeAfter(25));
    assert.equal(d.nativeAfter(0),null);
    assert.deepEqual(d.pending(),[true,true]);
}
assert.equal(desktop(true).w.muciRecoverFrame,undefined);
console.log('PASS native drawing recovery, no double step, stationary expiry, hidden and stopped scenes');

console.log('PASS stationary Space switch, missed RAF recovery, coalescing, expiry and cancellation');
console.log('PASS viewport recovery, zero-size startup, DPR alignment and desktop frame recovery/cancellation');

function motion(d) {
    return d.messages.filter(m=>m.startsWith('motion ')).at(-1).split(' ').slice(1).map(Number);
}
{
    const d=desktop();
    d.w.document.hidden=false;
    const step=(x,t,options={})=>d.w.desktopMotion(
        {x,y:0,scale:.64,state:'run',away:200,hotspot:{x:200,y:0},...options},t);
    step(0,10);
    assert.deepEqual(motion(d),[-400,-300,0,0,0]);
    step(10,20);
    assert.deepEqual(motion(d),[-390,-300,20,0,1]);
    step(15,60,{hotspot:{x:17,y:0}});
    assert.equal(motion(d)[2],2);
    step(13,70,{hotspot:{x:0,y:0}});
    assert.equal(motion(d)[2],0); // reversal
    d.w.muciStop();step(0,80);
    step(9,96,{away:5.7});
    assert.ok(Math.abs(motion(d)[2]-5.7)<1e-6);
    step(29,216);
    assert.equal(motion(d)[2],0); // stale samples must not predict motion
    // Reduced motion must not project the cat past the last reported
    // position. Only continuous, recent travel may interpolate (mode 2).
    d.w.desktopOptions({reduced:true});
    const direct=()=>assert.deepEqual(motion(d).slice(2),[0,0,0]);
    const bounded=()=>assert.deepEqual(motion(d).slice(2),[0,0,2]);
    step(5,300);direct();
    step(7,316,{state:'walk'});bounded();
    step(8,318,{state:'walk'});bounded(); // adjacent callbacks, no projection
    const joined=d.messages.filter(m=>m.startsWith('motion ')).length;
    step(8,320,{state:'walk'}); // rounded duplicate must not cancel the step
    assert.equal(d.messages.filter(m=>m.startsWith('motion ')).length,joined);
    step(9,332,{state:'walk'});bounded();
    step(8,348);direct(); // turn
    step(8,364,{state:'sit'});direct(); // same coordinates, genuine stop
    step(8,380);direct();
    step(9,450);direct(); // stale
    step(85,466);direct(); // jump
    step(86,482,{scale:1});direct();
    step(87,498,{state:'sit'});direct();
    step(88,514);direct();
    step(89,530);bounded();
    d.w.muciStop();step(90,546);direct();
    for (const settings of [{debug:true},{reduced:true,debug:true}]) {
        d.w.desktopOptions(settings);
        step(5,550);step(7,566);direct();
    }
    d.w.desktopOptions({});
    step(0,400);step(1,416);
    assert.equal(motion(d)[2],4.5);
    step(2,432,{state:'sit'});
    assert.deepEqual(motion(d).slice(2),[0,0,0]);
    const count=d.messages.length;
    step(2,448,{state:'sit'});
    assert.equal(d.messages.length,count);
    d.w.muciStop();
    step(5,464);
    assert.deepEqual(motion(d).slice(2),[0,0,0]);
}
{
    const d=desktop();
    d.w.document.hidden=false;
    d.input(120,240);d.tick();
    for(let x=129;x<=570;x+=9) { d.input(x,240); d.tick(); }
    const p=d.tick();
    const [,,dx,dy]=motion(d);
    assert.ok(Math.hypot(dx,dy)>0 && Math.hypot(dx,dy)<=p.away+1e-6);
    d.input(300,240);
    d.timeout();
    assert.equal(motion(d)[2],0);
    // Verify that native and CSS offsets sum to the original desktop position.
    function checkOrigin(layer,originX,originY) {
        const coords=layer.style.transform.match(/^translate3d\(([^p]+)px,([^p]+)px/);
        const [x,y]=motion(d);
        assert.equal(Number(coords[1])+x,originX);
        assert.equal(Number(coords[2])+y,originY);
    }
    for(const [x,y] of [[0,0],[792,593],[10,590],[795,8]]) {
        d.input(x,y,.64,'drag');
        const cat=d.tick();
        checkOrigin(d.canvas,cat.originX,cat.originY);
        checkOrigin(d.ball,d.run('ballX'),d.run('ballY'));
        assert.deepEqual(motion(d).slice(2),[0,0,0]);
        for (const [origin,shift,bound] of [[d.run('ballX'),motion(d)[0],800],[d.run('ballY'),motion(d)[1],600]]) {
            assert.ok(origin-shift>=Math.min(0,origin));
            assert.ok(origin+300-shift<=Math.max(bound,origin+300));
        }
    }
    d.input(31,43,.64,'drop');d.tick();
    assert.equal(d.retiring(),true);
    assert.deepEqual(d.pending(),[true,true]);
    d.w.pinBall(true);d.tick();
    assert.equal(d.retiring(),false);
    assert.deepEqual(d.pending(),[true,true]);
    assert.deepEqual(motion(d).slice(2),[0,0,0]);
    d.w.muciStop();
}
{
    const d=desktop(true);
    d.w.document.hidden=false;
    d.input(140,120);d.tick();
    d.input(300,260,.64,'drag');d.tick();
    assert.equal(d.w.desktopMotion,undefined);
    assert.equal(d.messages.some(m=>m.startsWith('motion ')),false);
    assert.deepEqual(d.pending(),[true,false]);
    checkPixels(d.canvas,2);checkPixels(d.ball,2);
}
// Replay the full-screen exercise with the real controller in both
// settings. A simulated 'run' pose alone would miss the walk-only path.
for (const reduced of [true,false]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.continuityMode='run';
    d.w.continuityReduced=reduced;
    d.run(read('Tests/Continuity/exercise.js'));
    d.w.desktopOptions({});
    d.input(400,300);
    for(let i=0;i<180;i++) {
        if(i===60 || i===120) d.spaceAfter(19);
        d.tick();
    }
    const segments=d.messages.filter(v=>v.startsWith('motion ')).map(v=>v.split(' ').slice(1).map(Number));
    assert.ok(d.messages.includes('sample continuity active '+(reduced?'walk':'run')));
    if(reduced) {
        assert.ok(segments.every(([,,vx,vy,mode])=>vx===0 && vy===0 && mode!==1));
        assert.ok(segments.filter(v=>v[4]===2).length>90);
    } else {
        assert.ok(segments.some(([,,vx,vy,mode])=>mode===1 && Math.hypot(vx,vy)>0));
        assert.ok(segments.every(v=>v[4]!==2));
    }
}
console.log('PASS bounded native travel, reversal, stop, toys, motion settings, alignment and WebView2');
{
    const d=desktop();
    d.w.document.hidden=false;
    let paints=0;
    d.canvas.toDataURL=()=>{paints++;return 'data:image/png;base64,AA=='};
    d.input(320,240);
    d.tick();
    assert.equal(paints,0);
    d.run("cat.trigger('spinFall')");
    assert.equal(d.tick().state,'spinFall');
    for(let i=0;i<92;i++) d.tick();
    const before=paints;
    d.tick(106);
    assert.ok(paints>before && paints<=before+3);
    const after=paints;
    assert.deepEqual(d.pending(),[true,true]);
    const frames=d.messages.filter(s=>/^spin [0-9]/.test(s));
    const times=frames.slice(-7).map(m=>Number(m.split(' ')[1]));
    assert.ok(times.slice(1).every((t,i)=>t>times[i] && t-times[i]<.025));
    d.w.desktopOptions({reduced:true});
    assert.equal(d.messages.at(-1),'spin off');
    d.tick();
    assert.equal(paints,after);
    d.w.desktopOptions({reduced:false});
    d.tick();
    assert.ok(d.w.desktopSpin.active());
    d.w.pinBall(true);
    assert.equal(d.w.desktopSpin.active(),false);
    d.w.pinBall(false);
    d.tick();
    d.w.muciStop();
    assert.equal(d.w.desktopSpin.active(),false);
    assert.deepEqual(d.pending(),[false,false]);
    const other=desktop(true);
    assert.equal(other.w.desktopSpin,undefined);
}
console.log('PASS isolated spin playback, bounded catch-up, cancellation and WebView2');
{
    // Back-to-back clips must never wait for a readback of the visible
    // canvas or lose their recovery timer during the one-frame handoff.
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciDisplayHz=120;
    let reads=0, exports=0;
    d.canvas.toDataURL=()=>{ reads++; return 'data:image/png;base64,AA=='; };
    const clone=d.canvas.cloneNode;
    d.canvas.cloneNode=()=>({...clone(),toDataURL:()=>{ exports++; return 'data:image/png;base64,AA=='; }});
    d.input(320,240);d.tick();
    for (let pass=0;pass<2;pass++) {
        d.run("cat.trigger('spinFall')");
        assert.equal(d.tick().state,'spinFall');
        assert.equal(reads,0);
        assert.ok(exports>=4);
        exports=0;
        for(let i=0;i<225 && d.run('cat.state')==='spinFall';i++) d.tick();
        assert.notEqual(d.run('cat.state'),'spinFall');
        assert.ok(d.deadline()<=21.001);
        assert.ok(d.nativeAfter(25));
    }
    for(let j=0;j<20;j++)d.tick();
    assert.equal(d.nativeAfter(25),null);
}
console.log('PASS detached spin entry and native fallback through the last pose');
// A cold clip keeps its normal 50 ms batch. A second spin requested
// during the native-to-WebKit handoff can split expensive exports.
for (const hz of [60,120]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciDisplayHz=hz;
    const real=d.w.performance.now;
    let cost=0;
    d.w.performance.now=()=>real()+cost;
    d.canvas.toDataURL=()=>{cost+=3;return 'data:image/png;base64,AA=='};
    d.input(320,240); d.tick();
    d.run("cat.trigger('spinFall')");
    d.tick();
    assert.equal(cost,hz===120?12:9);
    cost=0;
    for(let i=0;i<235 && d.run('cat.state')==='spinFall';i++) {
        d.tick(); cost=0;
    }
    assert.notEqual(d.run('cat.state'),'spinFall');
    assert.ok(d.deadline()<=(hz===120?8:21));
    d.messages.length=0;
    d.run("cat.trigger('spinFall')");
    d.tick(8);
    assert.equal(cost,hz===120?6:9);
    cost=0;
    d.tick(12);
    const stamps=d.messages.filter(m=>/^spin [0-9]/.test(m)).map(m=>+m.split(' ')[1]);
    assert.deepEqual(stamps.slice(0,4),[0,1/60,2/60,3/60]);
    d.w.muciStop();
    assert.deepEqual(d.pending(),[false,false]);
}
console.log('PASS bounded repeated-spin handoff and original deadlines');
// Model the detached renderer and FileReader independently. Delayed
// completions must not reorder poses, overfill a clip or survive stop.
for (const mode of ['ordered','failed','lost','windows']) {
    const jobs=[],readers=[];
    let worker,terminated=0;
    const d=desktop(mode==='windows',null,{
        muciSpinSource:'local', Blob:class {}, URL:{createObjectURL:()=>'', revokeObjectURL:noop},
        Worker:class {
            constructor(){worker=this}
            postMessage(m){jobs.push(m)}
            terminate(){terminated++}
        },
        FileReader:class { readAsDataURL(){readers.push(this)} }
    });
    if (mode==='windows') { assert.equal(worker,undefined);continue; }
    d.w.Worker=undefined; // This test exercises the encoder, not the timer.
    d.w.muciDisplayHz=120;
    d.w.document.hidden=false;
    d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
    const send=data=>worker.onmessage({data});
    const complete=(i,payload='Ag==')=>{
        readers[i].result='data:image/png;base64,'+payload;
        readers[i].onloadend();
    };
    const frames=()=>d.messages.filter(m=>/^spin [0-9]/.test(m));
    send({ready:true});
    d.w.muciSettings({outlineBlack:mode==='lost'});
    d.w.input(320,240,'black',.64,'',0,0); d.tick();
    d.run("cat.trigger('spinFall')");
    d.tick();
    assert.equal(frames().length,1);
    assert.equal(jobs.length,3);
    for (const job of jobs) assert.equal(job.view.outline,mode==='lost');
    send({error:true,id:jobs[0].id-1});
    assert.equal(terminated,0);
    if (mode==='ordered') {
        for (const j of jobs) send({id:j.id,blob:{}});
        complete(1);
        assert.equal(frames().length,1);
        complete(0,'AQ==');
        assert.deepEqual(frames().map(m=>+m.split(' ')[1]),[0,1/60,2/60]);
        assert.deepEqual(frames().map(m=>m.split(' ').at(-1)),['AA==','AQ==','Ag==']);
        d.w.muciStop();
        complete(2);
        send({id:jobs[2].id,blob:{}});
        assert.equal(readers.length,3);
        assert.equal(frames().length,3);
    } else {
        if(mode==='failed') send({error:true});
        else for(let i=0;i<10;i++) d.tick();
        assert.equal(terminated,1);
        assert.ok(jobs.length<=8);
        d.tick();
        assert.ok(+frames().at(-1).split(' ')[1]>0);
        send({id:jobs[0].id,blob:{}});
        assert.equal(readers.length,0);
        d.w.muciStop();
    }
}
console.log('PASS WebKit offscreen pose order, bounded queue, error, timeout, stop and Windows isolation');



// Inspect encoded poses, not just their timestamps. The original clip's
// eye phase runs at three cycles per spin during the handoff.
for (const firstMs of [1000/120,1000/60,50,100]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.input(400,300); d.tick();
    const poses=[];
    let pose;
    d.w.CatRig.draw=(_,p)=>{pose=p};
    d.canvas.toDataURL=()=>{
        poses.push({yaw:pose.root.yaw,time:pose.eyes.phase*3.6/(6*Math.PI)});
        return 'data:image/png;base64,AA==';
    };
    d.run("let starts=[]; sound.change=s=>{if(s==='spinFall')starts.push(performance.now())}");
    d.run("cat.trigger('spinFall')");
    d.tick(firstMs);
    const start=d.run('performance.now()');
    for(let i=0;i<11;i++) d.tick();
    d.tick(20); d.tick();
    assert.deepEqual(Array.from(d.run('starts')),[start]);
    assert.ok(poses.length>=14);
    assert.ok(poses.every((p,i)=>!i || p.time>poses[i-1].time),firstMs);
    assert.ok(Math.abs(poses[11].time-11/60)<.001);
    assert.ok(Math.abs(poses[12].time-.2)<.001);
    assert.ok(poses[12].yaw>poses[11].yaw);
}
{
    const d=desktop();
    d.w.document.hidden=false;
    d.input(400,300); d.tick();
    d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
    d.canvas.cloneNode=()=>({getContext:()=>null});
    d.run("cat.trigger('spinFall')");
    for(let i=0;i<20;i++) assert.equal(d.tick().state,'spinFall');
    assert.deepEqual(d.pending(),[true,true]);
    assert.ok(d.messages.includes('spin off'));
    assert.ok(/^spin [0-9]/.test(d.messages.at(-1)));
}
console.log('PASS continuous live-to-preview poses, late entry, sound onset and missing preview canvas');

// Forecast the entry from the exact current gait, including feet and
// tail. The listener-free copy must not change the live pose or sound.
for (const mode of ['idle','run','roll','sleep','pawLeft','spinFall']) {
    const d=desktop();
    d.w.muciDisplayHz=120;
    d.w.document.hidden=false;
    const poses=[];
    let pose;
    d.w.CatRig.draw=(_,p)=>{pose=p};
    d.canvas.toDataURL=()=>{poses.push(pose);return 'data:image/png;base64,AA=='};
    d.input(400,300); d.tick();
    if(mode!=='idle' && mode!=='run') d.run('cat.trigger('+JSON.stringify(mode)+')');
    for(let i=0;i<(mode==='spinFall'?218:8);i++) {
        if(mode==='run') d.input(400+i*27,300+i*12);
        d.tick();
    }
    d.run("let starts=0; sound.change=s=>{if(s==='spinFall')starts++};cat.trigger('spinFall')");
    d.messages.length=poses.length=0;
    for(let i=0;i<12;i++) {
        const actual=d.tick().pose;
        if (i===0) assert.equal(poses.length,4,mode);
        if (i===2) {
            const last=d.messages.filter(s=>/^spin [0-9]/.test(s)).at(-1);
            assert.ok(Number(last.split(' ')[1]) >= 5/60);
        }
        for(const part of Object.keys(actual)) for(const k of Object.keys(actual[part])) {
            assert.ok(Math.abs(poses[i][part][k]-actual[part][k])<1e-6,[mode,i,part,k].join('/'));
        }
    }
    assert.equal(d.run('starts'),1);
}
{
    const d=desktop();
    d.w.muciDisplayHz=120;
    d.w.document.hidden=false;
    d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
    d.input(400,300); d.tick();
    d.run("cat.trigger('spinFall')");
    d.tick();d.tick();d.tick();
    const prior=d.messages.filter(s=>/^spin [0-9]/.test(s)).map(s=>Number(s.split(' ')[1]));
    d.hide();
    const pose=d.showAfter(52);
    assert.ok(prior.at(-1)>2/60+.052);
    assert.ok(!d.messages.includes('spin off'));
    assert.equal(pose.state,'spinFall');
    const after=d.messages.filter(s=>/^spin [0-9]/.test(s)).map(s=>Number(s.split(' ')[1]));
    assert.ok(after.every((v,i)=>!i || v>after[i-1]));
}
console.log('PASS exact wind-up poses across gaits, repeated spins and a hidden 52 ms at entry');

// Trigger the gesture through pointer samples, with a changing target
// during the clip. The preview must not consume gestures on the live cat.
for (const hz of [60,120]) {
    const mac=desktop(), win=desktop(true);
    for(const d of [mac,win]) {
        d.w.document.hidden=false;
        d.w.muciDisplayHz=hz;
        d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
        d.input(400,300);d.tick();
        d.run("let starts=0; sound.change=s=>{if(s==='spinFall')starts++}");
    }
    let first;
    for(let i=0;i<250;i++) {
        const x=first==null?400+Math.sin(i*Math.PI*.5)*198:400+120*Math.cos(i/20);
        const ms=i-first===3?52:i-first===92?152:1000/60;
        mac.input(x,310);win.input(x,310);
        const a=mac.tick(ms), b=win.tick(ms);
        assert.equal(a.state,b.state);
        assert.deepEqual([a.x,a.y,a.hotspot.x,a.hotspot.y],[b.x,b.y,b.hotspot.x,b.hotspot.y]);
        assert.equal(JSON.stringify(a.pose),JSON.stringify(b.pose));
        if (first==null && a.state==='spinFall') {
            first=i;
            assert.equal(mac.messages.filter(s=>/^spin [0-9]/.test(s)).length,hz===120?4:3);
        }
    }
    assert.ok(first>0 && first<20 && !mac.w.desktopSpin.active());
    for(const d of [mac,win]) assert.equal(d.run('starts'),1);
}
console.log('PASS pointer-triggered spin, two interruptions and unchanged live controller through recovery');

// Enter a spin from a moving pet. The future controller must not
// change the live clip, restart audio or turn the pointer in advance.
for (const rate of [60,120]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
    d.input(400,300); d.tick();
    d.run("let fallCalls=0; sound.change=s=>{if(s==='spinFall')fallCalls++}");
    d.input(510,430); d.tick();
    d.run("cat.trigger('spinFall')");
    const first=d.tick(1000/rate);
    const start=d.run('performance.now()');
    assert.equal(first.state,'spinFall');
    let lastSent=-1, ahead=0, blocked=false;
    const order=[];
    while(d.run('cat.state')==='spinFall') {
        const age=d.run('performance.now()')-start;
        let step=1000/rate;
        if(!blocked && age>=1910) {
            assert.ok(lastSent*1000-age>155);
            assert.ok(order.some(t=>Math.abs(t-2.05)<1e-6));
            blocked=true;
            step=152;
        }
        const live=d.tick(step);
        while(d.messages.length) {
            const msg=d.messages.shift();
            if(!/^spin [0-9]/.test(msg))continue;
            const time=Number(msg.split(' ')[1]);
            assert.ok(time>lastSent && (lastSent<0 || time-lastSent < .026),[rate,time,lastSent].join(','));
            lastSent=time;
            ahead=Math.max(ahead,time*1000-age-step);
            order.push(time);
        }
        assert.ok(age<3620);
        assert.deepEqual([live.hotspot.x,live.hotspot.y],[510,430]);
    }
    const end=d.run('performance.now()')-start;
    assert.ok(end>=3560 && end<=3610);
    assert.equal(d.run('fallCalls'),1);
    assert.ok(ahead>=380 && ahead<=400.01);
    assert.ok(lastSent<3.6 && lastSent>3.58);
    assert.equal(d.w.desktopSpin.active(),false);
}
console.log('PASS no delayed spin timeline or duplicate sound at 60/120Hz after 152ms block');
// WebKit and the compositor can have different cadences. Check the
// exported poses themselves, including the 152 ms callback interruption.
for (const [peak,raf,scale,hz] of [[120,60,.64,120],[120,120,.64,120],
        [90,60,.64,90],[120,60,1.4,60],[60,60,.64,60],[Infinity,60,.64,60]]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciDisplayHz=peak;
    d.input(400,300,scale); d.tick();
    const phases=[], stamps=[];
    let phase, blocked=false;
    d.w.CatRig.draw=(_,p)=>{phase=p.eyes.phase*3.6/(6*Math.PI)};
    d.canvas.toDataURL=()=>{
        phases.push(phase);
        return 'data:image/png;base64,AA==';
    };
    d.run("let hits=0; sound.change=s=>{if(s==='spinFall')hits++};cat.trigger('spinFall')");
    let current=d.tick(1000/raf);
    const start=d.run('performance.now()');
    const age=()=>d.run('performance.now()')-start;
    assert.equal(Number(d.messages.find(m=>m.startsWith('spin begin ')).split(' ')[4]),hz);
    // A display setting change must not retime an in-flight clip.
    d.w.muciDisplayHz=hz===60?120:60;
    while(current.state==='spinFall') {
        const before=phases.length;
        let ms=1000/raf;
        if(!blocked && age()>=1910) {
            assert.ok(phases.at(-1)*1000-age()>155);
            blocked=true;
            ms=152;
        }
        current=d.tick(ms);
        const low=age()>400 && phases[before-1]*1000-age()<100.01;
        const budget=scale>1?(low?3:2):(hz>60?4:3);
        assert.ok(phases.length-before<=budget);
        assert.ok(phases.at(-1)*1000-age()<=400.01 && age()<3650);
    }
    for(const msg of d.messages) if(/^spin [0-9]/.test(msg)) stamps.push(Number(msg.split(' ')[1]));
    assert.equal(stamps.length,phases.length);
    assert.ok(stamps.length>=Math.floor(3.39*hz)+10);
    for(let i=1;i<stamps.length;i++) {
        assert.ok(stamps[i]>stamps[i-1]);
        if(stamps[i]>.25) {
            // The original eyes stop spinning at 92% of the clip.
            const expected=stamps[i]<.92*3.6?stamps[i]:0;
            assert.ok(Math.abs(phases[i]-expected)<1e-5);
            assert.ok(Math.abs(stamps[i]-stamps[i-1]-1/hz)<1e-5);
        }
    }
    assert.ok(blocked && Math.abs(age()-3600)<17 && stamps.at(-1)<3.6);
    assert.equal(d.run('hits'),1);
    assert.equal(d.w.desktopSpin.active(),false);
}
console.log('PASS independent 60/90/120 Hz spin poses, size budget, display change and bounded refill');
// At a Space change a healthy native playback queue can carry the
// first few frames. Keep drawing live and use the original time grid
// when exports resume. Do not starve the queue on repeated notices.
for (const hz of [60,120]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciDisplayHz=hz;
    d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
    d.input(400,300);d.tick();
    d.run("cat.trigger('spinFall')");
    d.tick();
    const start=d.run('performance.now()');
    const times=()=>d.messages.filter(m=>/^spin [0-9]/.test(m)).map(m=>Number(m.split(' ')[1]));
    for(let i=0;i<60;i++)d.tick();
    const before=times().length;
    for(let i=0;i<30;i++) {
        if(i%6===0)assert.equal(d.spaceAfter(0),null);
        const current=d.tick();
        assert.equal(current.state,'spinFall');
        if (i<3) assert.equal(times().length,before);
        const elapsed=d.run('performance.now()')-start;
        assert.ok(times().at(-1)*1000-elapsed>185);
        assert.ok(Math.abs(current.pose.eyes.phase*3600/(6*Math.PI)-elapsed)<.01);
    }
    for(let i=0;i<30;i++)d.tick();
    const stamps=times();
    assert.ok(stamps.at(-1)>2.36);
    assert.ok(stamps.every((t,i)=>i<before || Math.abs(t-stamps[i-1]-1/hz)<.00001));
    assert.equal(d.messages.filter(m=>m.startsWith('spin begin ')).length,1);
}
console.log('PASS continuous spin playback and bounded PNG work on repeated Space notifications');
// Intervals recorded during a desktop change overlapping the deliberate
// 152 ms interruption. A single blocked callback is not the worst case.
for (const hz of [60,90,120]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciDisplayHz=hz;
    d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
    d.input(400,300);d.tick();
    d.run("let hits=0;sound.change=s=>{if(s==='spinFall')hits++};cat.trigger('spinFall')");
    let p=d.tick();
    const start=d.run('performance.now()');
    const age=()=>d.run('performance.now()')-start;
    const ahead=()=>Number(d.messages.filter(m=>/^spin [0-9]/.test(m)).at(-1).split(' ')[1])*1000-age();
    while(age()<1270)p=d.tick();
    for(const ms of [19,16,16,18,19,20,16,16,20,18,26,24,31,39,24,16,34,184,
                     36,88,20,26,52,30,42,112,22,76,39,21,21,21,23,21]) {
        assert.ok(ahead()>ms,[hz,ms,ahead()].join('/'));
        p=d.tick(ms);
        if(age()<3200)assert.ok(Math.abs(p.pose.eyes.phase*3600/(6*Math.PI)-age())<.01);
    }
    while(age()<2860) p=d.tick();
    assert.ok(ahead()>330);
    d.hide();
    p=d.showAfter(320);
    assert.equal(d.messages.filter(m=>m.startsWith('spin begin ')).length,1);
    assert.equal(d.run('hits'),1);
    assert.ok(p.state==='spinFall' && ahead()>0);
    const stamps=d.messages.filter(m=>/^spin [0-9]/.test(m)).map(m=>Number(m.split(' ')[1]));
    assert.ok(stamps.every((t,i)=>!i || (t>stamps[i-1] && t-stamps[i-1]<.026)));
    d.w.muciStop();
    assert.equal(d.w.desktopSpin.active(),false);
}
console.log('PASS burst of late callbacks during a Space change and 320 ms hidden with scheduled poses');
// The largest animals use more backing pixels than a standard cat.
for (const [coat,scale] of [['black',1.4],['mainecoon',1.54],['tarantula',1.68]]) {
    const d=desktop();
    d.w.document.hidden=false;d.w.muciDisplayHz=120;
    d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
    d.w.input(400,300,coat,scale,'',0,0);d.tick();
    d.run("cat.trigger('spinFall')");d.tick();
    const start=d.run('performance.now()');
    const age=()=>d.run('performance.now()')-start;
    const frames=()=>d.messages.filter(m=>/^spin [0-9]/.test(m)).map(m=>Number(m.split(' ')[1])*1000);
    const bytes=Math.ceil(d.canvas.width/16)*64*d.canvas.height;
    while(age()<1580)d.tick();
    for(const ms of [184,36,88,20,26,52,30,42,112,22,76,39,21,21,21,23,21]) {
        const before=frames();
        assert.ok(before.at(-1)-age()>ms,[coat,ms,before.at(-1)-age()].join('/'));
        const count=before.filter(t=>t>age()).length;
        assert.ok(count*bytes<=48*1024*1024);
        d.tick(ms);
        assert.ok(frames().length-before.length<=3);
    }
    const times=frames();
    assert.ok(times.every((t,i)=>!i || (t>times[i-1] && t-times[i-1]<17)));
}
console.log('PASS largest 2x pets retain queued poses within 48 MiB through a burst of late frames');
// The original clip's eye phase is an independent probe of simulated
// time. A hidden view, a disabled preview or a settings edit must not lose
// clip time, queue a second sound, or feed live gestures to the preview.
for (const mode of ['mac','mac-hidden','mac-no-preview','mac-settings','windows']) {
    for (const delay of [152, 520]) {
        const native=mode!=='windows';
        const d=desktop(!native);
        d.w.document.hidden=false;
        if (mode!=='mac-no-preview') d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
        d.input(320,240); d.tick();
        d.run("let hits=[]; sound.change=s=>{if(s==='spinFall')hits.push(performance.now())}");
        d.run("cat.trigger('spinFall')");
        let p=d.tick(83);
        const age=()=>d.run('performance.now()-hits[0]');
        const drift=()=>p.pose.eyes.phase*3600/(6*Math.PI)-age();
        while (age()<1650) p=d.tick();
        if (mode==='mac-hidden') {
            d.hide();
            assert.ok(!d.messages.includes('spin off'));
            p=d.showAfter(delay);
        } else {
            if (mode==='mac-settings') d.w.desktopOptions({reduced:false});
            p=d.tick(delay);
        }
        assert.ok(Math.abs(drift())<.01,mode+' recovery '+delay);
        while (age()<2250) p=d.tick();
        assert.ok(Math.abs(drift())<.01,mode+' impact '+delay);
        if (mode==='mac' || mode==='mac-hidden') {
            const anchors=d.messages.filter(m=>m.startsWith('spin begin '));
            assert.equal(anchors.length,delay>250?2:1);
            if (delay>250) assert.ok(Number(anchors.at(-1).split(' ')[2])>2.15);
            const last=d.messages.filter(m=>/^spin [0-9]/.test(m)).at(-1);
            assert.ok(Number(last.split(' ')[1])*1000-age()>120);
        }
        while (p.state==='spinFall' && age()<4200) p=d.tick();
        assert.ok(Math.abs(age()-3600)<17);
        assert.equal(d.run('hits.length'),1);
        assert.equal(d.run('spinClock'),null);
        d.w.muciStop();
        assert.deepEqual(d.pending(),[false,false]);
    }
}
// An arbitrarily long pause may finish the clip, never simulate an entire
// suspended session. Explicit stops must discard both clocks immediately.
for(const windows of [false,true]) {
    const d=desktop(windows);
    d.w.document.hidden=false;
    d.input(320,240);d.tick();
    d.run("cat.trigger('spinFall')");d.tick();
    d.run('let updates=0; const saved=cat.update; cat.update=(...a)=>{updates++;return saved(...a)}');
    assert.notEqual(d.tick(3600000).state,'spinFall');
    assert.ok(d.run('updates')<=218);
    d.w.muciStop();
    assert.equal(d.run('spinClock'),null);
    assert.deepEqual(d.pending(),[false,false]);
}
console.log('PASS desktop sound clock, hidden WebKit, unavailable preview, edits, bounded recovery and WebView2');
{
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciScale=.64;
    d.input(310,240);
    d.tick();
    d.run("cat.trigger('spinFall')");
    d.tick();
    const original=d.run('cat');
    d.w.muciStop(true);
    assert.equal(d.run('cat'),null);
    assert.deepEqual(d.pending(),[false,true]);
    d.input(310,240);
    assert.equal(d.run('cat'),original);
    assert.equal(d.tick().state,'spinFall');
    d.w.muciStop(true);
    d.timeout();
    assert.deepEqual(d.pending(),[false,false]);
    d.input(310,240);
    assert.notEqual(d.run('cat'),original);
    d.run("cat.trigger('spinFall')");
    d.tick();
    const before=d.run('cat');
    d.w.muciStop();
    d.input(310,240);
    assert.notEqual(d.run('cat'),before);
}
console.log('PASS immediate exclusion, short focus return, expiry and explicit stop');
// Losing focus to an excluded application stops sound and paint. A
// transient return to the very same view must not pause the clip clock,
// leak the prior image or replay the original state change.
for (const hz of [60,120]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciScale=.64;
    d.w.muciDisplayHz=hz;
    d.canvas.toDataURL=()=> 'data:image/png;base64,AA==';
    d.input(310,240);d.tick();
    d.run("let hits=[],stops=0; sound.change=s=>{if(s==='spinFall')hits.push(performance.now())};sound.reset=()=>stops++;cat.trigger('spinFall')");
    let p=d.tick();
    const age=()=>d.run('performance.now()-hits[0]');
    const check=()=>assert.ok(Math.abs(p.pose.eyes.phase*3600/(6*Math.PI)-age())<.01);
    const controller=d.run('cat');
    while (age()<1570) p=d.tick();
    for (const delay of [5,50,96,99]) {
        check();
        d.w.muciStop(true);
        assert.equal(d.run('spinClock'),null);
        assert.equal(d.run('cat'),null);
        assert.deepEqual(d.pending(),[false,true]);
        const count=d.messages.length;
        assert.equal(d.spaceAfter(delay),null);
        assert.equal(d.messages.length,count);
        d.input(310,240);
        assert.equal(d.run('cat'),controller);
        p=d.tick(1000/hz);
        check();
        const anchor=d.messages.slice(count).find(m=>m.startsWith('spin begin '));
        assert.ok(Math.abs(Number(anchor.split(' ')[2])*1000-age())<.01);
    }
    while (age()<2260) p=d.tick();
    check();
    while (p.state==='spinFall' && age()<4000) p=d.tick();
    assert.ok(Math.abs(age()-3600)<17);
    assert.equal(d.run('hits.length'),1);
    assert.equal(d.run('stops'),4);
    d.w.muciStop();
    assert.deepEqual(d.pending(),[false,false]);
}
console.log('PASS rapid excluded-app returns keep the original clip clock without replaying sound');

for(const win of [true,false]) {
    const d=desktop(win);
    d.run(read('Resources/classic.js'));
    const {colour}=d.w.muciClassic;
    assert.equal(d.w.muciClassic.migrate,undefined);
    assert.equal(d.w.muciClassic.imported,undefined);
    assert.equal(colour('#18c'),'#1188cc');
    assert.equal(colour('rgb(28, 127, 196)'),'#1c7fc4');
    assert.equal(colour('28,127,196'),'#1c7fc4');
    for(const bad of ['1,256,0','12','-1,0,0','fff;','',null])assert.equal(colour(bad),null);
    d.w.desktopOptions({mark:'system',avoidText:true});
    d.input(55,80);d.tick();
    d.w.muciText(true);
    assert.equal(d.canvas.style.opacity,'0');
    assert.match(d.canvas.style.transition,/120ms/);
    d.input(675,390,.64,'left');d.input(675,390,.64,'hold');d.input(675,390,.64,'scroll');
    // Track the controller even after the fade stops producing canvas frames.
    for(let i=0;i<12;i++){
        const frame=d.tick();
        assert(!/paw|roll|stretch/.test(d.run('cat.state')));
        if(i<7)assert(frame);
        if(i>=8)assert.equal(frame,null);
    }
    d.w.muciText(false);
    assert.equal(d.canvas.style.opacity,'1');
    const p=d.tick();
    assert.ok(p.away<=8,'catch up before fade in '+p.away);
    d.w.muciText(true);d.w.muciStop();
    assert.equal(d.canvas.style.opacity,'1');
}
console.log('PASS Mac and Windows text avoidance, recovery, colour parsing and removal of preference import');

// WebView2 must not show the bitmap over a visible arrow, including
// delayed native messages, switching to a text cursor and release.
{
    const d=desktop(true),sent=[];
    let marker;
    d.w.document.createElement=()=>({style:{},getContext:()=>new Proxy({},{get:()=>noop})});
    d.w.document.body.append=el=>{marker=el};
    d.w.catHost={send:(kind,flag)=>sent.push([kind,flag])};
    d.w.Path2D=class {moveTo(){} ellipse(){}};
    d.run(read('Resources/paws.js'));
    for(const mark of ['dot','paw']){
        d.w.desktopOptions({mark,replaceArrow:true});
        d.w.muciMark(1000,{hotspot:{x:1,y:1}},2,.64);
        assert.equal(marker.hidden,true);
        assert.deepEqual(sent.at(-1),['cursor',true]);
        d.w.muciCursorHidden(true);assert.equal(marker.hidden,false);
        d.w.muciCursorHidden(false);assert.equal(marker.hidden,true);
        d.w.desktopOptions({mark:'system',replaceArrow:false});
        assert.deepEqual(sent.at(-1),['cursor',false]);
        d.w.muciCursorHidden(true);assert.equal(marker.hidden,true);
    }
}
console.log('PASS markers wait for Windows cursor acknowledgement and discard stale replies');

// Reuse must save encodes, not omit poses. Check both key invalidation
// while running and explicit invalidation between runs.
{
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciDisplayHz=120;
    let n=0, next, prev;
    d.w.CatRig.draw=(_,pose,opt)=>{next=JSON.stringify([d.w.CatRig.coat,pose,opt])};
    const saved=new Map();
    d.canvas.toDataURL=()=>{
        const data=Buffer.from(String(++n)).toString('base64');
        saved.set(data,next);
        return 'data:image/png;base64,'+data;
    };
    d.input(400,300);d.tick();
    d.run("let starts=0; sound.change=s=>{if(s==='spinFall')starts++}");
    function cycle(edit) {
        d.messages.length=0;
        const was=n;
        d.run("cat.trigger('spinFall')");
        let i=0;
        while (d.tick().state==='spinFall') {
            if (++i===40 && edit) edit();
            assert.ok(i<230);
        }
        const seq=d.messages.filter(m=>/^spin [0-9]/.test(m)).map(m=>m.split(' '));
        assert.ok(seq.length>=415);
        const frames=seq.map(m=>saved.get(m[5]));
        assert.ok(frames.every(Boolean));
        if (prev && !edit && n-was<30) assert.deepEqual(frames.slice(20),prev.slice(20));
        prev=frames;
        return n-was;
    }
    assert.ok(cycle()>400);
    cycle();
    assert.ok(cycle()<30);
    assert.ok(cycle(()=>{d.w.CatRig.coat='black'})>240);
    assert.ok(prev.slice(-240).every(r=>JSON.parse(r)[0]==='black'));
    cycle();
    assert.ok(cycle(()=>d.resize(1024,768))>240);
    assert.ok(prev.slice(-240).every(r=>{const v=JSON.parse(r)[2].view;return v[2]-v[0]===1024 && v[3]-v[1]===768}));
    d.w.desktopOptions({debug:false,reduced:false});
    assert.ok(cycle()>400);
    assert.equal(d.run('starts'),7);
}
// Spend the time budget only when a pose has actually been sent.
// A slow synchronous encode should not consume the next preview step.
{
    const d=desktop();
    d.w.document.hidden=false; d.w.muciDisplayHz=120;
    d.input(400,300); d.tick();
    const real=d.w.performance.now;
    let cost=0,limited=0;
    d.w.performance.now=()=>real()+cost;
    d.canvas.toDataURL=()=>{cost+=7;return 'data:image/png;base64,AA=='};
    d.run("cat.trigger('spinFall')");
    for (let i=0;i<305;i++) {
        cost=0;
        d.tick(1000/120);
        if (i>30 && cost===7) limited++;
    }
    assert.ok(limited>180);
    const stamps=d.messages.filter(m=>/^spin [0-9]/.test(m)).map(m=>+m.split(' ')[1]).filter(x=>x>=.2);
    assert.ok(stamps.length>260);
    for (let i=1;i<stamps.length;i++) assert.ok(Math.abs(stamps[i]-stamps[i-1]-1/120)<.0001);
}
console.log('PASS exact preview cache, coat invalidation, slow encodes and complete timeline');

// Real transition near the end of the second spin: at 60 callbacks/s,
// two 120 Hz exports per tick maintain the current lead but never grow it.
// Repeat from a cold clip. Reusing a previous clip would hide starvation.
for (const [peak,cost] of [[120,3.8],[120,4.6],[90,4.1],[60,6.5]]) {
    const d=desktop();
    d.w.document.hidden=false;
    d.w.muciDisplayHz=peak;
    d.input(400,300);d.tick();
    const wall=d.w.performance.now;
    let work=0,first,tail,deliveries=0;
    d.w.performance.now=()=>wall()+work;
    d.canvas.toDataURL=()=>{work+=cost;return 'data:image/png;base64,AA=='};
    d.run("let onsets=0; sound.change=s=>{if(s==='spinFall')onsets++}; cat.trigger('spinFall')");
    function paint(dt) {
        work=0;
        const pos=d.messages.length;
        const p=d.tick(dt);
        if(first===undefined) first=wall();
        const batch=d.messages.slice(pos).filter(m=>/^spin [0-9]/.test(m));
        assert.ok(batch.length<=(peak>60?4:3));
        for (const m of batch) {
            const due=Number(m.split(' ')[1])*1000;
            if(tail!==undefined) assert.ok(due>tail && due-tail<17.001);
            tail=due;
            deliveries++;
        }
        const age=wall()-first;
        assert.ok(tail-age<=400.01);
        if(p.state==='spinFall' && age>=200 && age<3200) assert.ok(Math.abs(p.pose.eyes.phase*3600/(6*Math.PI)-age)<.01);
        work=0;
    }
    const age=()=>wall()-first, lead=()=>tail-age();
    paint(1000/60);
    while(age()<2780)paint(1000/60);
    assert.ok(lead()>320,'cold lead '+lead()+'ms at '+peak+'Hz');
    d.spaceAfter(0);
    while(age()<3040)paint(1000/60);
    for (const dt of [45,25,16,66,193]) {
        if(dt===193) d.spaceAfter(0);
        assert.ok(lead()>dt+16,[peak,dt,lead()].join('/'));
        paint(dt);
    }
    while(d.run('cat.state')==='spinFall')paint(1000/60);
    assert.ok(deliveries>=Math.floor(3.39*peak)+10);
    assert.equal(d.run('onsets'),1);
    assert.equal(d.messages.filter(m=>m.startsWith('spin begin ')).length,1);
}
console.log('PASS cold 60/90/120 Hz reserve with costly PNGs and 45, 25, 16, 66, 193 ms Space callbacks');
