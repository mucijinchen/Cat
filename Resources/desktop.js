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
let ballX, ballY, canvasX, canvasY, canvasCorrection, ballCorrection;
let viewportWidth, viewportHeight;
let frameCount = 0, started = 0, worst = 0;
let recoveryTimer = null, recoverUntil = 0;

// A trackpad swipe can interrupt WebKit before macOS announces a Space
// change. Arm a deadline for each visible Mac desktop frame, even when the
// pointer is still. Normally RAF cancels it before it fires. Only the first
// callback may draw, and a hidden or stopped pet has no fallback work.
function nextFrame(now, recovered) {
    if (!recoverUntil || document.hidden !== false) {
        frame = requestAnimationFrame(tick);
        return;
    }
    const budget = now < recoverUntil || cat.state === 'roll' ? 21 : 32;
    frame = requestAnimationFrame(t => {
        clearTimeout(recoveryTimer);
        recoveryTimer = null;
        // A late display callback can land just after a recovery draw.
        if (recovered && t-now < 6) nextFrame(now,true);
        else tick(t);
    });
    recoveryTimer = setTimeout(() => {
        recoveryTimer = null;
        if (document.hidden || !cat) return;
        cancelAnimationFrame(frame);
        tick(performance.now(),true);
    },Math.max(6,now + budget - performance.now()));
}

// WebKit and Chromium can round fractional CSS layout sizes before compositing.
// Use an integer layout box and restore the exact backing size about its top left.
function layoutBitmap(layer,width,height) {
    if (layer.width !== width) layer.width = width;
    if (layer.height !== height) layer.height = height;
    const w = Math.max(1,Math.round(width/ratio)), h = Math.max(1,Math.round(height/ratio));
    layer.style.width = w+'px';
    layer.style.height = h+'px';
    layer.style.transformOrigin = '0 0';
    return ' scale('+(width/(w*ratio))+','+(height/(h*ratio))+')';
}

// A pointer sample can precede the new WebView layout. Keep the original
// coordinates so a larger screen can recover a pointer clamped by the old one.
function syncViewport(replay = true) {
    const width = innerWidth, height = innerHeight;
    if (!cat || width <= 0 || height <= 0) return false;
    if (width !== viewportWidth || height !== viewportHeight) {
        const clipped = lastMove && ((width > viewportWidth && lastMove.x > viewportWidth) ||
                                    (height > viewportHeight && lastMove.y > viewportHeight));
        viewportWidth = width;
        viewportHeight = height;
        cat.setBounds(width,height);
        if (replay && clipped) cat.pointerMove(lastMove.x,lastMove.y,performance.now());
    }
    return true;
}
window.addEventListener?.('resize',()=>syncViewport());

