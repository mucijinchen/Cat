'use strict';
// Cat Cursor DMG wake rules and camera. The separate ball layer is from
// the MIT CatCursor desktop adapter used in Cat 1.7.
Object.assign(CatController.TUNE, {wakePx:2, runWakePx:0});
// Each Mac navigation installs a reporter bound to that document. Other
// hosts and independent WKWebView probes retain the ordinary string bridge.
function muciPostStatus(message) {
    if (typeof window.muciReport === 'function') window.muciReport(message);
    else webkit.messageHandlers.status.postMessage(message);
}
// Only the native Mac studio reads its toy bitmap back on every pose.
// Cache an exact stationary frame, never the simulation or the depth order.
// The thread may move without the ball, and a spin may leave its centre fixed.
let toyFrame=null;
function reuseStudioToy(b,x,y) {
    const key=JSON.stringify([x,y,ratio,ballCanvas.width,ballCanvas.height,
        b.x,b.y,b.z,b.r,b.m,b.tail]);
    if (toyFrame?.source===yarn && toyFrame.key===key && toyFrame.packed) return true;
    toyFrame={source:yarn,key,packed:null};
    return false;
}
// Premultiplied lossless sprite spans shared by the two Mac native views.
const muciSpritePacket=(()=>{
    let memory=new Uint32Array(0);
    // Flat fur often occupies most of a Retina frame. Compress only
    // identical premultiplied pixels. Short spans stay verbatim. A repeat
    // always saves at least one word even if it splits a literal twice.
    function packColourRuns(out,n) {
        let write=2;
        for(let read=2;read<n;){
            const offset=out[read++], length=out[read++];
            const first=read, end=first+length;
            let literal=first;
            while(read<end) {
                const start=read, pixel=out[read++];
                while(read<end && out[read]===pixel)read++;
                const copies=read-start;
                if(copies<8)continue;
                if(start>literal) {
                    out[write++]=offset+literal-first;
                    out[write++]=start-literal;
                    while(literal<start) out[write++]=out[literal++];
                }
                out[write++]=offset+start-first;
                out[write++]=0x80000000|copies;
                out[write++]=pixel;
                literal=read;
            }
            if(end>literal) {
                if(literal===first && write===first-2) {write=end;continue}
                out[write++]=offset+literal-first;
                out[write++]=end-literal;
                while(literal<end) out[write++]=out[literal++];
            }
        }
        return write;
    }
    function pack(c,ox=0,oy=0,w=c.width,h=c.height,origin=null) {
        const area=w*h;
        const bits=c.getContext('2d').getImageData(ox,oy,w,h).data;
        const rgba=new Uint32Array(bits.buffer);
        if(memory.length<2*area+4)memory=new Uint32Array(2*area+4);
        const out=memory;
        out[0]=w;out[1]=h;
        let n=2,i=0;
        while(i<area){
            while(i<area && !rgba[i])i++;
            if(i>=area)break;
            const start=i;
            out[n++]=start;
            const index=n++;
            while(i<area && rgba[i]){
                const color=rgba[i++],a=color>>>24;
                out[n++]=a===255?color:(((color&255)*a+127)/255|0) |
                    ((((color>>>8)&255)*a+127)/255<<8) |
                    ((((color>>>16)&255)*a+127)/255<<16) | (a<<24);
            }
            out[index]=i-start;
        }
        // Bound the decoded image by the occupied runs, including ears,
        // guides, shadows and effects. Keep the original sampling grid and
        // add a guard band. No second pixel scan or atlas of poses needed.
        if (origin && n>2) {
            let x0=w,x1=0;
            const grid=Math.max(1,Math.round(16*ratio));
            const y0=Math.max(0,grid*Math.floor((Math.floor(out[2]/w)-2)/grid));
            let end=0;
            for(let j=2;j<n;j+=2+out[j+1]){
                const x=out[j]%w, right=x+out[j+1];
                if (right>w) {x0=0;x1=w}
                else {x0=Math.min(x0,x); x1=Math.max(x1,right)}
                end=out[j]+out[j+1];
            }
            x0=Math.max(0,grid*Math.floor((x0-2)/grid));
            x1=Math.min(w,grid*Math.ceil((x1+2)/grid));
            out[0]=x1-x0;out[1]=Math.min(h,grid*Math.ceil((Math.ceil(end/w)+2)/grid))-y0;
            for(let j=2;j<n;j+=2+out[j+1])
                out[j]=(Math.floor(out[j]/w)-y0)*out[0]+out[j]%w-x0;
            origin.x+=x0/ratio;origin.y+=y0/ratio;
        }
        if(n>=512)n=packColourRuns(out,n);
        const bytes=new Uint8Array(out.buffer,0,n*4);
        if(bytes.toBase64)return bytes.toBase64();
        let result='';
        for(let j=0;j<bytes.length;j+=8192)
            result+=String.fromCharCode.apply(null,bytes.subarray(j,j+8192));
        return btoa(result);
    }

    return function (x,y) {
        let bx=0,by=0,ball='';
        if (yarn && !ballCanvas.hidden && toyFrame?.source===yarn && toyFrame.packed) {
            [bx,by,ball]=toyFrame.packed;
        } else if(yarn && !ballCanvas.hidden) {
            const [left,top,right,bottom]=yarn.box2(),b=yarn.b;
            const inset=8+b.r*.65;
            const x0=Math.max(0,Math.floor((Math.min(left,b.x-2*b.r)-ballX-inset)*ratio));
            const y0=Math.max(0,Math.floor((Math.min(top,yarn.center().y-1.45*b.r)-ballY-inset)*ratio));
            const w=Math.min(ballCanvas.width,Math.ceil((Math.max(right,b.x+2*b.r+b.y*.34)-ballX+inset)*ratio))-x0;
            const h=Math.min(ballCanvas.height,Math.ceil((Math.max(bottom,b.z*sin+b.r+b.y*.08)-ballY+inset)*ratio))-y0;
            if(w>0 && h>0) {
                bx=ballX+x0/ratio; by=ballY+y0/ratio;
                ball=pack(ballCanvas,x0,y0,w,h);
                if (toyFrame?.source===yarn) toyFrame.packed=[bx,by,ball];
            }
        }
        const origin={x,y};
        const body=pack(canvas,0,0,canvas.width,canvas.height,origin);
        // Keep the legacy depth field so later guide and sleep data retain their offsets.
        return [ratio,origin.x,origin.y,body,bx,by,ball,false];
    };
})();

