// Menu actions absent in upstream (pin a ball, show crosshairs, play local audio).
// The animation loop, pointer handling, drag/drop and ball rendering are desktop.js.
(() => {
    'use strict';
    window.muciDesktop = true;
    const report = text => muciPostStatus(text);
    const upstreamDraw = drawYarn;
    let pinned = false, marker = false, lastBox;
    let savedToy, toyScale, toyWidth, toyHeight;
    // Retire an unpinned ball even if a Space change delays the next
    // animation frame. Never let an old timer remove a newer drop.
    let retirement = null;
    function cancelRetirement() {
        if (retirement) clearTimeout(retirement.timer);
        retirement = null;
    }
    window.muciYarnReleased = time => {
        cancelRetirement();
        if (pinned || !yarn || typeof setTimeout !== 'function') return;
        const job = retirement = {ball:yarn};
        function finish() {
            if (retirement !== job) return;
            if (!pinned && !held && yarn === job.ball && released === time) {
                const now = performance.now();
                if (!expireYarn(now)) {
                    job.timer = setTimeout(finish, Math.max(1, Math.ceil(time + temporaryYarnMS - now)));
                    return;
                }
            }
            retirement = null;
        }
        job.timer = setTimeout(finish, temporaryYarnMS);
    };
    // Keep Cat near the center of its transparent surface. AppKit moves
    // the surface to the intended coordinates independently of WebKit's
    // paint commits. Clamp the shift to keep the whole yarn canvas in view.
    let previous, reduced = false;
    function surfaceOffset(center, side, ball, span) {
        const d = Math.round((center-side/2)*ratio)/ratio;
        if (!yarn || ballCanvas.hidden) return d;
        // Keep any already clipped edge at the edge of the viewport.
        return Math.max(Math.min(0,ball+span-side), Math.min(Math.max(0,ball),d));
    }
    // The main controller stays on the sound clock. A second controller
    // with no listeners only computes future poses of the fixed spin clip.
    // Its pointer, position and input never reach the live cat.
    let spin = null;
    function canPlay() {
        return !reduced && !marker && !held && !pinned && !yarn && scaleNow === scaleGoal &&
            document.hidden === false && !!canvas.toDataURL;
    }
    function stopSpin() {
        if (spin) report('spin off');
        spin = null;
    }
    function anchorSpin(now) {
        // Elapsed clip time is monotonic. Supply a short-lived wall stamp
        // only to account for a queued WebKit-to-AppKit start message.
        spin.last = now;
        report(['spin begin',(now-spin.start)/1000,Date.now(),spin.hz || 60].join(' '));
    }
    function beginSpin(start) {
        stopSpin();
        if (!canPlay()) return;
        const preview = CatController.create({heading:cat._.yaw, scale:window.muciScale || 0.64});
        preview.trigger('spinFall');
        // Fix the cadence for the whole clip. Keep large Retina bitmaps
        // at 60 Hz to bound encoding and IPC work on the live render loop.
        const peak = window.muciDisplayHz;
        const hz = Number.isInteger(peak) && peak >= 90 && peak <= 120 &&
            canvas.width * canvas.height <= 160000 ? peak : 60;
        spin = {start,preview,hz,step:0,buffer:canvas.cloneNode(false),controller:cat};
        anchorSpin(performance.now());
    }
    function sendPose(image, seconds, p) {
        let url;
        try { url = image.toDataURL(); } catch { return false; }
        if (!url.startsWith('data:image/png;base64,')) return false;
        report(['spin',seconds,p.originX,p.originY,ratio,url.slice(url.indexOf(',')+1)].join(' '));
        return true;
    }
    function sampleSpin(p) {
        if (p.state !== 'spinFall') return stopSpin();
        // A Space transition can hide WebKit without hiding the panel.
        // Let the compositor finish its queued poses without doing any
        // new export work while hidden. Explicit stops still tear it down.
        if (document.hidden) return;
        if (!canPlay()) return stopSpin();
        // Rejoining after visibility/settings changes must not restart a
        // clip or its sound. Use current frames for the rest of this spin.
        const now = performance.now();
        if (!spin || spin.controller !== cat) {
            stopSpin();
            spin = {start:spinClock?.start ?? now,controller:cat};
            anchorSpin(now);
        }
        // A long suspension can exceed the native watchdog. Re-arm the
        // same timeline so the rest of the clip does not lose playback.
        const resume = now-spin.last >= 250;
        if (resume) anchorSpin(now);
        spin.last = now;
        const elapsed = (now-spin.start)/1000;
        const length = CatClips.clips.spinFall.duration;
        if (!spin.preview || elapsed < 0.2 || elapsed >= length) {
            if (!sendPose(canvas,elapsed,p)) stopSpin();
            return;
        }
        // The first 200 ms include the incoming gait and inertia. By
        // then the spin is deterministic. Sample the same clip times
        // at the target cadence without adding presentation delay.
        const hz = spin.hz;
        const limit = Math.min(length-0.001, elapsed+Math.min(0.18,(elapsed-0.2)*0.75));
        const buffer = spin.buffer;
        if (buffer.width !== canvas.width) buffer.width = canvas.width;
        if (buffer.height !== canvas.height) buffer.height = canvas.height;
        // Every predicted pose is read back for native playback. Hint
        // CPU residency only for this detached export surface, leaving
        // the visible desktop canvas on its normal rendering path.
        const g = buffer.getContext('2d',{willReadFrequently:true});
        if (!g) return stopSpin();
        let sent = 0;
        if (resume) {
            if (!sendPose(canvas,elapsed,p)) return stopSpin();
            sent++;
        }
        // WebKit can still deliver 60 callbacks/s on a 120 Hz screen.
        // Allow two normal poses plus bounded refill work per callback.
        const budget = hz > 60 ? 4 : 3;
        while ((spin.step+1)/hz <= limit && sent < budget) {
            const time = ++spin.step/hz;
            const next = spin.preview.update(1/hz,time*1000);
            // Advance pose math past stale work without encoding missed frames.
            if (time < Math.max(0.2,elapsed-1/hz) || (resume && time<=elapsed)) continue;
            if (next.state !== 'spinFall') return stopSpin();
            g.setTransform(ratio,0,0,ratio,0,0);
            g.clearRect(0,0,buffer.width/ratio,buffer.height/ratio);
            g.save();
            // Only the pose comes from the preview. Use the live camera.
            CatRig.draw(g,next.pose,{x:p.x-p.originX,y:p.y-p.originY,scale:p.scale,
                view:[-p.originX,-p.originY,viewportWidth-p.originX,viewportHeight-p.originY]});
            g.restore();
            if (!sendPose(buffer,time,p)) return stopSpin();
            sent++;
        }
        if (!sent) report(['spin origin',p.originX,p.originY].join(' '));
    }
    if (window.muciNativeMotion && !window.chrome?.webview) {
        window.desktopSpin = {active:() => spin !== null, begin:beginSpin, stop:stopSpin};
        window.desktopMotion = moveSurface;
    }
    function moveSurface(p,t) {
        sampleSpin(p);
        const x = surfaceOffset(p.x,innerWidth,ballX,ballCanvas.width/ratio);
        const y = surfaceOffset(p.y,innerHeight,ballY,ballCanvas.height/ratio);
        const place = (node,a,b,correction) => {
            node.style.transform = 'translate3d('+(a-x)+'px,'+(b-y)+'px,0)'+correction;
        };
        place(canvas,p.originX,p.originY,canvasCorrection);
        if (yarn && !ballCanvas.hidden) place(ballCanvas,ballX,ballY,ballCorrection);

        const moving = !reduced && !marker && !held && !pinned && !yarn &&
            (p.state === 'walk' || p.state === 'run');
        const lastPose = previous;
        if (lastPose && lastPose.x===x && lastPose.y===y && !lastPose.moving && !moving) return;
        previous = {x,y,t,scale:p.scale,moving};
        const smooth = moving && lastPose?.moving && lastPose.scale === p.scale;
        let vx = 0, vy = 0;
        if (smooth) {
            const dx = x-lastPose.x, dy = y-lastPose.y, ms = t-lastPose.t;
            const length = Math.hypot(dx,dy);
            // Continue a short distance only while approaching the target.
            // Limit it by paw distance too, so stopping cannot cause recoil.
            if (ms>=5 && ms<=60 && length>0 && (lastPose.dx===undefined ||
                dx*lastPose.dx+dy*lastPose.dy>0)) {
                const remaining = ((p.hotspot.x-p.x)*dx+(p.hotspot.y-p.y)*dy)/length;
                const k = Math.max(0,Math.min(72*length/ms,remaining,p.away,20))/length;
                vx = dx*k;
                vy = dy*k;
            }
            previous.dx = dx;
            previous.dy = dy;
        }
        report(['motion',x,y,vx,vy,smooth ? 1 : 0].join(' '));
    }
    // A window closing can briefly activate an excluded application.
    // Stop input, sound and drawing immediately. Keep just the stationary
    // controller for a short return to the same display, never its bitmap.
    let parked = null;
    function forgetSpin() {
        if (parked) clearTimeout(parked.timeout);
        parked = null;
    }
    if (window.desktopMotion) window.resumeSpin = (scale) => {
        const saved = parked;
        forgetSpin();
        if (!saved || saved.until < performance.now() || saved.scale !== scale ||
            saved.width !== innerWidth || saved.height !== innerHeight) return;
        cat = saved.controller;
        last = performance.now();
        recoverUntil = last+200;
        nextFrame(last,false);
    };
    window.desktopOptions = options => {
        forgetSpin();
        stopSpin();
        previous = null;
        wakeFrame();
        muciSettings(options);
        marker = options.debug;
        reduced = options.reduced;
    };
    window.muciStop = (transient = false) => {
        cancelRetirement();
        forgetSpin();
        if (transient && cat?.state === 'spinFall' && !pinned && !held && !yarn && !reduced) {
            parked = {controller:cat, scale:window.muciScale, width:innerWidth, height:innerHeight,
                      until:performance.now()+100, timeout:null};
        }
        stopSpin();
        previous = null;
        stopCat();
        if (parked) parked.timeout = setTimeout(forgetSpin,100);
        pinned = false;
        reported = false;
        savedToy = lastBox = null;
        frameCount = started = worst = 0;
    };
    // WebKit can defer requestAnimationFrame across a Space switch even
    // when visibility never changes. Protect the *pending* frame as well
    // as later ones. A second notification must not starve the first draw.
    function protectFrames(duration) {
        if (!cat || !window.desktopMotion || document.hidden !== false || window.chrome?.webview) return;
        wakeFrame();
        const now = performance.now();
        const wasIdle = now >= recoverUntil;
        recoverUntil = Math.max(recoverUntil, now + duration);
        if (last !== null && now - last < 20) {
            if (wasIdle || recoveryTimer === null) {
                if (recoveryTimer !== null) clearTimeout(recoveryTimer);
                cancelAnimationFrame(frame);
                nextFrame(last, true);
            }
            return;
        }
        if (recoveryTimer !== null) clearTimeout(recoveryTimer);
        recoveryTimer = null;
        cancelAnimationFrame(frame);
        tick(now, true);
    }
    window.muciSpaceChanged = () => protectFrames(850);
    document.addEventListener?.('visibilitychange', () => {
        if (document.hidden) previous = null;
        else protectFrames(200);
    });
    window.pinBall = show => {
        cancelRetirement();
        stopSpin();
        wakeFrame();
        previous = null;
        pinned = show;
        savedToy = null;
        lastBox = null;
        if (!show) {
            if (held) cat.drop();
            held = tailHeld = false;
            yarn = null;
            ballCanvas.hidden = true;
            return;
        }
        if (!cat || held) return;
        const scale = window.muciScale || scaleGoal || 0.78;
        const width = window.muciExpectedViewport?.width || innerWidth;
        const height = window.muciExpectedViewport?.height || innerHeight;
        // Defer placing the ball until the WebView has a usable size.
        // drawYarn retries a pinned request on the first visible frame.
        if (width <= 0 || height <= 0) return;
        yarn = createYarn();
        yarn.bounds(0, width, 0, height, scale, true);
        const b = yarn.b;
        const px = Math.min(width - 65, Math.max(65, lastMove.x + (lastMove.x > width/2 ? -98 : 98)));
        const pz = (Math.min(height - 50, Math.max(65, lastMove.y + 36)) + b.r*cos)/sin;
        for (const t of b.tail) { t.x += px-b.x; t.z += pz-b.z; }
        b.x = px; b.z = pz;
        released = performance.now();
    };
    window.muciToyHit = (x,y) => {
        if (!pinned || !yarn || held || ballCanvas.hidden || lastBox == null) return null;
        const b=yarn.b, c=yarn.center(), t=b.tail[b.tail.length-1];
        if (Math.hypot(x-c.x,y-c.y)<=Math.min(31,Math.max(6,b.r*.83))) return 'body';
        if (Math.hypot(x-t.x,y-t.z*sin)<=5) return 'tail';
        return null;
    };
    window.tapBall = () => {
        if (pinned && yarn && !held) yarn.push(260, -240, 110);
    };
    function cross(x,y,ink) {
        ctx.strokeStyle = ink; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(x-5,y); ctx.lineTo(x+5,y); ctx.moveTo(x,y-5); ctx.lineTo(x,y+5); ctx.stroke();
    }
    drawYarn = function(p,dt,now) {
        if (marker) {
            const originX = p.originX, originY = p.originY;
            cross(p.hotspot.x-originX,p.hotspot.y-originY,'#ed4662');
            if (p.pose.fx.impactL || p.pose.fx.impactR || p.grip || /paw/i.test(p.state)) {
                const rig = CatRig.solve(p.pose);
                for (const name of ['legFL','legFR']) {
                    if ((p.state === 'pawLeft' && name === 'legFR') ||
                        (p.state === 'pawRight' && name === 'legFL')) continue;
                    const q = CatRig.project(rig[name].foot);
                    cross(p.x-originX + q.x*p.scale,p.y-originY + q.y*p.scale,'#00958e');
                }
            }
        }
        // A change of animal replaces the controller and clears the shared yarn.
        // Retain only a pinned, released toy. Never restore an in-progress grab.
        if (pinned && !held) {
            if (!yarn) {
                if (savedToy) yarn = savedToy;
                else window.pinBall(true);
                lastBox = null;
            }
            if (yarn && (savedToy !== yarn || toyScale !== p.scale ||
                         toyWidth !== innerWidth || toyHeight !== innerHeight)) {
                yarn.bounds(0,innerWidth,0,innerHeight,p.scale,false);
                toyWidth = innerWidth;
                toyHeight = innerHeight;
                toyScale = p.scale;
                lastBox = null;
            }
            savedToy = yarn;
            released = now;
        } else savedToy = null;
        upstreamDraw(p,dt,now);
        if (pinned && yarn && !held) {
            const b = yarn.b, end = b.tail[b.tail.length-1], center = yarn.center();
            const box = [window.muciEpoch ?? 0,center.x,center.y,b.r,end.x,end.z*sin].map(Math.round).join(' ');
            if (box !== lastBox) { report('ball ' + box); lastBox = box; }
        } else lastBox = null;
    };
})();
// Warm the model and paint paths offscreen before the first visible frame.
// Use an isolated controller so no sound, input or live gait phase is advanced.
if (typeof document.createElement === 'function') {
    const scratch=document.createElement('canvas');
    scratch.width=320; scratch.height=300;
    const g=scratch.getContext('2d'), warm=CatController.create({x:160,y:145,scale:.68});
    warm.setBounds(320,300);
    for(let i=0;i<3;i++) {
        const t=1000+i*16;
        warm.scroll(0,20,t);
        const p=warm.update(.016,t);
        CatRig.draw(g,p.pose,{x:p.x,y:p.y,scale:p.scale,view:[0,0,320,300]});
    }
    scratch.width=0;
}
