'use strict';
// Cat Cursor DMG wake rules and camera. The separate ball layer is from
// the MIT CatCursor desktop adapter used in Cat 1.7.
Object.assign(CatController.TUNE, {wakePx:2, runWakePx:0});
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
let ratio = devicePixelRatio;
canvas.width = canvas.height = 300 * ratio;
ctx.scale(ratio, ratio);
let cat, last, lastMove, frame, reported, freshMotion=false;
let canvasX, canvasY;
let frameCount = 0, started = 0, worst = 0;
function tick(now) {
    // A WebView can move between displays without reloading the page.
    if (ratio !== devicePixelRatio) {
        ratio = devicePixelRatio;
        ballCanvas.width = ballCanvas.height = Math.round(300 * ratio);
        brush.setTransform(ratio,0,0,ratio,0,0);
        canvasX = canvasY = undefined;
    }
    if (!started) started = now;
    if (now > started + 500) {
        frameCount++;
        worst = Math.max(worst,now-last);
        if (now > started+3500) {
            webkit.messageHandlers.status.postMessage("fps "+(1000*frameCount/(now-started-500)).toFixed(1)+" worstMs "+worst.toFixed(1));
            started = frameCount = worst = 0;
        }
    }
    // Match the supplied overlay's first visible pose and animation clock.
    if (last === null) {
        cat.update(.05,now);
        last = 0;
    }
    let dt = Math.min(.1, Math.max(.001, (now-last)/1000));
    last = now;
    // Sit ignores up to 3.5 pt. Sleeping uses 2 pt. A residual distance
    // from the last drag is not new motion when the threshold changes.
    const tune=CatController.TUNE, wake=tune.wakePx;
    if (!freshMotion && (cat.state==='lieDown' || cat.state==='sleep')) tune.wakePx=Math.max(wake,3.5);
    freshMotion=false;
    if (dt > .05) { dt /= 2; cat.update(dt,now); }
    let p;
    try { p = cat.update(dt, now); }
    finally { tune.wakePx=wake; }
    sound.frame(p.state);
    const ox=p.x-p.hotspot.x, oy=p.y-p.hotspot.y;
    const back = Math.min(.4,12*p.scale/(Math.hypot(ox,oy)||1))*(1-(p.grip?.g||0));
    p.x += ox*back; p.y += oy*back;
    // Project to whole device pixels using the DMG overlay camera.
    const width=Math.ceil(250*p.scale*ratio), height=Math.ceil(235*p.scale*ratio);
    if(canvas.width!==width || canvas.height!==height) {
        canvas.width=width; canvas.height=height;
        canvas.style.width=width/ratio+'px'; canvas.style.height=height/ratio+'px';
    }
    const x=Math.round((p.x-125*p.scale)*ratio)/ratio, y=Math.round((p.y-175*p.scale)*ratio)/ratio;
    p.originX=x; p.originY=y;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    if (canvasX!==x || canvasY!==y) {
        canvas.style.transform = 'translate3d('+x+'px,'+y+'px,0)';
        canvasX=x; canvasY=y;
    }
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.save();
    ctx.translate(-x,-y);
    CatRig.draw(ctx,p.pose,{x:p.x,y:p.y,scale:p.scale,view:[0,0,innerWidth,innerHeight]});
    ctx.restore();
    drawYarn(p,dt,now);
    if (!reported) {
        reported = true;
        webkit.messageHandlers.status.postMessage('drawn');
    }
    frame = requestAnimationFrame(tick);
}
function input(x,y,coat,scale,action,dx,dy) {
    const now = performance.now();
    CatRig.coat = coat;
    if (cat && CatClips.animal!==CatRig.animal) stopCat();
    CatClips.animal=CatRig.animal;
    if (!cat) {
        cat = CatController.create({x,y,scale});
        cat.setBounds(innerWidth,innerHeight);
        cat.on('hit',h=>sound.paw(h.side));
        cat.on('state',s=>sound.change(s.state,s.prev));
        cat.on('meow',m=>sound.meow(m.loud));
        frameCount = started = worst = 0;
        last = null;
        frame = requestAnimationFrame(tick);
    }
    cat.setScale(scale);
    if (!lastMove || x!==lastMove.x || y!==lastMove.y) {
        freshMotion=true;
        cat.pointerMove(x,y,now);
        lastMove = {x,y};
    }
    if (action==='hold') { cat.grab({height:2,dy:0}); return; }
    if (action==='release') { cat.drop(); return; }
    if (action==='drag' && !held) beginYarn(x,y,scale);
    if (action==='drop' && held) releaseYarn(now);
    if (action==='drag' || action==='drop') return;
    if (action==='scroll') cat.scroll(dx,dy,now);
    else if (action) cat.press(action,x,y,now);
}
function stopCat() {
    sound.reset();
    cancelAnimationFrame(frame);
    held = false;
    yarn = cat = lastMove = null;
    ballCanvas.hidden = true;
    ctx.clearRect(0,0,canvas.width,canvas.height);
}
window.onerror = message => webkit.messageHandlers.status.postMessage(String(message));
webkit.messageHandlers.status.postMessage('ready');

