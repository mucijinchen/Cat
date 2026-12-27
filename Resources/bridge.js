// Only adapt Cat controls. Keep the pinned CatCursor files intact.
(() => {
    'use strict';
    // Keep the existing black coat style by default. Only the sticker border is optional.
    const draw = CatRig.draw;
    let outlineBlack = false;
    window.muciCoatOutline = coat => coat === 'black' ? outlineBlack : undefined;
    CatRig.draw = (ctx, pose, options = {}) => {
        const outline = window.muciCoatOutline(options.coat || CatRig.coat);
        if (outline !== undefined && options.outline === undefined) {
            return draw(ctx, pose, {...options, outline});
        }
        return draw(ctx, pose, options);
    };
    const T = CatController.TUNE;
    const defaults = JSON.parse(JSON.stringify(T));
    // Restore the original stripe for absent preferences, even after a reset.
    const ink = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null;
    const original = Object.fromEntries(CatColours.cat.map(id => [id, !!CatRig.COATS[id].stripe]));
    window.muciStripes = stripes => {
        for (const id of CatColours.cat) {
            const item = stripes?.[id], coat = CatRig.COATS[id];
            const on = typeof item?.on === 'boolean' ? item.on : original[id];
            coat.stripe = on ? ink(item?.ink) || coat.tabby : null;
        }
    };
    let off = new Set(), reduced = false;
    const enabled = window.muciAction = id => !off.has(id);
    // A hard shake must still be recognised when disabled. Otherwise its
    // slowing tail can be misclassified as a gentle shake.
    const read = CatController.Shake.prototype.read;
    CatController.Shake.prototype.read = function(t) {
        const r = read.call(this,t);
        if (!enabled('shake') && (r.kind === 'hard' || t-this.quietSince < T.quiet*1000)) {
            this.quietSince = t;
            r.kind = null;
        }
        if (r.kind === 'soft' && !enabled('purr')) r.kind = null;
        return r;
    };
    const demos = {
        pawLeft:'click', pawRight:'click', pawBoth:'click', stretch:'drag',
        roll:'scroll', spinFall:'shake', purr360:'purr', meow:'meow',
        sit:'rest', lieDown:'rest', sleep:'rest', wake:'rest'
    };
    // The gallery remains a complete catalogue. Only live demos are gated.
    window.muciDemoEnabled = name => !demos[name] || enabled(demos[name]);
    const atRest = state => ['sit','lieDown','sleep'].includes(state);
    function paintMark(g,coat,mark,colour,x,y,size,press) {
        if (mark === 'paw') {
            PawPrints.draw(g,CatRig.COATS[coat].animal || 'cat',coat,{x,y,size,press,ink:colour});
        } else {
            const fill = colour || PawPrints.match(coat);
            const [r,gc,b] = [1,3,5].map(n => parseInt(fill.slice(n,n+2),16));
            const rim = .3*r+.59*gc+.11*b > 148 ? '#2B2B2E' : '#F4F4F1';
            const radius = Math.max(3,Math.round(size*.225-.5))+.5;
            const disc = (a,c) => {
                g.fillStyle=c; g.beginPath(); g.arc(0,0,a,0,7); g.fill();
            };
            g.save(); g.translate(x,y); g.scale(1+.08*press,1-.16*press);
            disc(radius,rim);
            disc(radius-Math.max(1.3,radius*.3),fill);
            g.restore();
        }
    }
    // Preview a coat even when the desktop is paused or displaying a different
    // species. Render into an independent surface and cache only the last PNG.
    window.muciPaintMark = paintMark;
    let previewKey, previewPNG;
    window.muciMarkPreview = (coat,baseScale,mark,colour,dpr) => {
        if (typeof PawPrints === 'undefined' || !Object.hasOwn(CatRig.COATS,coat)
            || !['paw','dot'].includes(mark) || !Number.isFinite(dpr) || dpr <= 0
            || dpr > 8 || !Number.isFinite(baseScale)) return '';
        const base = Math.min(1.4,Math.max(.4,baseScale));
        const size = Math.max(16,25*Math.sqrt(base))*dpr;
        colour = ink(colour);
        const tag = [coat,mark,colour,size].join();
        if (tag === previewKey) return previewPNG;
        const c = document.createElement('canvas'), x = Math.ceil(size)+.5;
        c.width = c.height = 2*x;
        const y = mark === 'paw' ? x+Math.round(size*.14) : x;
        paintMark(c.getContext('2d'),coat,mark,colour,x,y,size,0);
        previewPNG = c.toDataURL('image/png');
        previewKey = tag;
        return previewPNG;
    };
    let mark = 'system', colour, layer, key, pressTime = -Infinity;
    // Renew a short lease only after a complete marker, never merely
    // because a preference is set. Native hosts restore the arrow on expiry.
    let takeover = false, pulseAt = -Infinity, cursorHidden = false;
    // WebView2 owns the bitmap, Win32 owns cursor visibility. Never
    // paint over a system cursor while waiting for the native reply.
    window.muciCursorHidden = hidden => {
        cursorHidden = hidden && takeover && pulseAt !== -Infinity;
        if (layer && !window.muciNativeMarker) layer.hidden = !cursorHidden;
    };
    function pulse(now) {
        if (!takeover || now-pulseAt < 150 || document.hidden === true) return;
        pulseAt = now;
        if (window.muciNativeMarker) muciPostStatus('cursor live');
        else window.catHost?.send('cursor',true);
    }
    function release() {
        if (pulseAt === -Infinity) return;
        pulseAt = -Infinity;
        cursorHidden = false;
        if (layer) layer.hidden = true;
        if (window.muciNativeMarker) muciPostStatus('cursor off');
        else window.catHost?.send('cursor',false);
    }
    document.addEventListener?.('visibilitychange', () => { if (document.hidden) release(); });
    window.muciPressed = t => { pressTime = t; };
    window.muciHideMark = () => {
        release();
        if (layer) layer.hidden = true;
        if (window.muciNativeMarker && key) {
            muciPostStatus('mark off');
            key = null;
        }
        pressTime = -Infinity;
    };
    // Physical backing pixels, no CSS image zoom. The marker never takes
    // pointer events. Keep the OS cursor accessible even if this page stops.
    window.muciMark = (now, p, d, targetScale) => {
        if (mark === 'system' || typeof PawPrints === 'undefined') return;
        if (!layer) {
            layer = document.createElement('canvas');
            layer.style.pointerEvents = 'none';
            document.body.append(layer);
        }
        const base = targetScale / (CatRig.ANIMALS[CatRig.animal].scale || 1);
        const size = Math.max(16,25*Math.sqrt(base))*d, m = Math.ceil(size);
        const press = Math.max(0,1-Math.max(0,now-pressTime)/120);
        const tag = [CatRig.coat,mark,colour,size,d,press].join();
        if (key !== tag) {
            layer.width = layer.height = 2*m+1;
            layer.style.width = layer.style.height = layer.width/d+'px';
            const g = layer.getContext('2d'), x = m+.5;
            paintMark(g,CatRig.coat,mark,colour,x,x,size,press);
            // On macOS the live web surface is translated and may be
            // replaced by a spin. Keep the marker on a separate layer.
            if (window.muciNativeMarker) {
                const png = layer.toDataURL('image/png');
                muciPostStatus('mark '+d+' '+png.slice(png.indexOf(',')+1));
            }
            key = tag;
        }
        if (window.muciNativeMarker) { layer.hidden = true; pulse(now); return; }
        const left = (Math.round(p.hotspot.x*d)-m)/d;
        const top = (Math.round(p.hotspot.y*d)-m)/d;
        layer.style.transform = 'translate3d('+left+'px,'+top+'px,0)';
        layer.hidden = takeover && !cursorHidden;
        pulse(now);
    };
    const create = CatController.create;
    CatController.create = options => {
        const controller = create({...options, reducedMotion: reduced});
        const update = controller.update;
        controller.update = (dt,t) => {
            const p = update(dt,t);
            // Loading completion can sit the animal down outside the timer.
            if (!enabled('rest') && atRest(p.state)) controller.trigger('idle');
            return p;
        };
        return controller;
    };
    window.muciSettings = options => {
        outlineBlack = options.outlineBlack === true;
        const {rest = 1, speed = 1, distance = 9, chase = false, sensitivity = 1, petting = true} = options;
        const wasAutomatic = enabled('meow');
        off = new Set(Array.isArray(options.off) ? options.off : []);
        if (wasAutomatic && !enabled('meow')) sound.cancelAutomaticVoice();
        if (!petting) off.add('purr');
        if (!enabled('drag') && !held) {
            pendingGrip = false;
            cat?.drop();
        }
        // Clear an existing rest pose once in update(), after advancing its
        // final frame. A second, early trigger changes the transition pose.
        window.muciStripes(options.stripes);
        mark = ['paw','dot'].includes(options.mark) ? options.mark : 'system';
        takeover = options.replaceArrow === true && mark !== 'system' && !options.test && !!window.muciDesktop;
        if (!takeover) release();
        colour = ink(options.ink?.[mark]);
        if (mark === 'system') window.muciHideMark();
        sound.set(!!options.audio,options.volume,!!options.test);
        reduced = !!options.reduced;
        if (cat) cat.setReducedMotion(reduced);
        T.sitAfter = enabled('rest') ? defaults.sitAfter * rest : Infinity;
        T.sleepAfter = enabled('rest') ? defaults.sleepAfter * rest : Infinity;
        // Towing distance is the additional gap while the pointer is moving.
        // Keep the true mouse hotspot for taps and the rig's original reach.
        const lag = (chase ? 2.3 : 1) * (distance + 16) / 25;
        T.tow = defaults.tow * lag / speed;
        T.towMax = defaults.towMax + (distance - 9) + (chase ? 30 : 0);
        T.back = defaults.back * speed;
        T.backLag = defaults.backLag / speed;
        T.hard.speed = defaults.hard.speed / sensitivity;
        T.hard.len = defaults.hard.len / sensitivity;
        T.soft.lenMin = defaults.soft.lenMin / sensitivity;
        T.soft.speedMin = defaults.soft.speedMin / sensitivity;
    };
    window.onerror = message => muciPostStatus('error:' + message);
})();
