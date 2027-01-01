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
    // Only the live controller has sound listeners. The preview can
    // supply poses, never the live camera, pointer or action clock.
    let spin = null;
    function canPlay() {
        return !readingText && !reduced && !marker && !held && !pinned && !yarn && scaleNow === scaleGoal &&
            document.hidden === false && !!canvas.toDataURL;
    }
    function stopSpin() {
        if (spin) report('spin off');
        spin = null;
    }
    function anchorSpin(now) {
        // Elapsed clip time is monotonic. Supply a short-lived wall stamp
        // only to account for a queued WebKit-to-AppKit start message.
        spin.pending = [];
        spin.last = now;
        report(['spin begin',(now-spin.start)/1000,Date.now(),spin.hz || 60].join(' '));
    }
    // A fresh controller cannot reproduce the incoming gait, tail lag or
    // paw positions. Mirror commands in a listener-free controller. Only
    // the live side owns audio, input results and the current camera.
    const windups = new WeakMap();
    function pairedController(options) {
        const live = CatController.create(options);
        const mirror = CatController.create(options);
        const pair = Object.create(live);
        let lead = 0, lastPose;
        for (const method of ['pointerMove','pointerLeave','press','scroll','meow','grab','drop',
                'trigger','setLoading','setBounds','setScale','setReducedMotion']) {
            pair[method] = (...args) => {
                const result = live[method](...args);
                mirror[method](...args);
                return result;
            };
        }
        pair.update = (dt,t) => {
            const shown = live.update(dt,t);
            // After forecasting the entry, let the live clock catch up
            // before advancing the mirror again. Never replay inputs.
            const used = Math.min(lead,dt);
            lead -= used;
            if (dt-used >= .0001) lastPose = mirror.update(dt-used,t);
            return shown;
        };
        windups.set(pair,(shown,start,entry) => {
            if (lead > .0001 || lastPose?.state !== 'spinFall') return;
            // If a setting or interrupted gesture ever made the two
            // poses diverge, use live frames for the handoff instead.
            for (const part in shown.pose) for (const k in shown.pose[part]) {
                const delta = shown.pose[part][k]-lastPose.pose[part][k];
                if (!Number.isFinite(delta) || Math.abs(delta) > .001) return;
            }
            const poses = [];
            for (let i=1; i<12; i++) {
                const time = i/60;
                const next = spinAge(time,entry) - entry;
                lastPose = mirror.update(next-lead,start+time*1000);
                lead = next;
                if (lastPose.state !== 'spinFall') return;
                poses.push(lastPose.pose);
            }
            return poses;
        });
        return pair;
    }
    function beginSpin(start,shown,entry) {
        stopSpin();
        if (!canPlay()) return;
        const preview = CatController.create({heading:cat._.yaw, scale:window.muciScale || 0.64});
        preview.trigger('spinFall');
        // Fix the cadence for the whole clip. Keep large Retina bitmaps
        // at 60 Hz to bound encoding and IPC work on the live render loop.
        const peak = window.muciDisplayHz;
        const small = canvas.width * canvas.height <= 160000;
        const hz = small && Number.isInteger(peak) && peak >= 90 && peak <= 120 ? peak : 60;
        const windup = windups.get(cat)?.(shown,start,entry);
        spin = {start,preview,hz,small,step:0,windup,index:0,buffer:canvas.cloneNode(false),controller:cat};
        anchorSpin(performance.now());
    }
    // Cache only deterministic preview steps. Retain at most one clip
    // and bound the encoded payload plus keys, independently of the
    // native decoded queue. Never reuse entry, live or resumption poses.
    const predictions = new Map();
    let retained = 0;
    function clearPredictions() {
        predictions.clear();
        retained = 0;
    }
    function publishPose({seconds,x,y,scale,url,step,key}) {
        if (key) {
            const bytes = 2*(key.length+url.length);
            const next = retained - (predictions.get(step)?.bytes || 0) + bytes;
            if (next <= 16*1024*1024) {
                predictions.set(step,{bytes,key,url});
                retained = next;
            }
        }
        spin.lastQueued = seconds;
        report(['spin',seconds,x,y,scale,url.slice(url.indexOf(',')+1)].join(' '));
    }
    // A synchronous PNG readback can block the live page through a
    // Space transition. Render future small poses off-thread. Entry,
    // recovery and unsupported WebKit builds retain the live path.
    let encoder, encoderReady = false, nextID = 0;
    function disableEncoder() {
        encoder?.terminate();
        encoder = undefined;
        encoderReady = false;
        if (spin?.pending.length) stopSpin();
    }
    // A cache hit or an out-of-order FileReader completion cannot pass
    // an earlier pending pose. Never shift the original media deadline.
    function flushPoses() {
        const queue = spin.pending;
        while (queue[0]?.url) publishPose(queue.shift());
    }
    if (window.muciNativeMotion && !window.chrome?.webview &&
        typeof muciSpinSource === 'string' && typeof Worker === 'function') {
        try {
            const url = URL.createObjectURL(new Blob([muciSpinSource],{type:'text/javascript'}));
            try { encoder = new Worker(url); } finally { URL.revokeObjectURL(url); }
            encoder.onerror = event => { event.preventDefault(); disableEncoder(); };
            encoder.onmessage = ({data}) => {
                if (!encoder) return;
                if (data.error) {
                    if (data.id == null || spin?.pending.some(v => v.id === data.id)) disableEncoder();
                    return;
                }
                if (data.ready) { encoderReady = true; return; }
                // A reply for a stopped or re-anchored clip cannot start
                // playback, populate the cache or move the live origin.
                const item = spin?.pending.find(v => v.id === data.id);
                if (!item) return;
                try {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                        if (!spin?.pending.includes(item)) return;
                        if (!reader.result?.startsWith('data:image/png;base64,')) return disableEncoder();
                        item.url = reader.result;
                        flushPoses();
                    };
                    reader.readAsDataURL(data.blob);
                } catch { disableEncoder(); }
            };
        } catch { disableEncoder(); }
    }
    function sendPose(image,seconds,p,url,step,key,work) {
        const item = {seconds,x:p.originX,y:p.originY,scale:ratio,url,step,key};
        // Keep cached replies behind any earlier outstanding jobs.
        if (work) {
            item.id = ++nextID;
            spin.pending.push(item);
            try { encoder.postMessage({...work,id:item.id}); }
            catch { disableEncoder(); return false; }
        } else {
            if (!url) {
                try { item.url = image.toDataURL(); } catch { return false; }
                if (!item.url.startsWith('data:image/png;base64,')) return false;
            }
            spin.pending.push(item);
            flushPoses();
        }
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
        const elapsed = (now-spin.start)/1000;
        // A long WebKit interruption need not tear down poses the
        // compositor is still playing. Re-arm only an exhausted timeline.
        const resume = now-spin.last >= 250 && elapsed >= (spin.lastQueued ?? 0);
        if (resume) anchorSpin(now);
        // A lost completion must not block native playback indefinitely.
        if (spin.pending.length && elapsed-spin.pending[0].seconds > .1) {
            disableEncoder();
            return;
        }
        spin.last = now;
        const length = CatClips.clips.spinFall.duration;
        if (!spin.preview || (!spin.windup && elapsed < 0.2) || elapsed >= length) {
            if (elapsed >= length) spin.pending = [];
            if (!sendPose(canvas,elapsed,p)) stopSpin();
            return;
        }
        // Protect the first 200 ms with the mirrored poses. The rest of
        // the clip is deterministic and can use the high-refresh grid.
        // During a Space handoff the compositor is already playing
        // queued images. Let WebKit paint and report position, but
        // avoid synchronous PNG work for a few ticks if well ahead.
        // Keep step unchanged so refills retain every pose and deadline.
        if (now < spin.deferUntil && spin.lastQueued-elapsed >= .32) {
            report(['spin origin',p.originX,p.originY].join(' '));
            return;
        }
        const hz = spin.hz;
        // Several late callbacks can follow a Space transition. Refill
        // gradually and retain original deadlines. Large canvases keep
        // a shorter horizon to cap both memory and encoding work.
        // RGBA rows can have alignment padding. Leave a slot for the
        // frame arriving between display ticks. The native queue checks
        // the exact decoded byte count independently.
        const bytes = Math.ceil(canvas.width/16)*64*canvas.height;
        const count = Math.max(1,Math.floor(48*1024*1024/bytes)-1);
        const horizon = Math.min(.4,count/hz);
        const ahead = spin.windup ? .05+elapsed*.55 : (elapsed-.2)*.75;
        const limit = Math.min(length-.001,elapsed+Math.min(horizon,ahead));
        const buffer = spin.buffer;
        if (buffer.width !== canvas.width) buffer.width = canvas.width;
        if (buffer.height !== canvas.height) buffer.height = canvas.height;
        // Every predicted pose is read back for native playback. Hint
        // CPU residency only for this detached export surface, leaving
        // the visible desktop canvas on its normal rendering path.
        const g = buffer.getContext('2d',{willReadFrequently:true});
        if (!g) return stopSpin();
        function exportPose(pose,time,step) {
            const outline = window.muciCoatOutline?.(CatRig.coat);
            let key;
            if (step && spin.small) {
                key = JSON.stringify([CatRig.coat,outline,muciCoatStripe(CatRig.coat),CatRig.animal,ratio,buffer.width,buffer.height,
                    viewportWidth,viewportHeight,p.originX,p.originY,p.x,p.y,p.scale,hz,pose]);
                const hit = predictions.get(step);
                if (hit?.key === key) return sendPose(buffer,time,p,hit.url);
            }
            const view = {x:p.x-p.originX,y:p.y-p.originY,scale:p.scale,
                view:[-p.originX,-p.originY,viewportWidth-p.originX,viewportHeight-p.originY]};
            if (encoderReady && spin.small && (step || time > elapsed)) {
                const coat = CatRig.coat;
                view.outline = outline;
                return sendPose(buffer,time,p,null,step,key,{width:buffer.width,height:buffer.height,
                    ratio,coat,stripe:muciCoatStripe(coat),pose,view});
            }
            g.setTransform(ratio,0,0,ratio,0,0);
            g.clearRect(0,0,buffer.width/ratio,buffer.height/ratio);
            g.save();
            // Only the pose comes from the preview. Use the live camera.
            (window.muciDrawCoverage || CatRig.draw)(g,pose,view,ratio);
            g.restore();
            return sendPose(buffer,time,p,null,step,key);
        }
        let sent = 0;
        const first = spin.windup && spin.index === 0;
        if (resume || first) {
            // A readback of the visible canvas here can serialize GPU
            // work at the boundary between consecutive clips. Render the
            // exact live pose with the same camera on the export surface.
            if (!exportPose(p.pose,resume ? elapsed : 0)) return stopSpin();
            sent++;
        }
        // WebKit can deliver 60 callbacks/s on a 120 Hz screen. Keep
        // startup at 60 Hz to cover the first 50 ms in one small batch.
        // Larger bitmaps normally take at most two PNGs per callback.
        // Restore one more if consecutive interruptions drain the queue.
        const low = elapsed>.4 && spin.lastQueued-elapsed < .10;
        const budget = spin.small ? (hz>60 ? 4 : 3) : (low ? 3 : 2);
        // Two fresh PNGs per 60 Hz callback only *maintain* the lead
        // on a 120 Hz screen. If encoding those consumes 6 ms we would
        // never rebuild the reserve, even with a healthy render loop.
        // Give a short batch one more pose while below the safety margin.
        // Preserve both the original deadlines and the decoded byte cap.
        const room = () => {
            if (sent >= budget || spin.pending.length >= 8) return false;
            // Give WebKit a chance to commit the first pose before
            // spending another display tick exporting the next two.
            if (first && spin.hz>60 && spin.start<nativeTailUntil && sent>=2 && performance.now()-now>=4) return false;
            const lead = spin.lastQueued-elapsed;
            if (!sent || lead < .10) return true;
            const refill = spin.small && sent < 3 && lead < .35;
            return performance.now()-now < (refill ? 10 : 6);
        };
        while (spin.windup && spin.index < spin.windup.length &&
                (spin.index+1)/60 <= limit && room()) {
            const pose = spin.windup[spin.index++];
            const time = spin.index/60;
            if (time < elapsed-1/60 || (resume && time<=elapsed)) continue;
            if (!exportPose(pose,time)) return stopSpin();
            sent++;
        }
        while ((spin.step+1)/hz <= limit && room()) {
            const time = ++spin.step/hz;
            const next = spin.preview.update(1/hz,time*1000);
            if (time < Math.max(0.2,elapsed-1/hz) || (resume && time<=elapsed)) continue;
            if (next.state !== 'spinFall' || !exportPose(next.pose,time,spin.step)) return stopSpin();
            sent++;
        }
        if (!sent) report(['spin origin',p.originX,p.originY].join(' '));
    }
    // A Space transition can delay WebKit's page timers and delivery of
    // the native 'pace' message together. A dedicated one-shot clock has
    // neither dependency. It never paints or receives any scene data.
    // A newer draw invalidates even an alarm already queued for delivery.
    let alarm, armedPaint, ticket = 0, handoffUntil = 0;
    function stopAlarm() {
        ticket++;
        armedPaint = undefined;
        alarm?.terminate();
        alarm = undefined;
    }
    function armAlarm(age = 0) {
        if (armedPaint === lastPaint || !Number.isFinite(lastPaint) || sceneSuspended ||
            alarm === null || typeof Worker !== 'function') return;
        try {
            if (!alarm) {
                const code = [
                    'let timer;',
                    'onmessage = ({data:[id,ms]}) => {',
                    '    clearTimeout(timer);',
                    '    timer = setTimeout(() => postMessage(id), ms);',
                    '};'
                ].join('\n');
                const url = URL.createObjectURL(new Blob([code], {type:'text/javascript'}));
                try { alarm = new Worker(url); } finally { URL.revokeObjectURL(url); }
                const source = alarm;
                source.onmessage = e => {
                    if (alarm === source && e.data === ticket) window.muciRecoverFrame('worker');
                };
                source.onerror = e => {
                    e.preventDefault();
                    if (alarm === source) { stopAlarm(); alarm = null; }
                };
            }
            armedPaint = lastPaint;
            alarm.postMessage([++ticket, Math.max(1,21-Math.floor(age))]);
        } catch {
            // Worker support is optional. Leave the native and page
            // deadlines in place even if this WebKit refuses the worker.
            stopAlarm();
            alarm = null;
        }
    }
    if (window.muciNativeMotion && !window.chrome?.webview) {
        window.desktopSpin = {create:pairedController, active:() => spin !== null, begin:beginSpin, stop:stopSpin};
        window.desktopMotion = moveSurface;
        let sample=null, sampling=false;
        const release=window.muciBodyRelease=()=>{
            sample=null;
            if (window.muciBodyActive) canvas.style.visibility=ballCanvas.style.visibility='';
            if (window.muciBodyActive) {
                window.muciBodyActive=false;
                report('body off');
            }
        };
        // Only one source advances simulation, sound, paw contacts and
        // toy physics. The other source is retained as a fail-safe only.
        window.muciBodyFrame=hz=>{
            if (!(window.muciBodyHz>60) || !cat || sceneSuspended ||
                readingText || document.hidden!==false || spin) {
                release(); return false;
            }
            const now=performance.now();
            if (last!=null && now-last<400/hz) return null;
            cancelAnimationFrame(frame);
            if (recoveryTimer!==null) clearTimeout(recoveryTimer);
            recoveryTimer=null;
            sample=null;
            sampling=true;
            try {
                tick(now,true);
                if (!sample || !window.muciBodyActive) return false;
                const packet=muciSpritePacket(sample.originX,sample.originY);
                packet.push(packet[6] ? Number(ballCanvas.style.opacity || 1) : 1);
                // Only a close-follow gait may move with the latest native
                // pointer while the next raster is late. Never translate a
                // detached toy, a reaction, a spin or a sleeping pose.
                if (window.muciCloseFollow && !packet[6] && !yarn && !held && !pinned &&
                    !(sample.grip?.g>0) && scaleGoal===scaleNow &&
                    (sample.state==='walk' || sample.state==='run' || sample.state==='loading'))
                    packet.push('follow');
                return packet;
            } catch (e) {
                release();
                window.muciBodyHz=0;
                if (recoveryTimer===null && cat && !sceneSuspended) nextFrame(now,true);
                return false;
            } finally { sampling=false;sample=null; }
        };
        window.muciBodyObserve=(p,t)=>{
            const motion=t<lastInput+260 || scaleGoal!==scaleNow || held || (yarn && !pinned) ||
                !['idle','stand','sleep'].includes(p.state);
            if (!motion || !(window.muciBodyHz>60) || spin ||
                readingText || sceneSuspended || document.hidden!==false) {
                release(); return;
            }
            if (!window.muciBodyActive) {
                window.muciBodyActive=true;
                report('body on');
            }
            if (sampling) {
                sample=p;
                if (!canvas.style.visibility) canvas.style.visibility=ballCanvas.style.visibility='hidden';
            }
        };
        // Use real draw time, not a potentially stale RAF timestamp.
        // Never advance a hidden, resting, newly attached or stopped pet.
        window.muciRecoverFrame = () => {
            if (!cat || sceneSuspended || document.hidden !== false || last == null ||
                nap != null || recoveryTimer === null) return;
            const now = performance.now();
            if (now-lastPaint < 20 || now-last < 20 ||
                !needsFastFrame(now,cat.state)) return;
            clearTimeout(recoveryTimer);
            recoveryTimer = null;
            cancelAnimationFrame(frame);
            tick(now,true);
        };
    }
    let lastPaint = -Infinity;
    function moveSurface(p,t) {
        lastPaint = performance.now();
        window.muciBodyObserve?.(p,t);
        // Arm before any synchronous PNG exports. Falling back after
        // encoding each predicted pose would add the whole batch time.
        // Protect the return from native playback to the live canvas,
        // even when no pointer event separates two consecutive spins.
        if (p.state === 'spinFall') recoverUntil = Math.max(recoverUntil,t+100);
        if (document.hidden === false && needsFastFrame(t,p.state)) {
            report('pace');
            if (p.state === 'spinFall' || restTransition(p.state) || lastPaint < handoffUntil) armAlarm();
        }
        sampleSpin(p);
        if (window.muciBodyActive && canvas.style.visibility==='hidden') { previous=null;return; }
        const x = surfaceOffset(p.x,innerWidth,ballX,ballCanvas.width/ratio);
        const y = surfaceOffset(p.y,innerHeight,ballY,ballCanvas.height/ratio);
        const place = (node,a,b,correction) => {
            node.style.transform = 'translate3d('+(a-x)+'px,'+(b-y)+'px,0)'+correction;
        };
        place(canvas,p.originX,p.originY,canvasCorrection);
        if (yarn && !ballCanvas.hidden) place(ballCanvas,ballX,ballY,ballCorrection);

        const moving = !marker && !held && !pinned && !yarn &&
            (p.state === 'walk' || p.state === 'run');
        const lastPose = previous;
        if (lastPose && lastPose.x===x && lastPose.y===y && !lastPose.moving && !moving) return;
        const smooth = moving && lastPose?.moving && lastPose.scale === p.scale;
        // A recovery draw and a late RAF can land together. Re-sending
        // the same rounded target cancels the step already in flight and
        // loses the direction needed to recognise the next reversal.
        if (reduced && smooth && lastPose.x===x && lastPose.y===y &&
            t>=lastPose.t && t-lastPose.t<=60) return;
        previous = {x,y,t,scale:p.scale,moving};
        // 0 snaps, 1 may predict, 2 only joins observed positions.
        let vx = 0, vy = 0, mode = smooth && !reduced ? 1 : 0;
        if (smooth) {
            const dx = x-lastPose.x, dy = y-lastPose.y, ms = t-lastPose.t;
            const length = Math.hypot(dx,dy);
            const forward = lastPose.dx===undefined || dx*lastPose.dx+dy*lastPose.dy>0;
            if (reduced) {
                // Joining two confirmed points needs no velocity estimate.
                if (forward && ms>=0 && ms<=60 && length>0 && length<=32) mode = 2;
            } else if (forward && ms>=5 && ms<=60 && length>0) {
                // Only project while approaching the target. Limit it by
                // paw distance too, so stopping cannot cause recoil.
                const remaining = ((p.hotspot.x-p.x)*dx+(p.hotspot.y-p.y)*dy)/length;
                const k = Math.max(0,Math.min(72*length/ms,remaining,p.away,20))/length;
                vx = dx*k;
                vy = dy*k;
            }
            previous.dx = dx;
            previous.dy = dy;
        }
        report(['motion',x,y,vx,vy,mode].join(' '));
    }
    // A window closing can briefly activate an excluded application.
    // Stop input, sound and drawing immediately. Keep the stationary
    // controller and its monotonic clip clock for a short return to the
    // same display, never a bitmap, animation queue or active voice.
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
        spinClock = saved.clock;
        last = performance.now();
        recoverUntil = last+200;
        nextFrame(last,false);
    };
    window.desktopOptions = options => {
        forgetSpin();
        stopSpin();
        clearPredictions();
        previous = null;
        wakeFrame();
        muciSettings(options);
        marker = options.debug;
        reduced = options.reduced;
    };
    window.muciStop = (transient = false) => {
        window.muciBodyRelease?.();
        handoffUntil = 0;
        stopAlarm();
        clearPredictions();
        cancelRetirement();
        forgetSpin();
        if (transient && cat?.state === 'spinFall' && !pinned && !held && !yarn && !reduced) {
            parked = {controller:cat, clock:spinClock, scale:window.muciScale, width:innerWidth, height:innerHeight,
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
        if (!cat || sceneSuspended || !window.desktopMotion || document.hidden !== false || window.chrome?.webview) return;
        wakeFrame();
        const now = performance.now();
        handoffUntil = Math.max(handoffUntil,now+duration);
        if (spin?.preview) spin.deferUntil = now+80;
        const wasIdle = now >= recoverUntil;
        recoverUntil = Math.max(recoverUntil, now + duration);
        if (last !== null && now - last < 20) {
            // Cover the frame that was pending *before* the notification.
            // Repeated notifications keep the same absolute due time.
            armAlarm(Math.max(0,now-lastPaint));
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
        if (document.hidden) { window.muciBodyRelease?.(); previous = null; stopAlarm(); }
        else protectFrames(200);
    });
    window.muciPinned = () => pinned;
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
    // First PNG export can start the image encoder synchronously. Do
    // this once on the isolated Mac warm-up canvas, before any live motion.
    if (window.desktopSpin && scratch.toDataURL) {
        try { scratch.toDataURL(); } catch { /* live drawing remains available */ }
    }
    scratch.width=0;
}
