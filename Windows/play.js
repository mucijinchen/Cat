// Windows hosts this scene and the action strip in separate WebView2 frames. CatCursor's input(), tick() and canvases
// own the cat and yarn. This page adds only the lab controls and annotations.
(() => {
    'use strict';
    const renderBall = drawYarn;
    const post = data => muciPostStatus('play ' + JSON.stringify(data));
    const pads = ['legFL', 'legFR', 'legBL', 'legBR'];
    const strikes = {pawLeft: ['legFL'], pawRight: ['legFR'], pawBoth: pads.slice(0, 2),
                     stretch: pads.slice(0, 2)};
    let coat, scale, configuredSize, guides, debug, press, strike, dragging, chase, latest, pending;
    let previousState, sample, previousBall, previousFeet, reportBelow = false;
    let ballInFront;
    // Both compositions share this controller, including its live toy and
    // capture state. The selected clip changes only the presented pose.
    let closeUp=false, preview, started=0,arranged=true,walkFrame;
    function showPreview(clock) {
        if(clock?.action>=0)stopWalk();
        preview=clock;
        started=performance.now();
        syncOverlay();
    }
    function syncOverlay() {
        if ((guides || debug || preview?.joints) && !overlay) {
            overlay = document.createElement('canvas');
            overlay.style.zIndex = '2';
            document.body.append(overlay);
            ink = overlay.getContext('2d');
        }
        syncGuidePixels();
        if (overlay && !guides && !debug && !preview?.joints) ink.clearRect(0,0,innerWidth,innerHeight);
    }
    // An idle studio window must not start a second set of sleep loops.
    let settingsCache, audible=false;
    function audioFocus(active) {
        audible=!!active && !sceneSuspended;
        if(settingsCache) sound.set(audible && settingsCache.audio, settingsCache.volume, settingsCache.test);
    }
    let trail = [], overlay, ink;

    let guideDpr, guideWidth, guideHeight;
    function syncGuidePixels() {
        const d = window.devicePixelRatio || 1;
        if (!overlay || (guideDpr === d && guideWidth === innerWidth && guideHeight === innerHeight)) return;
        guideDpr = d;
        guideWidth = innerWidth;
        guideHeight = innerHeight;
        overlay.width = Math.round(innerWidth * d);
        overlay.height = Math.round(innerHeight * d);
        overlay.style.width = innerWidth + 'px';
        overlay.style.height = innerHeight + 'px';
        ink.setTransform(d, 0, 0, d, 0, 0);
    }

    // Use the rig's own scale for the mechanism view. This keeps the body,
    // contacts and hit targets in the same coordinates at every pixel ratio.
    // Leave room for a raised tail, the foot readout and the path legend.
    function sceneScale() {
        if (innerWidth <= 0 || innerHeight <= 0) return configuredSize;
        // Same camera as the Mac playground. The desktop pet keeps its
        // own unscaled dimensions and physical pointer coordinates.
        return configuredSize<=.64?configuredSize*2:1.28+.42*(configuredSize-.64);
    }
    function centerToy(){
        if(!yarn||held)return;
        const center=yarn.center();
        const dx=innerWidth*.5+Math.min(innerWidth*.26,innerHeight*.38)-center.x;
        const dz=(innerHeight*.70-center.y)/sin;
        for(const part of [yarn.b,...yarn.b.tail]){part.x+=dx;part.z+=dz}
    }

    // A smaller window can clip the loose thread even when the ball still
    // fits. Translate them together on a real resize only, never on a
    // settings update or while the pointer is carrying the toy.
    function fitToy() {
        if (!yarn || held) return;
        const [left, top, right, bottom] = yarn.box2();
        const dx = right-left > innerWidth ? 0 : Math.max(-left, Math.min(0, innerWidth-right));
        const dz = bottom-top > innerHeight ? 0 : Math.max(-top, Math.min(0, innerHeight-bottom)) / sin;
        if (!dx && !dz) return;
        for (const part of [yarn.b, ...yarn.b.tail]) {
            part.x += dx;
            part.z += dz;
        }
    }

    function resize(event) {
        // Minimized and detached WebViews can briefly report zero size.
        // Feeding that into bounds() permanently moves the toy to a corner.
        if (innerWidth <= 0 || innerHeight <= 0) return;
        syncPointerBounds();
        const nextScale = sceneScale();
        if ((guides || closeUp) && scale !== nextScale) {
            scale = nextScale;
            if (cat) applyImmediateScale(scaleGoal = scale);
        }
        if (event) {if(arranged)centerToy();fitToy()}
        yarn?.bounds(0, innerWidth, 0, innerHeight, scale, false);
        previousBall = null;
        syncOverlay();
    }
    window.addEventListener('resize', resize);

    // The desktop rig scales about its input hotspot. In the playground
    // this is a stale pointer, often several dozen pixels from a sleeping
    // pet. Anchor the rendered feet until the next real interaction. Keep
    // controller coordinates, physics, gesture history and yarn untouched.
    let anchor, offset, resumeAt, freePosition;
    function alignBody(p) {
        if (anchor) {
            offset = {x:anchor.x-p.x, y:anchor.y-p.y};
            anchor = null;
            resumeAt = null;
        }
        if (!offset) return;
        const t = resumeAt == null ? 0 : Math.min(1,(performance.now()-resumeAt)/115);
        if (t >= 1 || held || p.grip) { offset = null; return }
        const k = 1-t*t*(3-2*t);
        p.x += offset.x*k;
        p.y += offset.y*k;
        if (resumeAt == null) {
            p.hotspot = {x:p.hotspot.x+offset.x, y:p.hotspot.y+offset.y};
        }
    }
    // Stable rig-space margins across poses. Project the body and its guides
    // together without moving the real pointer, strike target or controller.
    const topRoom = 116, footRoom = 44, sideRoom = 105;
    // Playback is centered for inspection, but the live controller still
    // knows the previous pointer. Blend the displayed root back into its
    // live path once, leaving input, the ball and grip physics untouched.
    let onMat=false, returning=null;
    function followFromMat(p,centered) {
        // Use the same WebView frame timestamp as the controller.
        const now=typeof last==='number'?last:performance.now();
        if(centered){
            returning=null;
        } else if(onMat && latest){
            const distance=Math.hypot(latest.x-p.x,latest.y-p.y);
            if(distance>5) returning={x:latest.x,y:latest.y,at:now,
                duration:Math.max(120,Math.min(340,distance*.85))};
        }
        onMat=centered;
        if(!returning)return;
        const t=Math.max(0,now-returning.at)/returning.duration;
        if(t>=1){returning=null;return}
        const k=t*t*(3-2*t);
        p.x=returning.x+(p.x-returning.x)*k;
        p.y=returning.y+(p.y-returning.y)*k;
    }
    function align(p) {
        alignBody(p);
        const playing=preview?.action>=0 && !held && !press;
        if (playing) {
            const elapsed=preview.elapsed+(preview.playing?(performance.now()-started)*preview.rate/1000:0);
            p.pose=window.muciGalleryPose(preview.action,preview,elapsed);
        }
        const centered=(arranged||playing||closeUp) && !held && !press;
        if (centered) {
            p.x=innerWidth*.5;p.y=innerHeight*.605;
        }
        const x=p.x,y=p.y,margin=Math.min(innerWidth/2,(playing?108:68)*p.scale);
        p.x=Math.max(margin,Math.min(innerWidth-margin,p.x));
        const top=(preview?.action===14||p.state==='meow'?153:topRoom)*p.scale;
        p.y=Math.max(top,Math.min(innerHeight-footRoom*p.scale,p.y));
        followFromMat(p,centered);
        if(p.hotspot&&!held&&!press)p.hotspot={x:p.hotspot.x+p.x-x,y:p.hotspot.y+p.y-y};
    }
    function stopWalk(){
        if(walkFrame!=null)cancelAnimationFrame(walkFrame);
        walkFrame=null;
    }
    function slowWalk(){
        if(sceneSuspended||held||press)return;
        resumeFollow();
        const begin=performance.now();
        function tickWalk(now){
            if(sceneSuspended)return;
            const t=Math.min(1,(now-begin)/4500);
            input(innerWidth*(.2+.6*t),innerHeight*.60,coat,scale);
            walkFrame=t<1?requestAnimationFrame(tickWalk):null;
        }
        walkFrame=requestAnimationFrame(tickWalk);
    }
    function resumeFollow() {
        arranged=false;stopWalk();
        anchor = null;
        if (offset && resumeAt == null) resumeAt = performance.now();
    }
    function configure(color, size, layers, settings, focus=false) {
        const wasCloseUp=closeUp;
        closeUp=focus && !layers;
        if (wasCloseUp !== closeUp) {
            if (closeUp) freePosition=latest && !held ? {x:latest.x,y:latest.y} : null;
            anchor=offset=resumeAt=null;
        }
        coat = color;
        configuredSize = size;
        guides = layers;
        scale = sceneScale();
        debug = !guides && settings.debug;
        settingsCache=settings;
        muciSettings({...settings,audio:settings.audio && audible});
        if (pending && !window.muciDemoEnabled(pending)) pending = null;
        if (press?.side === 'left' && !window.muciAction('drag')) release(false);
        const old = CatRig.animal;
        CatRig.coat = coat;
        CatClips.animal = CatRig.animal;
        const changePet = cat && old !== CatRig.animal;
        const pin = !closeUp && latest && !held && !press && !dragging && chase == null &&
            !latest.grip && (changePet || scale !== scaleNow || wasCloseUp)
            ? (wasCloseUp ? freePosition : {x:latest.x,y:latest.y}) : null;
        if (changePet) place(lastMove.x,lastMove.y,false);
        if (pin) anchor = pin;
        // No pointer event is guaranteed after a slider update. Refresh the
        // body scale, canvas allocation and marker together on this frame.
        if (cat) applyImmediateScale(scaleGoal = scale);
        if (!guides?.path) trail = [];
        previousFeet = null;
        resize();
    }

    // Keep the toy between demonstrations, except when resetting the desktop.
    function place(x, y, resetToy = false) {
        // A new demonstration can replace the active pointer before pointerup.
        // Release a carried toy without throwing it into the next scene.
        if (held && yarn) releaseYarn(performance.now(),true);
        stopWalk();
        onMat=false;returning=null;
        if(resetToy)arranged=true;
        const toy = !resetToy && yarn;
        if (cat) stopCat();
        anchor = offset = resumeAt = null;
        latest = pending = press = strike = chase = null;
        sample = previousState = previousBall = previousFeet = null;
        ballInFront = undefined;
        dragging = reportBelow = false;
        trail = [];
        input(x, y, coat, scale);
        cat.on('hit', point => { strike = point; });
        yarn=toy||createYarn();
        yarn.bounds(0,innerWidth,0,innerHeight,scale,!toy);
        if(!toy){centerToy();fitToy()}
    }

    function down(x, y, side) {
        if (sceneSuspended) return;
        resumeFollow();
        chase = null;
        if (press) release(false);
        press = {x, y, side, since:performance.now(), allowed:window.muciAction('drag')};
        strike = press;
        if (side === 'yarn') {
            input(x, y, coat, scale, 'drag');
        } else {
            input(x, y, coat, scale, side);
        }
    }
    function move(x, y, drag = false) {
        if (sceneSuspended || (closeUp && !drag && !press && !held)) return;
        resumeFollow();
        chase = null;
        input(x, y, coat, scale);
        if (!drag || !press || dragging) return;
        const moved = Math.hypot(x-press.x,y-press.y);
        if (press.side === 'yarn') dragging = held && moved >= 3;
        else if (moved > 4) holdPress();
    }
    function holdPress() {
        if (!dragging && press?.side === 'left' && press.allowed && window.muciAction('drag')) {
            dragging = cat.grab({height:2,dy:0});
        }
    }
    function release(toss) {
        if (held) {
            const now = performance.now();
            releaseYarn(now,!toss);
            if (toss) {
                if (!dragging && latest) {
                    const {x, y} = yarn.center();
                    const angle = Math.atan2(y - latest.y, x - latest.x);
                    yarn.push(320 * Math.cos(angle), 320 * Math.sin(angle) / sin, 140);
                }
                chase = now;
            }
        } else if (dragging) cat.drop();
        dragging = false;
        press = null;
    }
    // Compare the toy and the *drawn* root on the same ground plane. The
    // projected ball centre also contains height, so sorting by its screen Y
    // would swap layers on every bounce. Keep the pet in front at contact
    // until the ball clears the body, with a small hysteresis at the seam.
    function orderToy(p) {
        const b = yarn.b;
        const ground = p.y + p.pose.root.z * p.scale * sin;
        const lead = (b.z - b.r) * sin - ground;
        const band = Math.max(1 / ratio, b.r * .09);
        const front = lead > (ballInFront ? -band : band);
        if (front === ballInFront) return;
        ballInFront = front;
        // Both surfaces already share a stacking context. The yarn canvas
        // follows the pet in DOM order. Never detach a live canvas mid-drag.
        canvas.style.zIndex = front ? '0' : '1';
    }
    function followBall(p, now) {
        const point = yarn.center();
        if (chase !== null) {
            const caught = Math.hypot(yarn.b.vx, yarn.b.vz) < 125 && p.away < 12;
            input(point.x, point.y, coat, scale, caught ? 'both' : '');
            if (caught || now - chase > 5000) chase = null;
        }
        if (!previousBall || point.x !== previousBall.x || point.y !== previousBall.y ||
                previousBall.r !== yarn.b.r) {
            previousBall = {...point, r: yarn.b.r};
            post({ball: [point.x, point.y, yarn.b.r]});
        }
    }

    function cross({x, y}, color, diagonal) {
        ink.save();
        ink.translate(x, y);
        if (diagonal) ink.rotate(Math.PI / 4);
        ink.beginPath();
        ink.moveTo(-7, 0); ink.lineTo(7, 0);
        ink.moveTo(0, -7); ink.lineTo(0, 7);
        ink.lineWidth = 3.8;
        ink.strokeStyle = 'rgba(255,255,255,.9)';
        ink.stroke();
        ink.lineWidth = 2;
        ink.strokeStyle = color;
        ink.stroke();
        ink.restore();
    }
    function annotate(p, now) {
        syncGuidePixels();
        ink.clearRect(0, 0, innerWidth, innerHeight);
        const target = p.hotspot;
        if (guides?.path) {
            while (trail.length && now - trail[0].time > 1200) trail.shift();
            const q = trail[trail.length - 1];
            if (!q || q.x !== p.x || q.y !== p.y) trail.push({x: p.x, y: p.y, time: now});
            ink.save();
            ink.beginPath();
            for (const point of trail) ink.lineTo(point.x, point.y);
            ink.strokeStyle = 'rgba(0,164,180,.7)';
            ink.lineWidth = 2;
            ink.stroke();
            ink.beginPath();
            ink.moveTo(p.x, p.y);
            ink.lineTo(target.x, target.y);
            ink.lineWidth = 1.5;
            ink.setLineDash([4, 3]);
            ink.stroke();
            ink.restore();
        }
        const options = {x: p.x, y: p.y, scale: p.scale, contacts: true};
        let feet;
        if (guides?.joints || preview?.joints) feet = window.muciJoints(ink, p.pose, options);
        if (guides?.targets || debug) {
            const active = strikes[p.state];
            if (active) {
                if (!feet) feet = window.muciFeet(p.pose, options);
                cross(p.state === 'stretch' ? target : strike || target, '#e83f44', false);
                for (const key of active) cross(feet[key], '#109852', true);
            } else if (debug) {
                cross(target, '#e83f44', false);
            } else {
                ink.beginPath();
                ink.arc(target.x, target.y, 7, 0, Math.PI * 2);
                ink.lineWidth = 1.5;
                ink.strokeStyle = '#ec872e';
                ink.stroke();
            }
        }
        if (!guides?.joints || now - (previousFeet?.time ?? -Infinity) < 40) return;
        const lift = pads.map(key => feet[key].grounded ? -1 : Math.round(feet[key].lift * 10));
        // Move the readout before a tall silhouette reaches it. Hysteresis
        // keeps the bar on one side while the feet settle around the boundary.
        const showBelow = p.y - topRoom * p.scale < (reportBelow ? 82 : 62)
                       && p.y + footRoom * p.scale < innerHeight - 84;
        const code = lift.join(',');
        if (previousFeet?.code !== code || reportBelow !== showBelow) post({lift, below:showBelow});
        previousFeet = {time: now, code};
        reportBelow = showBelow;
    }

    // desktop.js calls this hook once per rendered pose, after CatRig.draw.
    // The desktop normally fades the toy. Here it remains available for dragging.
    drawYarn = function (p, dt, now) {
        latest = p;
        // No separate timer survives a release, reset, blur or change of pet.
        if (press && now-press.since >= 220) holdPress();
        if (yarn) {
            released = now;
            renderBall(p, dt, now);
            orderToy(p);
            followBall(p, now);
        }
        if (guides || debug || preview?.joints) annotate(p, now);
        if (!sample || p.state !== previousState || (guides && now - sample.time >= 100)) {
            const speed = sample && now > sample.time
                ? Math.round(Math.hypot(p.x - sample.x, p.y - sample.y) * 1000 / (now - sample.time)) : 0;
            if (previousState !== p.state || sample?.speed !== speed) post({action: p.state, speed});
            previousState = p.state;
            sample = {x: p.x, y: p.y, time: now, speed};
        }
        // Timed triggers use the controller's clock, initialized by its first update.
        if (pending) {
            if (window.muciDemoEnabled(pending)) cat.trigger(pending);
            pending = null;
        }
    };

    window.muciPlay = {
        configure, place, down, move, audioFocus, align, showPreview, slowWalk,
        visible(value) {
            if (!value) {
                stopWalk();window.muciPlay.cancel();
                audioFocus(false);
                cat?.setLoading(false);
            }
            setSceneVisible(!!value);
            if (value) resize();
        },
        up(x, y) { if (sceneSuspended) return; move(x, y); release(true); },
        cancel() { chase = pending = null; release(false); cat?.pointerLeave(); trail = []; },
        leave() {
            if (!dragging && press?.side === 'left') press = null;
            cat?.pointerLeave(); trail = [];
        },
        scroll(x, y, dx, dy) { if (sceneSuspended) return; resumeFollow(); chase = null; input(x, y, coat, scale, 'scroll', dx, dy); },
        trigger(action) {
            if (sceneSuspended) return;
            if (!window.muciDemoEnabled(action)) return;
            if (latest) cat.trigger(action); else pending = action;
        },
        loading(value) { if (!sceneSuspended) cat?.setLoading(value); },
        meow(volume, manual=false) { if (!sceneSuspended) window.muciMeow(volume,manual); }
    };
})();