function stepCat(dt,now) {
    const before = cat.state;
    const p = cat.update(dt,now);
    // The state callback has just started the sound. The controller
    // already advanced by dt, even on a late first display callback.
    if (p.state==='spinFall' && before!==p.state) window.desktopSpin?.begin(dt);
    return p;
}
function tick(now,recovered = false) {
    if (!syncViewport()) {
        if (cat) frame = requestAnimationFrame(tick);
        return;
    }
    // A WebView can move between displays without reloading the page.
    if (ratio !== devicePixelRatio) {
        ratio = devicePixelRatio;
        sizeBallCanvas();
        canvasCorrection = undefined;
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
    let p;
    if (last === null) {
        const first = stepCat(.05,now);
        if (first.state==='spinFall' && window.desktopSpin?.active()) p=first;
        last = 0;
    }
    const elapsed = Math.max(.001, (now-last)/1000);
    let dt = Math.min(.1,elapsed);
    last = now;
    // Sit ignores up to 3.5 pt. Sleeping uses 2 pt. A residual distance
    // from the last drag is not new motion when the threshold changes.
    const tune=CatController.TUNE, wake=tune.wakePx;
    if (!freshMotion && (cat.state==='lieDown' || cat.state==='sleep')) tune.wakePx=Math.max(wake,3.5);
    freshMotion=false;
    try {
        if (p) dt=.05;
        else if (cat.state === 'spinFall' && window.desktopSpin?.active()) {
            // Do not lose clip time after a >100 ms WebKit stall. The
            // preview already delivered intermediate poses to the display.
            const gap = window.desktopSpin.advance(Math.min(elapsed,0.35));
            const n = gap > .03 ? Math.ceil(gap*60) : 1;
            dt = gap/n;
            for (let i=n-1; i>0; i--) cat.update(dt,now-i*dt*1000);
        } else if (dt > .05) {
            dt /= 2;
            const first = stepCat(dt,now);
            if (first.state==='spinFall' && window.desktopSpin?.active()) p=first;
        }
        if (!p) p = stepCat(dt,now);
    }
    finally { tune.wakePx=wake; }
    sound.frame(p.state);
    paintCat(p);
    drawYarn(p,dt,now);
    window.desktopMotion?.(p,now);
    if (!reported) {
        reported = true;
        webkit.messageHandlers.status.postMessage('drawn');
    }
    nextFrame(now,recovered);
}
function paintCat(p) {
    const ox=p.x-p.hotspot.x, oy=p.y-p.hotspot.y;
    const back = Math.min(.4,12*p.scale/(Math.hypot(ox,oy)||1))*(1-(p.grip?.g||0));
    p.x += ox*back; p.y += oy*back;
    // Project to whole device pixels using the DMG overlay camera.
    const width=Math.ceil(250*p.scale*ratio), height=Math.ceil(235*p.scale*ratio);
    if(!canvasCorrection || canvas.width!==width || canvas.height!==height) {
        canvasCorrection = layoutBitmap(canvas,width,height);
        canvasX = canvasY = undefined;
    }
    const x=Math.round((p.x-125*p.scale)*ratio)/ratio, y=Math.round((p.y-175*p.scale)*ratio)/ratio;
    p.originX=x; p.originY=y;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    if (!window.desktopMotion && (canvasX!==x || canvasY!==y)) {
        canvas.style.transform = 'translate3d('+x+'px,'+y+'px,0)' + canvasCorrection;
        canvasX=x; canvasY=y;
    }
    ctx.clearRect(0,0,width/ratio,height/ratio);
    ctx.save();
    ctx.translate(-x,-y);
    CatRig.draw(ctx,p.pose,{x:p.x,y:p.y,scale:p.scale,view:[0,0,viewportWidth,viewportHeight]});
    ctx.restore();
}
function input(x,y,coat,scale,action,dx,dy) {
    const now = performance.now();
    CatRig.coat = coat;
    if (!cat && CatClips.animal===CatRig.animal) window.resumeSpin?.(scale);
    if (cat && CatClips.animal!==CatRig.animal) stopCat();
    CatClips.animal=CatRig.animal;
    if (!cat) {
        cat = CatController.create({x,y,scale});
        recoverUntil = window.desktopOptions && !window.chrome?.webview ? now+500 : 0;
        viewportWidth = viewportHeight = undefined;
        cat.on('hit',h=>sound.paw(h.side));
        cat.on('state',s=>sound.change(s.state,s.prev));
        cat.on('meow',m=>sound.meow(m.loud));
        frameCount = started = worst = 0;
        last = null;
        frame = requestAnimationFrame(tick);
    }
    const moved = !lastMove || x!==lastMove.x || y!==lastMove.y;
    if (recoverUntil && (moved || action)) {
        // Tighten the deadline after input. Also cover the first frame
        // after a hidden view becomes active again.
        const wasIdle = now >= recoverUntil;
        recoverUntil = Math.max(recoverUntil,now+200);
        if (last !== null && (wasIdle || recoveryTimer === null) && document.hidden === false) {
            if (recoveryTimer !== null) clearTimeout(recoveryTimer);
            cancelAnimationFrame(frame);
            nextFrame(last,false);
        }
    }
    if (moved) syncViewport(false);
    cat.setScale(scale);
    if (moved) {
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
    if (recoveryTimer !== null) clearTimeout(recoveryTimer);
    recoveryTimer = null;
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
function sizeBallCanvas() {
    const pixels = Math.round(300*ratio);
    ballCorrection = layoutBitmap(ballCanvas,pixels,pixels);
    brush.setTransform(ratio,0,0,ratio,0,0);
}
sizeBallCanvas();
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
    const x = Math.round(b.x*ratio-ballCanvas.width/2)/ratio;
    const y = Math.round(b.z*sin*ratio-ballCanvas.height/2)/ratio;
    ballCanvas.hidden = false;
    ballCanvas.style.opacity = held ? 1 : Math.min(1,(900-now+released)/500);
    ballX=x; ballY=y;
    if (!window.desktopMotion) ballCanvas.style.transform = 'translate3d('+x+'px,'+y+'px,0)' + ballCorrection;
    brush.clearRect(0,0,ballCanvas.width/ratio,ballCanvas.height/ratio);
    brush.save();
    brush.translate(-x,-y);
    yarn.draw(brush);
    brush.restore();
}