const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d',{willReadFrequently:!!(window.localSpriteOutput || window.muciNativeMotion)});
let ratio = devicePixelRatio;
canvas.width = canvas.height = 300 * ratio;
ctx.scale(ratio, ratio);
let cat, last, lastMove, frame, reported, freshMotion=false;
let ballX, ballY, canvasX, canvasY, canvasCorrection, ballCorrection;
let viewportWidth, viewportHeight;
let frameCount = 0, started = 0, worst = 0;
let recoveryTimer = null, recoverUntil = 0;

let scaleNow, scaleGoal, lastInput = 0, nap, busy = false;
let sceneSuspended = false, viewportStart, waitingFor;
function setSceneVisible(visible) {
    if (sceneSuspended === !visible) return;
    sceneSuspended = !visible;
    if (sceneSuspended) {
        clearSleepMarks();
        cancelAnimationFrame(frame);
        if (recoveryTimer !== null) clearTimeout(recoveryTimer);
        recoveryTimer = null;
        if (nap != null) clearTimeout(nap);
        nap = null;
    } else if (cat) {
        if (last !== null) last = performance.now();
        frameCount = started = worst = 0;
        frame = requestAnimationFrame(tick);
    }
}
// AppKit can move the panel before WebKit changes its layout and backing
// scale. Wait for both, but don't starve an atypical display indefinitely.
function awaitingViewport(now) {
    const v = window.muciExpectedViewport;
    if (!v || !window.muciDesktop) {
        waitingFor = null;
        return false;
    }
    const match = Math.abs(devicePixelRatio-v.dpr) < .001 &&
        Math.abs(innerWidth-v.width) <= .5 && Math.abs(innerHeight-v.height) <= .5;
    // Another screen may replace a pending one before WebKit has laid it
    // out. Repeated notices about the same target must not reset the deadline.
    if (!waitingFor || waitingFor.width !== v.width ||
        waitingFor.height !== v.height || waitingFor.dpr !== v.dpr) {
        waitingFor = {width:v.width,height:v.height,dpr:v.dpr};
        viewportStart = now;
    }
    if (!match && now-viewportStart < 350) return true;
    window.muciExpectedViewport = null;
    waitingFor = null;
    return false;
}
function wakeFrame() {
    lastInput = performance.now();
    if (nap != null) {
        clearTimeout(nap);
        nap = null;
        if (cat && !sceneSuspended) nextFrame(last ?? lastInput,false);
    }
}
// On the Mac overlay a nap would delay both the next display request
// and its recovery deadline. Keep a single request pending, even during
// sleep. The pose still advances by elapsed time, never by frame count.
function renderNext(now,state,recovered) {
    if (window.muciPlay?.schedule?.(now,state)) return;
    if (window.muciBodyActive && document.hidden===false && !readingText) {
        // At high rates only the panel clock advances the controller. If
        // its next callback is missing, the ordinary RAF path takes over.
        recoveryTimer=setTimeout(()=>{
            recoveryTimer=null;
            window.muciBodyRelease();
            if (!cat || sceneSuspended || document.hidden) return;
            tick(performance.now(),true);
        },Math.max(21,now+3*1000/window.muciBodyHz-performance.now()));
        return;
    }
    if (window.desktopMotion) return nextFrame(now,recovered);
    // The Windows overlay may need a fresh cursor sample even when a
    // high-rate display is faster than the fallback Win32 timer.
    if (window.muciDesktop) window.catDisplay?.pollCursor?.();
    const still = now-lastInput;
    const wait = window.catDisplay ? window.catDisplay.idleDelay(state,still) :
        still > 1000 && state === 'sleep' ? 50 :
        still > 400 && ['idle','sit','loading','lieDown'].includes(state) ? 25 : 0;
    if (wait && window.muciDesktop && !yarn && !window.muciMeasuring &&
        now >= (recoverUntil || 0) && typeof setTimeout === 'function') {
        nap = setTimeout(() => {
            nap = null;
            if (cat && !sceneSuspended) nextFrame(performance.now(),false);
        },wait);
    } else nextFrame(now,recovered);
}

