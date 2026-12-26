// AppKit owns the virtual desktop. CatCursor's input(), tick() and canvases
// own the cat and yarn. This page adds only the lab controls and annotations.
(() => {
    'use strict';
    const renderBall = drawYarn;
    const post = data => muciPostStatus('play ' + JSON.stringify(data));
    const pads = ['legFL', 'legFR', 'legBL', 'legBR'];
    const strikes = {pawLeft: ['legFL'], pawRight: ['legFR'], pawBoth: pads.slice(0, 2),
                     stretch: pads.slice(0, 2)};
    let coat, scale, guides, debug, press, strike, dragging, chase, latest, pending;
    let previousState, sample, previousBall, previousFeet, reportBelow = false;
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

    function resize() {
        // Minimized and detached WebViews can briefly report zero size.
        // Feeding that into bounds() permanently moves the toy to a corner.
        if (innerWidth <= 0 || innerHeight <= 0) return;
        syncPointerBounds();
        yarn?.bounds(0, innerWidth, 0, innerHeight, scale, false);
        previousBall = null;
        syncGuidePixels();
        if (overlay && !guides && !debug) ink.clearRect(0,0,innerWidth,innerHeight);
    }
    window.addEventListener('resize', resize);

    function configure(color, size, layers, settings) {
        coat = color;
        scale = size;
        guides = layers;
        debug = !guides && settings.debug;
        settingsCache=settings;
        muciSettings({...settings,audio:settings.audio && audible});
        if (pending && !window.muciDemoEnabled(pending)) pending = null;
        if (press?.side === 'left' && !window.muciAction('drag')) release(false);
        const old = CatRig.animal;
        CatRig.coat = coat;
        CatClips.animal = CatRig.animal;
        if(cat && old !== CatRig.animal) place(lastMove.x,lastMove.y,true);
        // No pointer event is guaranteed after a slider update. Refresh the
        // body scale, canvas allocation and marker together on this frame.
        if (cat) applyImmediateScale(scaleGoal = scale);
        if ((guides || debug) && !overlay) {
            overlay = document.createElement('canvas');
            document.body.append(overlay);
            ink = overlay.getContext('2d');
        }
        if (!guides?.path) trail = [];
        previousFeet = null;
        resize();
    }

    // Keep the toy between demonstrations, except when resetting the desktop.
    function place(x, y, resetToy = false) {
        // A new demonstration can replace the active pointer before pointerup.
        // Release a carried toy without throwing it into the next scene.
        if (held && yarn) releaseYarn(performance.now(),true);
        const toy = !resetToy && yarn;
        if (cat) stopCat();
        latest = pending = press = strike = chase = null;
        sample = previousState = previousBall = previousFeet = null;
        dragging = reportBelow = false;
        trail = [];
        input(x, y, coat, scale);
        cat.on('hit', point => { strike = point; });
        if (!guides) {
            yarn = toy || createYarn();
            yarn.bounds(0, innerWidth, 0, innerHeight, scale, !toy);
            if (!toy) {
                const center = yarn.center();
                const dx = innerWidth * .676 - center.x;
                const dz = (innerHeight * .70 - center.y) / sin;
                for (const p of [yarn.b, ...yarn.b.tail]) {
                    p.x += dx;
                    p.z += dz;
                }
            }
        }
    }

    function down(x, y, side) {
        if (sceneSuspended) return;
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
        if (sceneSuspended) return;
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
        if (guides?.joints) feet = window.muciJoints(ink, p.pose, options);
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
        const below = p.y < innerHeight * (reportBelow ? .46 : .32);
        const code = lift.join(',');
        if (previousFeet?.code !== code || reportBelow !== below) post({lift, below});
        previousFeet = {time: now, code};
        reportBelow = below;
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
            followBall(p, now);
        }
        if (guides || debug) annotate(p, now);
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
        configure, place, down, move, audioFocus,
        visible(value) {
            if (!value) {
                window.muciPlay.cancel();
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
        scroll(x, y, dx, dy) { if (sceneSuspended) return; chase = null; input(x, y, coat, scale, 'scroll', dx, dy); },
        trigger(action) {
            if (sceneSuspended) return;
            if (!window.muciDemoEnabled(action)) return;
            if (latest) cat.trigger(action); else pending = action;
        },
        loading(value) { if (!sceneSuspended) cat?.setLoading(value); },
        meow(volume, manual=false) { if (!sceneSuspended) window.muciMeow(volume,manual); }
    };
})();
