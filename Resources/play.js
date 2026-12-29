// AppKit owns the virtual desktop. CatCursor's input(), tick() and canvases
// own the cat and yarn. This page adds only the lab controls and annotations.
(() => {
    'use strict';
    const renderBall = drawYarn;
    const post = data => muciPostStatus('play ' + JSON.stringify(data));
    const pads = ['legFL', 'legFR', 'legBL', 'legBR'];
    const strikes = {pawLeft: ['legFL'], pawRight: ['legFR'], pawBoth: pads.slice(0, 2),
                     stretch: pads.slice(0, 2)};
    let coat, scale, configuredSize, guides, debug, press, strike, dragging, chase, latest, pending;
    let previousState, sample, previousBall, previousFeet;
    let ballInFront;
    let preview, started=0;
    // Only an attached Mac trial canvas opts in. The existing renderer
    // still advances motion, sound, markers and yarn by elapsed time.
    let connected=false, rate=0, stateKey, activeUntil=0, guardTimer=null;
    let fallback=false, sourceHz=0, backupCount=0;
    function request(hz) {
        if (rate === hz) return;
        if (guardTimer!==null) clearTimeout(guardTimer);
        guardTimer=null;
        rate = hz;
        muciPostStatus('cadence '+hz);
    }
    function excite() {
        if (!connected || sceneSuspended) return;
        activeUntil=performance.now()+375;
        if (rate==='motion') return;
        request('motion');
        // Consume all the input that arrived together before drawing the
        // first new pose. Do not wait out a 66.7 ms sleep interval.
        queueMicrotask(pulse);
    }
    function pulse(hz) {
        if(hz>0)sourceHz=hz;
        if (!connected || sceneSuspended || !cat) return;
        const now=performance.now();
        fallback=false;
        cancelAnimationFrame(frame);
        if (last!=null && now-last<Math.min(5,600/(sourceHz||60))) { armGuard(); return; }
        tick(now);
    }
    // Keep only one fallback pending. A stalled native source can return
    // to WebKit RAF until the next valid display pulse takes over.
    function guardClock() {
        guardTimer=null;
        if (!connected || sceneSuspended || !cat) return;
        // Only an active high-refresh source gets a short deadline. The
        // generation is the last pose itself: a native tick always cancels
        // this callback before arming its successor.
        if(rate==='motion' && sourceHz>=90 && last!=null) {
            const now=performance.now();
            if(now-last>=1000/sourceHz+Math.min(1,120/sourceHz)){
                backupCount++;
                cancelAnimationFrame(frame);
                tick(now);
            } else armGuard();
            return;
        }
        if (last!=null && performance.now()-last>Math.max(36,2000/(rate==='motion' ? (sourceHz||60) : rate))) {
            cancelAnimationFrame(frame);
            fallback=true;
            frame=requestAnimationFrame(tick);
        }
        armGuard();
    }
    function armGuard(){
        if (rate==='motion' && sourceHz>=90 && last!=null) {
            if(guardTimer!==null)clearTimeout(guardTimer);
            const delay=Math.max(1,last+1000/sourceHz+Math.min(2.3,276/sourceHz)-performance.now());
            guardTimer=setTimeout(guardClock,delay);
        } else if (guardTimer===null) guardTimer=setTimeout(guardClock,rate==='motion' ? 48 : 240);
    }
    function schedule(now,state) {
        if (!connected || sceneSuspended) return false;
        if (stateKey!==state) {
            stateKey=state;
            // Keep entrance and exit transitions at full cadence.
            activeUntil=Math.max(activeUntil,now+420);
        }
        const movingToy = yarn && Math.hypot(yarn.b.vx,yarn.b.vy,yarn.b.vz)>2;
        // lieDown is a full motion clip. Don't downshift mid-descent. Once
        // asleep the native layer advances the rising marks on its own.
        const sleeping = state==='sleep' && (!studio || nativeOutput || preview?.action>=0);
        const resting = state==='idle' || state==='sit' || sleeping;
        const active = !resting || now<activeUntil || press || held || dragging || chase!=null ||
            pending || movingToy || (preview?.playing && preview.action>=0);
        request(active ? 'motion' : state==='sleep' ? 15 : 30);
        armGuard();
        // Let the ordinary renderer renew the chain during a display-link
        // outage. The first new pulse cancels that exact pending RAF.
        return !(fallback && rate==='motion');
    }
    function showPreview(clock) {
        excite();
        preview=clock;
        started=performance.now();
        syncOverlay();
    }
    function syncOverlay() {
        if (nativeOutput) {
            if (overlay) overlay.hidden=true;
            return;
        }
        if (overlay) overlay.hidden=false;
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
    let trail = [], overlay, ink, nativeOutput=false, trailID=1;
    function clearTrail(){trail=[];trailID++}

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
        // This camera belongs only to the local playground. Keep enough
        // room for the widest spins at the smallest supported window size.
        // Scale the ball and the pet together so hit testing stays exact.
        if (!guides && !studio) return configuredSize;
        if (studio) return configuredSize<=0.64 ? configuredSize*2 :
            1.28+0.42*(configuredSize-0.64);
        return Math.min(configuredSize * 2.5, innerWidth / 360, innerHeight / 250, 2.1);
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

    // Until the user's first interaction, lay out the resting scene relative
    // to the mat. Never restart a pose, change the playhead, or move a held toy.
    let studio=false, arranged=false;
    function centerToy(){
        if(!yarn || held) return;
        const center=yarn.center();
        const dx = (studio ? innerWidth*.5 + Math.min(innerWidth*.26,innerHeight*.38) :
            innerWidth*.676) - center.x;
        // The playback bar ends 101 pt above the bottom. Leave room
        // for the toy's outline and loose thread in compact windows.
        const y = studio ? Math.min(innerHeight*.7,innerHeight-122-yarn.b.r) : innerHeight*.7;
        const dz = (y - center.y) / sin;
        for(const part of [yarn.b,...yarn.b.tail]){part.x+=dx;part.z+=dz}
    }
    function resize(event) {
        // Minimized and detached WebViews can briefly report zero size.
        // Feeding that into bounds() permanently moves the toy to a corner.
        if (innerWidth <= 0 || innerHeight <= 0) return;
        syncPointerBounds();
        const nextScale = sceneScale();
        if (guides && !studio && scale !== nextScale) {
            scale = nextScale;
            if (cat) applyImmediateScale(scaleGoal = scale);
        }
        if (event) { clearTrail(); excite(); }
        yarn?.bounds(0, innerWidth, 0, innerHeight, scale, false);
        if (event) {
            if(arranged) centerToy();
            fitToy();
        }
        previousBall = null;
        syncOverlay();
    }
    window.addEventListener('resize', resize);

    // The desktop rig scales about its input hotspot. In the playground
    // this is a stale pointer, often several dozen pixels from a sleeping
    // pet. Anchor the rendered feet until the next real interaction. Keep
    // controller coordinates, physics, gesture history and yarn untouched.
    let anchor, offset, resumeAt;
    function alignBody(p) {
        if (studio && (arranged || (preview?.action>=0 && !held && !press)))
            anchor={x:innerWidth*.5,y:innerHeight*.605};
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
    function align(p) {
        alignBody(p);
        if (studio || !guides) {
            if (preview?.action>=0 && !held && !press) {
                const elapsed=preview.elapsed+(preview.playing?(performance.now()-started)*preview.rate/1000:0);
                p.pose=window.muciGalleryPose(preview.action,preview,elapsed);
                // Report the displayed pose, without feeding it back into
                // the independent sound, gesture or rest controller.
                p.displayAction=CatClips.names[preview.action];
            }
            if (preview?.action>=0) {
                // Fit the *pose* between the top and the transport without
                // changing the user size, the live rig or the yarn hit box.
                const top = preview.action===14 ? 153:119;
                // Keep the same margins with the details strip hidden or shown.
                const above=studio?38:0;
                if (studio) p.scale=Math.min(p.scale,(innerHeight-107-above)/(top+46));
                const margin=Math.min(innerWidth/2,108*p.scale);
                p.x=Math.max(margin,Math.min(innerWidth-margin,p.x));
                p.y=Math.max(above+top*p.scale,Math.min(innerHeight-(studio ? 107:0)-46*p.scale,p.y));
            } else if(studio) {
                // Keep the head clear of the upper edge and the paws on the
                // playable surface. Preserve real input and shift a held toy
                // with its paws. Never send a synthetic pointer event.
                const edge=Math.min(innerWidth/2,68*p.scale);
                const x=Math.max(edge,Math.min(innerWidth-edge,p.x));
                const y=Math.max(105*p.scale,Math.min(innerHeight-38*p.scale,p.y));
                if(p.grip) p.grip={...p.grip,x:p.grip.x+x-p.x,y:p.grip.y+y-p.y};
                p.x=x;p.y=y;
            }
            return;
        }
        const dx = sideRoom * p.scale;
        p.x = Math.max(dx, Math.min(innerWidth - dx, p.x));
        p.y = Math.max(topRoom * p.scale, Math.min(innerHeight - 36 - footRoom * p.scale, p.y));
    }
    function resumeFollow() {
        arranged=false;
        anchor = null;
        if (offset && resumeAt == null) resumeAt = performance.now();
    }
    // Toggling annotations is not a settings change. Never reset the pet,
    // rescale the stage, allocate another toy or change the clip start time.
    function setGuides(layers) {
        guides=layers;
        debug=!guides && settingsCache?.debug;
        if(!guides?.path)clearTrail();
        previousFeet=null;
        sample=null;
        syncOverlay();
        excite();
    }
    function configure(color, size, layers, settings, homeLayout=false) {
        studio=homeLayout;
        excite();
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
        const pin = latest && !held && !press && !dragging && chase == null &&
            !latest.grip && (changePet || scale !== scaleNow )
            ? {x:latest.x,y:latest.y} : null;
        if (changePet) place(lastMove.x,lastMove.y,true,arranged);
        if (pin) anchor = pin;
        // No pointer event is guaranteed after a slider update. Refresh the
        // body scale, canvas allocation and marker together on this frame.
        if (cat) applyImmediateScale(scaleGoal = scale);
        if (!guides?.path) clearTrail();
        previousFeet = null;
        resize();
    }

    // Keep the toy between demonstrations, except when resetting the desktop.
    function place(x, y, resetToy = false, home=resetToy) {
        arranged = studio && home;
        excite();
        // A new demonstration can replace the active pointer before pointerup.
        // Release a carried toy without throwing it into the next scene.
        if (held && yarn) releaseYarn(performance.now(),true);
        const toy = !resetToy && yarn;
        if (cat) stopCat();
        anchor = offset = resumeAt = null;
        latest = pending = press = strike = chase = null;
        sample = previousState = previousBall = previousFeet = null;
        ballInFront = undefined;
        dragging = false;
        clearTrail();
        input(x, y, coat, scale);
        cat.on('hit', point => { strike = point; });
        // Prepare one still for the hidden guide tab. Its animation clock
        // and sound stay off until the tab is shown.
        if (guides && !studio && sceneSuspended && !reported && innerWidth>0 && innerHeight>0) {
            setSceneVisible(true);
            cancelAnimationFrame(frame);
            try { tick(performance.now()); }
            finally {
                setSceneVisible(false);
                previousFeet=previousState=sample=null;
            }
        }
        if (studio || !guides) {
            yarn = toy || createYarn();
            yarn.bounds(0, innerWidth, 0, innerHeight, scale, !toy);
            if (!toy) { centerToy(); fitToy(); }
        }
    }

    function down(x, y, side) {
        excite();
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
        excite();
        if (sceneSuspended) return;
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
    // Draw joints using the exact rig returned for this sprite. Keeping the
    // skeleton and coat in one bitmap avoids a 60 Hz overlay trailing the pet.
    function paintJoints(context,p,rig) {
        if (!studio || !(guides?.joints || preview?.joints)) return;
        context.save();
        try {
            context.translate(-p.originX,-p.originY);
            p.contacts=window.muciJoints(context,p.pose,
                {x:p.x,y:p.y,scale:p.scale,contacts:true,rig});
        } finally { context.restore(); }
    }
    function annotate(p, now) {
        const target = p.hotspot;
        if (!nativeOutput) {
            syncGuidePixels();
            ink.clearRect(0, 0, innerWidth, innerHeight);
        }
        if (guides?.path && !nativeOutput) {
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
        let feet=p.contacts;
        if (!feet && (guides?.joints || preview?.joints)) feet = window.muciJoints(ink, p.pose, options);
        const active = strikes[p.displayAction || p.state];
        const mark=guides?.targets || debug;
        const hit=active && !p.displayAction && p.state!=='stretch' && strike ? strike : target;
        if(mark && active && !feet)feet=window.muciFeet(p.pose,options);
        if(nativeOutput) {
            // A few points per frame replace a second display-sized bitmap.
            // AppKit composites the trajectory and crosshairs with this pose.
            if (mark || guides?.path) {
                const kind=!mark ? 0 : active || debug ? 2 : 1;
                const points=[guides?.path ? trailID : 0,p.x,p.y,target.x,target.y,kind,hit.x,hit.y];
                if(mark && active) for(const key of active)points.push(feet[key].x,feet[key].y);
                p.marks=points;
            }
        } else if(mark) {
            if(active || debug) {
                cross(hit,'#e83f44',false);
                if(active)for (const key of active) cross(feet[key], '#109852', true);
            } else {
                ink.beginPath();
                ink.arc(target.x, target.y, 7, 0, Math.PI * 2);
                ink.lineWidth = 1.5;
                ink.strokeStyle = '#ec872e';
                ink.stroke();
            }
        }
        if (!guides?.joints || guides.details===false || now - (previousFeet?.time ?? -Infinity) < 100) return;
        const lift = pads.map(key => feet[key].grounded ? -1 : Math.round(feet[key].lift * 10));
        const code = lift.join(',');
        if (previousFeet?.code !== code) post({lift});
        previousFeet = {time: now, code};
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
        const visibleAction=p.displayAction || p.state;
        if (!sample || visibleAction !== previousState || (guides && guides.details!==false && now - sample.time >= 100)) {
            const speed = sample && !p.displayAction && now > sample.time
                ? Math.round(Math.hypot(p.x - sample.x, p.y - sample.y) * 1000 / (now - sample.time)) : 0;
            if (previousState !== visibleAction || sample?.speed !== speed) post({action: visibleAction, speed});
            previousState = visibleAction;
            sample = {x: p.x, y: p.y, time: now, speed};
        }
        // Timed triggers use the controller's clock, initialized by its first update.
        if (pending) {
            if (window.muciDemoEnabled(pending)) cat.trigger(pending);
            pending = null;
        }
    };

    let seenPose;
    // Transfer the actual rig bitmap, keeping fractional positioning exactly
    // as layoutBitmap does. Exclude transparent margins around the toy.
    function nativeFrame(hz) {
        pulse(hz);
        if (!connected || sceneSuspended || !latest || !canvas.width || !canvas.height) return null;
        if (last===seenPose) return null;
        seenPose=last;
        const packet=muciSpritePacket(canvasX,canvasY,ballInFront);
        if(latest.marks || latest.nap)packet.push(latest.marks || []);
        if(latest.nap)packet.push(latest.nap);
        // The selected thumbnail shares this exact native bitmap. The root
        // can move within a cropped bitmap, so send its anchor in CSS points.
        if (preview?.playing && latest.displayAction && preview.action>=0) {
            while(packet.length<10)packet.push([]);
            packet.push([preview.action,latest.x-packet[1],latest.y-packet[2],latest.scale]);
        }
        return packet;
    }
    function nativeVisible(active) {
        canvas.style.visibility=ballCanvas.style.visibility=active?'hidden':'';
        nativeOutput=active && studio;
        syncOverlay();
        if(!active)seenPose=undefined;
    }
    // CatRig selects mesh subdivisions from getTransform() separately from
    // Canvas rasterization. Its >3 print mesh is very expensive to rebuild
    // on each display tick. Use a fixed live mesh on enlarged pets, never
    // change the backing store, device transform or geometry on motion.
    let meshContext, meshScale;
    function drawingContext(ctx,scale) {
        if (!studio || !window.localSpriteOutput || scale*devicePixelRatio<=3) return ctx;
        meshScale=2.99/scale;
        if (!meshContext) {
            const methods=new Map();
            const tessellation=()=>({a:meshScale,b:0});
            meshContext=new Proxy(ctx,{
                get(c,key){
                    if(key==='getTransform')return tessellation;
                    const value=c[key];
                    if(typeof value!=='function')return value;
                    if(!methods.has(key))methods.set(key,value.bind(c));
                    return methods.get(key);
                },
                set(c,key,value){c[key]=value;return true}
            });
        }
        return meshContext;
    }
    window.muciPlay = {
        nativeFrame,nativeVisible,paintJoints,setGuides,drawingContext,
        // Scrubbed and paused previews always use their own precise clip time.
        usesSleepLayer(p) {
            return connected && !sceneSuspended && nativeOutput && !p.displayAction &&
                (p.state==='sleep' || p.state==='lieDown' || p.state==='wake') && p.pose.fx?.zzz>.01;
        },
        arrangePet(){arranged=studio; excite()},
        get showingGuides(){return !!guides},
        configure, place, down, move, audioFocus, align, showPreview,
        schedule, pulse, get backupCount(){return backupCount;},
        visible(value, useDisplayClock=false) {
            if (guardTimer!==null) clearTimeout(guardTimer);
            guardTimer=null;
            fallback=false;
            sourceHz=0;
            connected=!!value && useDisplayClock;
            rate=0;
            stateKey=null;
            if (!value) {
                window.muciPlay.cancel();
                audioFocus(false);
                cat?.setLoading(false);
            }
            const firstReveal = value && sceneSuspended && cat && !reported;
            setSceneVisible(!!value);
            if (value) { resize(); excite(); }
            // The standby tab owns a prepared rig but has no live frame yet.
            // Paint its first pose now and let tick schedule subsequent poses.
            if (firstReveal) {
                cancelAnimationFrame(frame);
                tick(performance.now());
            }
        },
        up(x, y) { if (sceneSuspended) return; move(x, y); release(true); },
        cancel() { chase = pending = null; release(false); cat?.pointerLeave(); clearTrail(); },
        leave() {
            if (!dragging && press?.side === 'left') press = null;
            cat?.pointerLeave(); clearTrail();
        },
        scroll(x, y, dx, dy) { if (sceneSuspended) return; excite(); resumeFollow(); chase = null; input(x, y, coat, scale, 'scroll', dx, dy); },
        trigger(action) {
            if (sceneSuspended) return;
            if (!window.muciDemoEnabled(action)) return;
            excite();
            if (latest) cat.trigger(action); else pending = action;
        },
        loading(value) { if (!sceneSuspended) { excite(); cat?.setLoading(value); } },
        meow(volume, manual=false) { if (!sceneSuspended) { excite(); window.muciMeow(volume,manual); } }
    };
})();