// Before and after sleep, the body is still animated by WebKit.
// Keep the deadline through the last sitting pose and the entire wake,
// even when the pointer has stopped. Sleeping marks run independently.
function restTransition(state) {
    return !!window.muciNativeSleep &&
        (state === 'sit' || state === 'lieDown' || state === 'wake');
}

// A gait or roll can continue beyond the last pointer event. Keep
// both the native and WebKit checks active until the visible motion ends.
function needsFastFrame(now, state) {
    return now < recoverUntil || state === 'walk' || state === 'run' ||
        state === 'roll' || state === 'spinFall' ||
        restTransition(state);
}

// A trackpad swipe can interrupt WebKit before macOS announces a Space
// change. Arm a deadline for each visible Mac desktop frame, even when the
// pointer is still. Normally RAF cancels it before it fires. Only the first
// callback may draw, and a hidden or stopped pet has no fallback work.
function nextFrame(now, recovered) {
    if (!recoverUntil || document.hidden !== false) {
        frame = requestAnimationFrame(tick);
        return;
    }
    // The last native pose and the first live pose use different
    // surfaces. On a fast Mac, cover the handoff for a few ticks only.
    const tail = now < nativeTailUntil || (window.muciDisplayHz >= 90 && spinClock &&
        window.desktopSpin?.active() && spinClock.live >= CatClips.clips.spinFall.duration-.05);
    const budget = tail ? 8 : restTransition(cat.state) && window.muciDisplayHz >= 90
        ? 17 : needsFastFrame(now,cat.state) ? 21 : 32;
    frame = requestAnimationFrame(t => {
        clearTimeout(recoveryTimer);
        recoveryTimer = null;
        // A late display callback can land just after a recovery draw.
        if (recovered && t-now < 6) nextFrame(now,true);
        else tick(t);
    });
    armFrameDeadline(Math.max(6,now + budget - performance.now()));
}
function armFrameDeadline(delay) {
    recoveryTimer = setTimeout(() => {
        recoveryTimer = null;
        if (document.hidden || !cat) return;
        cancelAnimationFrame(frame);
        tick(performance.now(),true);
    },delay);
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
function syncPointerBounds() { syncViewport(); }
window.addEventListener?.('resize',syncPointerBounds);

// The live action clock belongs to the desktop controller, independently
// of whether the Mac can pre-render poses. WebView2, temporary occlusion,
// settings changes and an unavailable preview must follow the same sound.
let spinClock, nativeTailUntil = -Infinity;
function spinAge(elapsed,entry) {
    return elapsed + entry*Math.max(0,1-elapsed/.15);
}
function spinStep(now) {
    const elapsed = (performance.now()-spinClock.start)/1000;
    // The triggering update already consumed one step. Ease that step out
    // during the wind-up and meet the sound clock before the turn at 180 ms.
    const target = spinAge(elapsed,spinClock.entry);
    const limit = CatClips.clips.spinFall.duration + 1/60;
    const gap = Math.max(.001, Math.min(target,limit)-spinClock.live);
    spinClock.live += gap;
    // The supplied controller clamps each update to 50 ms. Catch up only
    // the current clip, never re-run input or draw missed frames in a burst.
    const steps = gap > .03 ? Math.ceil(gap*60) : 1;
    const dt = gap/steps;
    let pose;
    for (let i=steps-1; i>=0; i--) {
        pose = stepCat(dt, now-i*dt*1000);
        if (pose.state !== 'spinFall') break;
    }
    return {pose,dt};
}
function stepCat(dt,now) {
    const before = cat.state;
    const p = cat.update(dt,now);
    // The state callback has just started the sound. The controller
    // already advanced by dt, even on a late first display callback.
    if (p.state !== 'spinFall') {
        if (spinClock && window.desktopSpin?.active() && window.muciDisplayHz>=90) {
            nativeTailUntil = performance.now()+25;
        }
        spinClock = null;
    } else if (before !== p.state && window.muciDesktop) {
        spinClock = {start:performance.now(),entry:dt,live:dt};
        window.desktopSpin?.begin(spinClock.start,p,dt);
    }
    return p;
}
// Text avoidance is independent of suspension. Keep tracking the pointer
// under the fade so leaving a text region never restarts the controller.
let readingText = false, hiddenSince, catchingUp = false;
window.muciText = value => {
    if (readingText === !!value) return;
    readingText = !!value;
    if (readingText) clearSleepMarks();
    const now = performance.now();
    if (readingText) {
        pendingGrip = false;
        hiddenSince = now;
        sound.reset();
        window.desktopSpin?.stop();
        window.muciHideMark?.();
    } else {
        catchingUp = now-hiddenSince >= 120;
        hiddenSince = undefined;
    }
    canvas.style.transition = 'opacity 120ms linear';
    canvas.style.opacity = readingText ? '0' : '1';
    wakeFrame();
};
function tick(now,recovered = false) {
    if (sceneSuspended || !cat) return;
    if (innerWidth <= 0 || innerHeight <= 0 || awaitingViewport(now) || !syncViewport()) {
        // Resizing can suppress the very callback needed to finish the
        // layout. A visible desktop keeps the same bounded retry here.
        if (cat) nextFrame(now,recovered);
        return;
    }
    // A WebView can move between displays without reloading the page.
    const bitmapRatio = devicePixelRatio;
    if (ratio !== bitmapRatio) {
        ratio = bitmapRatio;
        sizeBallCanvas();
        canvasCorrection = undefined;
    }
    if (pendingGrip && cat.state !== 'spinFall') tryGrip();
    if (!started) started = now;
    if (now > started + 500) {
        frameCount++;
        worst = Math.max(worst,now-last);
        if (now > started+3500) {
            muciPostStatus("fps "+(1000*frameCount/(now-started-500)).toFixed(1)+" worstMs "+worst.toFixed(1));
            started = frameCount = worst = 0;
        }
    }
    if (catchingUp && !held && !yarn && cat.state !== 'spinFall') {
        try {
            // Bound recovery and suppress synthetic footfalls. No future
            // input timestamps, even if the pointer crossed a large display.
            for (let i=0; i<80 && cat.update(.05,now).away>8; i++) {}
        } finally { catchingUp = false; }
    } else catchingUp = false;
    // Match the supplied overlay's first visible pose and animation clock.
    let p;
    if (last === null) {
        const first = stepCat(.05,now);
        if (first.state==='spinFall' && spinClock) p=first;
        last = 0;
    }
    const elapsed = Math.max(.001, (now-last)/1000);
    let dt = Math.min(.1,elapsed);
    last = now;
    if (scaleNow !== scaleGoal) {
        scaleNow = Math.abs(scaleGoal-scaleNow) > .002
            ? scaleNow + (scaleGoal-scaleNow)*(1-Math.exp(-dt/.07)) : scaleGoal;
        cat.setScale(scaleNow);
    }
    // Sit ignores up to 3.5 pt. Sleeping uses 2 pt. A residual distance
    // from the last drag is not new motion when the threshold changes.
    const tune=CatController.TUNE, wake=tune.wakePx;
    if (!freshMotion && (cat.state==='lieDown' || cat.state==='sleep')) tune.wakePx=Math.max(wake,3.5);
    freshMotion=false;
    try {
        if (p) dt=.05;
        else if (cat.state === 'spinFall' && spinClock) {
            ({pose:p,dt} = spinStep(now));
        } else if (dt > .05) {
            dt /= 2;
            const first = stepCat(dt,now);
            if (first.state==='spinFall' && spinClock) p=first;
        }
        if (!p) p = stepCat(dt,now);
    }
    finally { tune.wakePx=wake; }
    sound.frame(readingText ? '' : p.state);
    // The fade is complete. Keep the simulation and watchdog heartbeat
    // running, but skip rasterization and native placement until visible.
    if (readingText && now-hiddenSince >= 120 && !held && !yarn && !window.muciPinned?.()) {
        renderNext(now,p.state,recovered);
        return;
    }
    paintCat(p);
    drawYarn(p,dt,now);
    if (!readingText) window.muciMark?.(now,p,ratio,scaleGoal);
    window.desktopMotion?.(p,now);
    if (!reported) {
        reported = true;
        muciPostStatus('drawn');
    }
    renderNext(now,p.state,recovered);
}
let sleepAnchor;
function clearSleepMarks() {
    if (sleepAnchor) muciPostStatus('sleep off');
    sleepAnchor = null;
}
// As a paw swings past the pointer, the rig can step backwards even on
// a straight stroke. Let it turn in place until the unmodified pose catches
// up. Shift only the final projection, never the input, gait or grip.
const turnContinuityMs = 80;
const turnReleaseStepMs = 48;
let pivot;
function alignTurn(p) {
    // The busy indicator replaces the public gait label even when the
    // feet are walking. Retain the same turn anchor across that change.
    const walking = p.state === 'walk' || p.state === 'run' || p.state === 'loading';
    if (!window.muciCloseFollow || held || p.grip?.g>0 ||
        (!walking && p.state !== 'idle' && p.state !== 'sit')) {
        pivot = null;
        return;
    }
    const old = pivot;
    const {x,y} = p.hotspot;
    pivot = {x,y,t:last,scale:p.scale,cx:p.x,cy:p.y};
    // Keep a resting position for the first step. A late paint need not
    // mean that input stopped. Only a long suspension breaks the stroke.
    if (!old || old.scale!==p.scale || last-old.t>250 || p.state==='sit') return;
    const dx=x-old.x, dy=y-old.y;
    const stroke = dx || dy ? {dx,dy,time:last} : old.stroke;
    if (!stroke) return;
    const length=Math.hypot(stroke.dx,stroke.dy);
    const ux=stroke.dx/length, uy=stroke.dy/length;
    const retreat=(old.cx-p.x)*ux+(old.cy-p.y)*uy;
    // A new point, including a real reversal, always sets the direction.
    // Once input goes quiet, ease the *projected position*. Easing just
    // the previous correction adds the rig's own backwards motion to
    // the release and can undo most of a turn in a single late frame.
    // While the paws are still walking the body can cross the hotspot
    // even if WebView2 delivers no new point between two paints. Wait
    // for the gait to settle, allowing at most one extra input window.
    // A real stop must settle even if the controller keeps stepping.
    const hold=walking ? 2*turnContinuityMs : turnContinuityMs;
    const quietMs=last-Math.max(old.t,stroke.time+hold);
    // During a turn the head and tail can swing back even when the
    // root holds still. After the real cursor crosses the body, let
    // the turn use part of that *observed* lead. Never predict future
    // points, move ahead of the cursor or accelerate a normal stride.
    const lead=(x-old.cx)*ux+(y-old.cy)*uy;
    const advance=walking && (dx || dy) && retreat>0
        ? .5*Math.min(length,Math.max(0,lead)) : 0;
    let offset=Math.min(48*p.scale,Math.max(0,retreat+advance));
    if (quietMs>0) {
        const dt=Math.min(quietMs,turnReleaseStepMs);
        // Bound the release to 100 rig units/s, even after a late frame.
        offset-=Math.min(offset*(1-Math.exp(-dt/turnReleaseStepMs)),p.scale*dt/10);
        if (offset*ratio<.5) return;
    }
    pivot.stroke=stroke;
    const ax=ux*offset, ay=uy*offset;
    pivot.cx+=ax; pivot.cy+=ay;
    // Keep the native bitmap on its device pixel grid, including at 125%.
    p.x+=Math.round(ax*ratio)/ratio;
    p.y+=Math.round(ay*ratio)/ratio;
}
function paintCat(p) {
    const ox=p.x-p.hotspot.x, oy=p.y-p.hotspot.y;
    const back = Math.min(.4,12*p.scale/(Math.hypot(ox,oy)||1))*(1-(p.grip?.g||0));
    p.x += ox*back; p.y += oy*back;
    if (window.muciDesktop) alignTurn(p);
    window.muciPlay?.align?.(p);
    // Project to whole device pixels using the DMG overlay camera.
    const k=Math.max(p.scale,scaleGoal)*ratio;
    const width=Math.ceil(250*k), height=Math.ceil(235*k);
    if(!canvasCorrection || canvas.width!==width || canvas.height!==height) {
        canvasCorrection = layoutBitmap(canvas,width,height);
        canvasX = canvasY = undefined;
    }
    const x=Math.round(p.x*ratio-125*k)/ratio, y=Math.round(p.y*ratio-175*k)/ratio;
    p.originX=x; p.originY=y;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    if (!window.desktopMotion && (canvasX!==x || canvasY!==y)) {
        canvas.style.transform = 'translate3d('+x+'px,'+y+'px,0)' + canvasCorrection;
        canvasX=x; canvasY=y;
    }
    ctx.clearRect(0,0,width/ratio,height/ratio);
    ctx.save();
    // Keep projection local to the small canvas like the reference overlay.
    // This avoids loss of precision when translating large desktop coordinates.
    const f = p.pose.fx;
    const native = window.muciNativeSleep && window.desktopMotion && !readingText &&
        !yarn && !held && (p.state === 'sleep' || p.state === 'lieDown') && f?.zzz > .01;
    // The live pose is shared by the sound controller and preview. Only
    // omit the three marks from this draw, never edit the source pose.
    const playingSleep = window.muciPlay?.usesSleepLayer?.(p);
    const pose = (native || playingSleep) ? {...p.pose,fx:{...f,zzz:0}} : p.pose;
    const surface = window.muciPlay?.drawingContext?.(ctx,p.scale) || ctx;
    // The Mac studio has its own native edge resolve. The desktop and
    // WebView2 studio resolve directly on their transparent canvases.
    const view={x:p.x-x,y:p.y-y,scale:p.scale,view:[-x,-y,innerWidth-x,innerHeight-y]};
    const cover = !window.localSpriteOutput && (window.muciDesktop || window.muciPlay) && window.muciDrawCoverage;
    const sk = cover ? cover(surface,pose,view,ratio) : CatRig.draw(surface,pose,view);
    ctx.restore();
    window.muciPlay?.paintJoints?.(ctx,p,sk);
    if (!(native || playingSleep) || !sk?.head) return clearSleepMarks();
    const head = CatRig.project(sk.head);
    const a = p.x + head.x*p.scale, b = p.y + head.y*p.scale;
    const now = performance.now(), period = CatClips.clips.sleep.duration;
    if (playingSleep || !sleepAnchor || Math.hypot(a-sleepAnchor.a,b-sleepAnchor.b)>.1 ||
        sleepAnchor.alpha!==f.zzz || sleepAnchor.scale!==p.scale ||
        now-sleepAnchor.t>200) {
        // The last 8% of lieDown already shows the marks. Invert its
        // smoothstep fade so the same native cycle reaches phase zero
        // at sleep entry, even if the first visible frame arrives late.
        let phase = ((f.phase%1)+1)%1;
        const fade = p.state === 'lieDown' ? .08*CatClips.clips.lieDown.duration : 0;
        if (fade) {
            const remaining = .5 + Math.sin(Math.asin(1-2*Math.min(1,f.zzz))/3);
            phase = 1 - remaining*fade/period;
        }
        if (playingSleep) {
            // Carry the head anchor and exact fade on the same frame as
            // the body. The stage compositor only runs the rise animation.
            p.nap=[a,b,p.scale,phase,period,f.zzz,0];
            return;
        }
        muciPostStatus(['sleep',a,b,p.scale,phase,period,f.zzz,fade].join(' '));
        sleepAnchor = {a,b,t:now,alpha:f.zzz,scale:p.scale};
    }
}
window.muciBusy = value => {
    busy = !!value;
    cat?.setLoading(busy);
    wakeFrame();
};
// CatController emits its meow event synchronously. Preserve the mouth animation
// on a silent system event, without scheduling a soft voice or its cooldown.
let visualOnly=false, automaticCall=false, pendingGrip=false;
function tryGrip() {
    // Hosts report the hold threshold once. During spinFall the controller
    // refuses grabs. Retry only while the same ordinary press is still active.
    pendingGrip = !held && window.muciAction?.('drag') !== false && !cat.grab({height:2,dy:0});
}
window.muciMeow = (level, manual=false) => {
    if (readingText) {
        // A hidden pet cannot animate a manual preview. Use the same
        // mixer, mute and gain as the visible path, without waking it.
        if (manual && level !== -1) sound.meow(level,false);
        return;
    }
    if (!manual && window.muciAction?.('meow') === false) return;
    wakeFrame();
    if (level !== -1) {
        automaticCall = !manual;
        try { cat?.meow(level); } finally { automaticCall = false; }
        return;
    }
    sound.silenceVoice();
    visualOnly=true;
    try { cat?.meow(0); } finally { visualOnly=false; }
};
function applyImmediateScale(scale) {
    if (held && yarn && scaleNow !== scale && innerWidth > 0 && innerHeight > 0) {
        yarn.bounds(0,innerWidth,0,innerHeight,scale,false);
        // The body grip stores its vertical offset in CSS pixels. A tail
        // grip is independent of radius and requires no retargeting.
        if (!tailHeld) grabbed = cat.grab({height:yarn.b.r*1.45/scale,dy:yarn.b.r*cos});
    }
    cat.setScale(scaleNow=scale);
}
function input(x,y,coat,scale,action,dx,dy,ageMs=0) {
    const now = performance.now();
    wakeFrame();
    CatRig.coat = coat;
    if (!cat && CatClips.animal===CatRig.animal) window.resumeSpin?.(scale);
    if (cat && CatClips.animal!==CatRig.animal) stopCat(true);
    CatClips.animal=CatRig.animal;
    if (!cat) {
        reported = false;
        cat = (window.desktopSpin?.create || CatController.create)({x,y,scale});
        scaleNow = scale;
        if (busy) cat.setLoading(true);
        recoverUntil = window.desktopMotion && !window.chrome?.webview ? now+500 : 0;
        const expected = window.muciDesktop && window.muciExpectedViewport;
        viewportWidth = expected?.width || innerWidth;
        viewportHeight = expected?.height || innerHeight;
        if (viewportWidth>0 && viewportHeight>0) cat.setBounds(viewportWidth,viewportHeight);
        cat.on('hit',h=>!readingText && !catchingUp && sound.paw(h.side));
        cat.on('state',s=>!readingText && !catchingUp && sound.change(s.state,s.prev));
        cat.on('meow',m=>{if (!visualOnly && !readingText && !catchingUp) sound.meow(m.loud,automaticCall);});
        frameCount = started = worst = 0;
        last = null;
        // The first frame after showing/reattaching the panel is just as
        // vulnerable to a missed vsync as a frame in the middle of motion.
        if (!sceneSuspended) nextFrame(now,false);
    }
    const moved = !lastMove || x!==lastMove.x || y!==lastMove.y;
    if (!sceneSuspended && recoverUntil && (moved || action)) {
        // Tighten the deadline after input. Also cover the first frame
        // after a hidden view becomes active again.
        const wasIdle = now >= recoverUntil;
        recoverUntil = Math.max(recoverUntil,now+200);
        if (last !== null && (wasIdle || recoveryTimer === null) && document.hidden === false) {
            // Do not throw away the already queued display callback on
            // first motion. Only advance its backup, relative to the last
            // pose. Later pointer packets cannot postpone the same frame.
            if (recoveryTimer !== null && window.muciNativeSleep &&
                (cat.state === 'sleep' || restTransition(cat.state))) {
                clearTimeout(recoveryTimer);
                armFrameDeadline(Math.max(1,last + (window.muciDisplayHz >= 90 ? 9 : 17) - now));
            } else {
                if (recoveryTimer !== null) clearTimeout(recoveryTimer);
                cancelAnimationFrame(frame);
                nextFrame(last,false);
            }
        }
    }
    if (moved && !window.muciExpectedViewport) syncViewport(false);
    scaleGoal = scale;
    if (!window.muciDesktop || ratio !== devicePixelRatio || yarn || held || action==='drag' || action==='dragTail') {
        applyImmediateScale(scale);
    }
    if (moved) {
        freshMotion=true;
        // Batched macOS drags carry the original sampling age. Only
        // pointer history uses it. Animation, audio and capture deadlines
        // always use the current monotonic clock.
        const sampleTime=window.muciNativeMotion && !action && ageMs>0 ?
            Math.max(0,now-ageMs) : now;
        cat.pointerMove(x,y,sampleTime);
        lastMove = {x,y};
    }
    if (readingText && !['drop','release','cancel'].includes(action)) return;
    if (action==='hold') { tryGrip(); return; }
    if (action==='release' || action==='cancel' || action==='left' ||
        action==='drag' || action==='dragTail') pendingGrip = false;
    if (action==='release') { cat.drop(); return; }
    if (action==='tap') { window.tapBall?.(); return; }
    if (action==='cancel') {
        if (held && yarn) releaseYarn(now,true);
        else cat.drop();
        return;
    }
    if (action==='drag' || action==='dragTail') {
        if (!held) beginYarn(x,y,scale,action==='dragTail');
        return;
    }
    if (action==='drop') { if (held) releaseYarn(now); return; }
    if (action==='scroll') {
        if (window.muciAction?.('scroll') !== false) cat.scroll(dx,dy,now);
    } else if (action) {
        window.muciPressed?.(now);
        if (window.muciAction?.('click') !== false) cat.press(action,x,y,now);
    }
}
function stopCat(keepBusy=false) {
    pivot=null;
    clearSleepMarks();
    nativeTailUntil = -Infinity;
    spinClock = null;
    window.desktopSpin?.stop();
    if (recoveryTimer !== null) clearTimeout(recoveryTimer);
    recoveryTimer = null;
    sound.reset();
    window.muciHideMark?.();
    if (nap != null) clearTimeout(nap);
    nap = null;
    if (!keepBusy) {
        if (readingText) {
            readingText = false;
            canvas.style.transition = '';
            canvas.style.opacity = '1';
        }
        hiddenSince = undefined;
        catchingUp = false;
        busy = false;
        waitingFor = null;
        window.muciExpectedViewport = null;
    }
    pendingGrip = false;
    cancelAnimationFrame(frame);
    held = tailHeld = false;
    yarn = cat = lastMove = null;
    ballCanvas.hidden = true;
    ctx.clearRect(0,0,canvas.width,canvas.height);
}
window.onerror = message => muciPostStatus('error:' + message);
muciPostStatus('ready');

// Separate layer lets the released ball travel independently of the cat.
const ballCanvas = canvas.cloneNode();
// The toy and its thread always pass behind the pet, even during a bounce.
// Keep both surfaces attached so dragging never loses pointer capture.
ballCanvas.style.zIndex = '0';
canvas.style.zIndex = '1';
document.body.append(ballCanvas);
const brush = ballCanvas.getContext('2d',{willReadFrequently:!!(window.localSpriteOutput || window.muciNativeMotion)});
function sizeBallCanvas() {
    toyFrame=null;
    const pixels = Math.round(300*ratio);
    ballCorrection = layoutBitmap(ballCanvas,pixels,pixels);
    brush.setTransform(ratio,0,0,ratio,0,0);
}
sizeBallCanvas();
const sin = Math.sin(CatRig.ELEVATION), cos = Math.cos(CatRig.ELEVATION);
let yarn, held = false, tailHeld = false, released, gripTime, grabbed;
function beginYarn(x,y,scale,tail) {
    // Keep the actual toy and its cord when grabbed. An explicit temporary
    // drag still works for callers that have no pinned toy.
    if (!yarn) {
        yarn = createYarn();
        yarn.bounds(0,innerWidth,0,innerHeight,scale,true);
        const b = yarn.b;
        b.x = x;
        b.z = (y+b.r*cos)/sin;
        for (const [i,t] of b.tail.entries()) {
            t.x = x+i*b.r*.2;
            t.z = b.z+Math.sin(i*.62)*b.r*.42;
        }
    }
    const b=yarn.b;
    b.vx=b.vz=b.vy=b.y=0;
    held = true;
    tailHeld = tail;
    gripTime = 0;
    grabbed = cat.grab(tail ? {height:2,dy:0} : {height:b.r*1.45/scale,dy:b.r*cos});
}
const temporaryYarnMS = 900;
function expireYarn(now) {
    if (held || !yarn || !(now - released >= temporaryYarnMS)) return false;
    ballCanvas.hidden = true;
    yarn = null;
    return true;
}
function releaseYarn(now,cancel=false) {
    cat.drop();
    held = tailHeld = false;
    released = now;
    window.muciYarnReleased?.(now);
    const b = yarn.b;
    const speed = Math.hypot(b.vx,b.vz);
    if (cancel || speed < 60) { b.vx = b.vz = 0; return; }
    const factor = Math.min(1,1100/speed);
    b.vx *= factor;
    b.vz *= factor;
}
// Pull from the free end. Only a taut cord moves the ball. Solve the same
// segment lengths backwards after the regular forward physics step.
function pullCord(b,point,dt) {
    const dx=point.x-b.x, dz=point.y/sin-b.z, length=Math.hypot(dx,dz);
    const slack=b.r*(.55+.24*(b.tail.length-1));
    const fraction=Math.max(0,1-slack/(length||1));
    yarn.carry(b.x+dx*fraction,b.z+dz*fraction,dt);
    yarn.step(dt,true);
    let end=b.tail[b.tail.length-1];
    end.x=point.x; end.z=point.y/sin;
    for(let i=b.tail.length-2;i>=0;--i) {
        const t=b.tail[i],u=t.x-end.x,v=t.z-end.z;
        const k=Math.min(1,b.r*.24/(Math.hypot(u,v)||1));
        t.x=end.x+u*k; t.z=end.z+v*k;
        end=t;
    }
}
function drawYarn(p,dt,now) {
    if (!yarn) return;
    const b = yarn.b;
    if (held && tailHeld) {
        if (!grabbed) grabbed = cat.grab({height:2,dy:0});
        pullCord(b,p.hotspot,dt);
    } else if (held) {
        if (!grabbed) grabbed = cat.grab({height:b.r*1.45/p.scale,dy:b.r*cos});
        gripTime += dt;
        const g = p.grip?.g || 0, angle = p.pose.root.yaw;
        const x = p.hotspot.x, y = p.hotspot.y+b.r*cos;
        const tx = x+g*((p.grip?.x || 0)+Math.sin(angle)*b.r*.85-x);
        const ty = y+g*((p.grip?.y || 0)+Math.cos(angle)*b.r*.85*sin-y);
        const blend = Math.max(1-Math.exp(-dt/.035),Math.min(1,gripTime/.3));
        yarn.carry(b.x+(tx-b.x)*blend,b.z+(ty/sin-b.z)*blend,dt);
    } else if (expireYarn(now)) return;
    if (!held || !tailHeld) yarn.step(dt,held);
    // Round the final layer origin. 150 CSS px is half a pixel off at 125%.
    const x = Math.round(b.x*ratio-ballCanvas.width/2)/ratio;
    const y = Math.round(b.z*sin*ratio-ballCanvas.height/2)/ratio;
    ballCanvas.hidden = false;
    ballCanvas.style.opacity = held ? 1 : Math.min(1,(temporaryYarnMS-now+released)/500);
    ballX=x; ballY=y;
    if (!window.desktopMotion) ballCanvas.style.transform = 'translate3d('+x+'px,'+y+'px,0)' + ballCorrection;
    if (window.localSpriteOutput && window.muciPlay && reuseStudioToy(b,x,y)) return;
    brush.clearRect(0,0,ballCanvas.width/ratio,ballCanvas.height/ratio);
    brush.save();
    brush.translate(-x,-y);
    yarn.draw(brush);
    brush.restore();
}
