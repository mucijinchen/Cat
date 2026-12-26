'use strict';
// Replay the shared desktop entry point with simulated WebView layout and frame events.
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const noop = () => {};
function desktop() {
    let now = 1000, next, ball, pose, timer;
    const messages = [], listeners = [], visibility = [];
    const paint = new Proxy({}, {get: () => noop});
    const surface = () => ({style:{}, getContext:()=>paint, cloneNode:surface});
    const canvas = surface();
    const w = vm.createContext({
        performance:{now:()=>now}, innerWidth:800, innerHeight:600, devicePixelRatio:2,
        document:{querySelector:()=>canvas, body:{append:v=>{ball=v}},
            addEventListener:(type,f)=>{if(type==='visibilitychange')visibility.push(f)}},
        webkit:{messageHandlers:{status:{postMessage:text=>messages.push(text)}}},
        requestAnimationFrame:f=>{assert.ok(!next);next=f;return 1},
        cancelAnimationFrame:()=>{next=null},
        setTimeout:(f,delay)=>{assert.ok(!timer);timer={f,delay};return 1},
        clearTimeout:()=>{timer=null},
        addEventListener:(type,f)=>{if(type==='resize')listeners.push(f)}
    });
    w.window = w;
    const run = code => vm.runInContext(code,w);
    for (const [,name] of read('Resources/index.html').matchAll(/<script src="([^"]+)"/g)) {
        const dir = name==='yarn.js' ? 'Vendor/CatCursor/Resources/' :
            ['desktop.js','mixer.js'].includes(name) ? 'Resources/' : 'Vendor/Original/';
        run(read(dir+name));
    }
    run(read('Resources/bridge.js'));
    run(read('Resources/desktopUI.js'));
    w.CatRig.draw = noop;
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
    function showAfter(ms) {
        now+=ms;
        w.document.hidden=false;
        pose=null;
        for (const f of visibility) f();
        return pose;
    }
    return {w,canvas,ball,messages,input,tick,resize,run,timeout,showAfter,
            pending:()=>[!!next,!!timer]};
}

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
    assert.deepEqual(d.pending(),[true,false]);
    // A small change in position must also recover the first frame after
    // rest, even if the pending display callback has already been delayed.
    for(let i=1;i<=4;i++) {
        d.input(320+i*.5,240);
        assert.deepEqual(d.pending(),[true,true]);
        assert.equal(d.timeout().hotspot.x,320+i*.5);
        for(let j=0;j<6;j++)assert.ok(d.tick());
    }
    for(let i=0;i<20;i++)assert.ok(d.tick());
    assert.deepEqual(d.pending(),[true,false]);
    // A roll can start well after the initial WebKit warm-up.
    d.w.input(322,240,'orange',.64,'scroll',0,32);
    assert.equal(d.tick().state,'roll');
    assert.deepEqual(d.pending(),[true,true]);
    assert.equal(d.timeout().state,'roll');
    for(let i=0;i<150;i++)assert.ok(d.tick());
    assert.deepEqual(d.pending(),[true,false]);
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
console.log('PASS viewport recovery, zero-size startup, DPR alignment and desktop frame recovery/cancellation');