// Separate layer lets the released ball travel independently of the cat.
const ballCanvas = canvas.cloneNode();
document.body.append(ballCanvas);
const brush = ballCanvas.getContext('2d');
brush.scale(ratio,ratio);
const sin = Math.sin(CatRig.ELEVATION), cos = Math.cos(CatRig.ELEVATION);
let yarn, held = false, released, gripTime, grabbed;
function beginYarn(x,y,scale) {
    yarn = createYarn();
    yarn.bounds(0,innerWidth,0,innerHeight,scale,true);
    const b = yarn.b;
    b.x = x;
    b.z = (y+b.r*cos)/sin;
    for (const [i,t] of b.tail.entries()) {
        t.x = x+i*b.r*.2;
        t.z = b.z+Math.sin(i*.62)*b.r*.42;
    }
    held = true;
    gripTime = 0;
    grabbed = cat.grab({height:b.r*1.45/scale,dy:b.r*cos});
}
function releaseYarn(now) {
    cat.drop();
    held = false;
    released = now;
    const b = yarn.b;
    const speed = Math.hypot(b.vx,b.vz);
    const factor = speed < 60 ? 0 : Math.min(1,1100/speed);
    b.vx *= factor;
    b.vz *= factor;
}
function drawYarn(p,dt,now) {
    if (!yarn) return;
    const b = yarn.b;
    if (held) {
        if (!grabbed) grabbed = cat.grab({height:b.r*1.45/p.scale,dy:b.r*cos});
        gripTime += dt;
        const g = p.grip?.g || 0, angle = p.pose.root.yaw;
        const x = p.hotspot.x, y = p.hotspot.y+b.r*cos;
        const tx = x+g*((p.grip?.x || 0)+Math.sin(angle)*b.r*.85-x);
        const ty = y+g*((p.grip?.y || 0)+Math.cos(angle)*b.r*.85*sin-y);
        const blend = Math.max(1-Math.exp(-dt/.035),Math.min(1,gripTime/.3));
        yarn.carry(b.x+(tx-b.x)*blend,b.z+(ty/sin-b.z)*blend,dt);
    } else if (now-released>=900) {
        ballCanvas.hidden = true;
        yarn = null;
        return;
    }
    yarn.step(dt,held);
    const x = Math.round(b.x)-150, y = Math.round(b.z*sin)-150;
    ballCanvas.hidden = false;
    ballCanvas.style.opacity = held ? 1 : Math.min(1,(900-now+released)/500);
    ballCanvas.style.transform = 'translate3d('+x+'px,'+y+'px,0)';
    brush.clearRect(0,0,300,300);
    brush.save();
    brush.translate(-x,-y);
    yarn.draw(brush);
    brush.restore();
}
