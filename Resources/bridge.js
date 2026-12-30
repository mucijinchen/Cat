// Only adapt Cat controls. Keep the pinned CatCursor files intact.
(() => {
    'use strict';
    // The live view and the Mac preview worker use the same markings. The
    // shorthair painter assumes a 12-link tail, which spiders and long-haired
    // cats don't have. Keep the two native tabby painters and use the rig's
    // depth-clipped bands on the other animals, before eyes and effects.
    const field = c => c.animal === 'mainecoon' ? 'band' :
        !c.animal || c.animal === 'cat' ? 'stripe' : 'markings';
    const coats = CatRig.COATS;
    const keys = Object.values(CatColours).flat();
    const original = Object.fromEntries(keys.map(id => [id, coats[id][field(coats[id])]]));
    globalThis.muciCoatStripe = id => coats[id][field(coats[id])] || null;
    globalThis.muciSetStripe = (id, colour) => { coats[id][field(coats[id])] = colour };
    for (const [name, spec] of Object.entries(CatRig.ANIMALS)) {
        if (name === 'cat' || name === 'mainecoon') continue;
        const paint = spec.paint;
        spec.paint = function(ctx, sk, pose, api, info) {
            paint?.call(this,ctx,sk,pose,api,info);
            if (!info.coat.markings) return;
            const {add,sub,nrm,dot,cross,mix,band,hp,spine,back} = api;
            const samples = info.hi ? 18 : 10;
            ctx.save();
            ctx.fillStyle = info.coat.markings;
            ctx.beginPath();
            // Three tapered strokes follow the crown, including head turns.
            const [rx,ry,rz] = spec.dim.skull;
            const axes = sk.headAxes, side = nrm(axes.x);
            for (const k of [-1,0,1]) {
                const a = k*.34, x = Math.sin(a), r = Math.cos(a);
                band(ctx, u => {
                    const theta = (k ? .83 : .64) + (u+1)*.96;
                    const y = r*Math.sin(theta), z = r*Math.cos(theta);
                    const normal = add(add(api.V(0,0,0),side,x/rx),axes.y,y/ry);
                    return {p:hp(sk,x*rx,y*ry,z*rz),n:nrm(add(normal,axes.z,z/rz)),t:side};
                }, k ? 1.55 : 1.95, samples, 2.4);
            }
            function belt(center,axis,radius) {
                const up = back(sk);
                const top = nrm(add(up,axis,-dot(up,axis)));
                const across = cross(axis,top);
                band(ctx, u => {
                    const a = u*1.92;
                    const n = add(add(api.V(0,0,0),top,Math.cos(a)),across,Math.sin(a));
                    return {p:add(center,n,radius),n,t:axis};
                }, 1.85, samples, 4);
            }
            if (sk.spider) {
                const balls=sk.spider.ab;
                const axis=nrm(sub(balls.at(-1).p,balls[0].p));
                for (const {p,r} of balls.slice(1)) belt(p,axis,r);
            } else {
                const radius=key=>mix(...spec.body[key],api.up(sk));
                for (const t of [.1,.36,.62,.85]) {
                    const axis=nrm(sub(spine(sk,t+.04),spine(sk,t-.04)));
                    const r=mix(mix(radius('pelvis'),radius('mid'),t),mix(radius('mid'),radius('chest'),t),t);
                    belt(spine(sk,t),axis,r);
                }
            }
            ctx.fill();
            ctx.restore();
        };
    }
    // Resolve the three small desktop Zs directly at device-pixel centres.
    // Match the live rig's original anchors, tilt, stroke widths, order and
    // phase, including overlaps. This also covers the Mac canvas fallback.
    let markCanvas, markPen, markPixels;
    function prepareMark(edge) {
        if(markCanvas && markPixels && markCanvas.width>=edge) return true;
        if(typeof document!=='object') return false;
        markCanvas=document.createElement('canvas');
        markCanvas.width=markCanvas.height=Math.ceil(edge/16)*16;
        markPen=markCanvas.getContext('2d');
        if (!markPen || !markPen.createImageData || !markPen.putImageData) return false;
        markPixels=markPen.createImageData(markCanvas.width,markCanvas.height);
        return !!markPixels;
    }
    function desktopMarks(g,sk,fx,opts,dpr) {
        const head=CatRig.project(sk.head), fade=u=>{
            u=Math.max(0,Math.min(1,u));
            return u*u*(3-2*u);
        };
        const d=opts.scale*dpr, extent=Math.min(1.05,Math.max(.75,.55+.39*d));
        const phase=((fx.phase||0)%1+1)%1;
        const data=markPixels.data, stride=markCanvas.width;
        for(let i=0;i<3;i++) {
            const t=(phase+i/3)%1;
            const a=fade(t/.18)*fade((1-t)/.28)*fx.zzz;
            if (a<.02) continue;
            const s=(2.4+3*t)*d, r=(1.5+.7*t)*d/2, outer=r+1.3*d;
            const angle=-.14+.1*Math.sin(6*t), co=Math.cos(angle), sn=Math.sin(angle);
            const cx=opts.x*dpr+(head.x+17+17*t+2.2*Math.sin(7*t))*d;
            const cy=opts.y*dpr+(head.y-20-30*t)*d;
            const reach=1.3*s+outer+extent;
            const left=Math.floor(cx-reach),top=Math.floor(cy-reach);
            const width=Math.ceil(cx+reach)-left,height=Math.ceil(cy+reach)-top;
            for(let j=0;j<height;j++) {
                const dy=top+j+.5-cy;
                let k=j*stride*4;
                for(let x=0;x<width;x++,k+=4) {
                    const dx=left+x+.5-cx, u=dx*co+dy*sn, v=dy*co-dx*sn;
                    const along=Math.max(-s,Math.min(s,(.8*u-v)/1.64));
                    const ex=Math.max(0,Math.abs(u)-.8*s),ey=Math.abs(v)-s;
                    const ax=u-.8*along,ay=v+along;
                    const distance=Math.sqrt(Math.min(ex*ex+ey*ey,ax*ax+ay*ay));
                    const ink=a*fade(.5+(r-distance)*.5/extent);
                    const halo=a*fade(.5+(outer-distance)*.5/extent)*(1-ink);
                    const alpha=ink+halo;
                    data[k+3]=255*alpha;
                    if(alpha>0) {
                        data[k]=data[k+1]=(58*ink+246*halo)/alpha;
                        data[k+2]=(58*ink+243*halo)/alpha;
                    }
                }
            }
            markPen.putImageData(markPixels,0,0,0,0,width,height);
            g.drawImage(markCanvas,0,0,width,height,left,top,width,height);
        }
    }
    // The desktop, predicted spin frames and gallery cards draw the same
    // rig. Keep a small private surface for 2 x 2 coverage, then resolve at
    // *exactly* the original device dimensions. The visible canvas, camera,
    // timing, pointer hotspot and returned skeleton all stay in native units.
    let sampleLayer, samplePen, meshDensity;
    function prepareSamples(w,h) {
        if (!sampleLayer) {
            const sheet = typeof document === 'object' ?
                document.createElement('canvas') : new OffscreenCanvas(w,h);
            const pen = sheet.getContext('2d',{willReadFrequently:!!globalThis.muciNativeMotion});
            if (!pen) return false;
            // The rig uses getTransform() to choose mesh density and line
            // widths. Do not switch to the print mesh or change thin strokes.
            const methods=new Map();
            const density=()=>({a:meshDensity,b:0});
            samplePen=new Proxy(pen,{
                get(c,key) {
                    if (key==='getTransform') return density;
                    const value=c[key];
                    if (typeof value!=='function') return value;
                    if (!methods.has(key)) methods.set(key,value.bind(c));
                    return methods.get(key);
                },
                set(c,key,value){ c[key]=value; return true }
            });
            sampleLayer=sheet;
        }
        if (sampleLayer.width!==w) sampleLayer.width=w;
        if (sampleLayer.height!==h) sampleLayer.height=h;
        return true;
    }
    globalThis.muciDrawCoverage = (target,pose,opts,d) => {
        const w=target.canvas?.width,h=target.canvas?.height;
        // Keep an original-density fallback for unavailable buffers and
        // very large displays. Never allocate a second full desktop.
        if (!(w && h && d>0) || w*h>1600000 || typeof target.drawImage!=='function')
            return CatRig.draw(target,pose,opts);
        try {
            if (!prepareSamples(w*2,h*2)) return CatRig.draw(target,pose,opts);
        } catch {
            sampleLayer=samplePen=null;
            return CatRig.draw(target,pose,opts);
        }
        meshDensity=d;
        samplePen.setTransform(1,0,0,1,0,0);
        samplePen.clearRect(0,0,2*w,2*h);
        samplePen.setTransform(2*d,0,0,2*d,0,0);
        // Bound a 5.4-unit glyph at any rotation plus its outer halo.
        const marks=globalThis.muciDesktop && pose.fx?.zzz>.01 &&
            prepareMark(Math.ceil(19*opts.scale*d+5));
        const body=marks ? {...pose,fx:{...pose.fx,zzz:0}} : pose;
        const sk=CatRig.draw(samplePen,body,opts);
        target.save();
        try {
            target.setTransform(1,0,0,1,0,0);
            target.imageSmoothingEnabled=true;
            // With exact 2:1 scaling bilinear sampling averages the four
            // premultiplied subpixels, without blurring adjacent texels.
            target.imageSmoothingQuality='low';
            target.drawImage(sampleLayer,0,0,w,h);
            if (marks && sk?.head) desktopMarks(target,sk,pose.fx,opts,d);
        } finally { target.restore() }
        return sk;
    };

    if (typeof window === 'undefined') return; // Worker only needs the painters.

    const draw = CatRig.draw;
    let outlineBlack = false, styles;
    window.muciCoatOutline = id => id === 'black' ? outlineBlack : styles?.[id]?.outline !== false;
    CatRig.draw = (ctx, pose, options = {}) => {
        if (options.outline === undefined) {
            const outline = window.muciCoatOutline(options.coat || CatRig.coat);
            if (!outline || (options.coat || CatRig.coat) === 'black') return draw(ctx, pose, {...options,outline});
        }
        return draw(ctx, pose, options);
    };
    const T = CatController.TUNE;
    const defaults = JSON.parse(JSON.stringify(T));
    const ink = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null;
    window.muciStripes = stripes => {
        const previous = styles;
        styles = stripes;
        for (const id of keys) {
            const item = stripes?.[id], coat = coats[id];
            const on = typeof item?.on === 'boolean' ? item.on : !!original[id];
            muciSetStripe(id,on ? ink(item?.ink) || original[id] || coat.tabby || coat.rim : null);
        }
        return previous;
    };
    let off = new Set(), reduced = false, fullRoll = false;
    // Only the user's scroll gesture opts in to continuous rotation. Keep
    // the OS motion preference for gait, automatic actions and transitions.
    const calmFor = c => reduced && !(fullRoll && c.state === 'roll');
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
        // The controller holds the pet at the midpoint after two strokes,
        // even before it knows the gesture. Wide strokes exceed the gentle petting range.
        // Suppress only that provisional hold, keeping the stroke history
        // and every confirmed gesture (including the fourth hard stroke).
        if (r.n >= 2 && !r.kind && r.len > T.soft.lenMax) r.n = 0;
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
            if (window.muciPlay) layer.style.zIndex = '3';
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
            // The controller blends only on a change of mode. Set the
            // effective mode as the roll starts and restore it on exit.
            if (reduced && fullRoll) controller.setReducedMotion(calmFor(controller));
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
        fullRoll = options.fullRoll === true;
        if (cat) cat.setReducedMotion(calmFor(cat));
        T.sitAfter = enabled('rest') ? defaults.sitAfter * rest : Infinity;
        T.sleepAfter = enabled('rest') ? defaults.sleepAfter * rest : Infinity;
        // Towing distance is the additional gap while the pointer is moving.
        // Keep the true mouse hotspot for taps and the rig's original reach.
        const lag = (chase ? 2.3 : 1) * (distance + 16) / 25;
        // A close desktop pet has only a small extra leash. Keep the rig's
        // reach, the chase preset, and the raw gesture samples unchanged.
        const close = window.muciDesktop && !chase;
        window.muciCloseFollow = close;
        T.tow = (close ? .008 : defaults.tow) * lag / speed;
        T.towMax = close ? 8 * lag : defaults.towMax + (distance - 9) + (chase ? 30 : 0);
        T.back = defaults.back * speed;
        T.backLag = defaults.backLag / speed;
        T.hard.speed = defaults.hard.speed / sensitivity;
        T.hard.len = defaults.hard.len / sensitivity;
        T.soft.lenMin = defaults.soft.lenMin / sensitivity;
        T.soft.speedMin = defaults.soft.speedMin / sensitivity;
    };
    window.onerror = message => muciPostStatus('error:' + message);
})();
