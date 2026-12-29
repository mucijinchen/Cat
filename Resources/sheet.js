// Adapter for the bundled CatCursor scripts. Loading this file in the
// playground only defines the helpers. A sheet starts on the first state update.
(() => {
    'use strict';

    const legs = ['legFL', 'legFR', 'legBL', 'legBR'];
    const screenPoint = (point, options) => {
        const p = CatRig.project(point), scale = options.scale || 1;
        return {x: (options.x || 0) + scale * p.x, y: (options.y || 0) + scale * p.y};
    };

    // CatRig.draw returns the solved skeleton. Reuse that exact solution when
    // available, including yaw, pivot, stretching and any planted-foot offsets.
    window.muciFeet = (pose, options = {}) => {
        const rig = options.rig || CatRig.solve(pose);
        const contacts = {};
        for (const key of legs) {
            const leg = rig[key];
            const height = Math.max(0, leg.floor.y);
            contacts[key] = {
                ...screenPoint(leg.foot, options),
                lift: height * (options.scale || 1),
                grounded: height <= 0.025
            };
        }
        return contacts;
    };

    // The playground can overlay contacts after the normal upstream drawing.
    // The sheet itself uses CatRig.draw's native debug layer.
    window.muciJoints = (ctx, pose, options = {}) => {
        const rig = options.rig || CatRig.solve(pose);
        const feet = window.muciFeet(pose, {...options, rig});
        const scale = options.scale || 1;
        const contacts = options.contacts;
        const left = contacts ? '#0675ef' : '#33b5e5';
        const right = contacts ? '#6653d4' : '#ff5d73';
        const dot = (p, radius, fill, stroke) => {
            ctx.beginPath();
            ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
            ctx.fillStyle = fill;
            ctx.fill();
            ctx.strokeStyle = stroke;
            ctx.lineWidth = Math.max(0.8, scale * 0.6);
            ctx.stroke();
        };
        const chain = (joints, color) => {
            const positions = joints.map(p => screenPoint(p, options));
            ctx.beginPath();
            positions.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
            ctx.lineWidth = Math.max(1.4, scale * 1.1);
            ctx.strokeStyle = color;
            ctx.stroke();
            for (const p of positions) dot(p, Math.max(1.5, scale * 1.15), 'white', color);
        };
        ctx.save();
        ctx.lineCap = ctx.lineJoin = 'round';
        for (const key of legs) {
            const leg = rig[key];
            const root = key[3] === 'F' ? rig.chest : rig.pelvis;
            chain([root, leg.hip, leg.knee, leg.paw, leg.toe], key.endsWith('L') ? left : right);
        }
        chain([rig.pelvis, ...rig.tail], '#b07cff');
        for (const ear of [rig.earL, rig.earR]) chain([rig.head, ear.base, ear.tip], '#5fd38d');
        chain([rig.pelvis, rig.spine, rig.chest, rig.neck, rig.head], '#eab73c');
        if (contacts) {
            for (const p of Object.values(feet)) {
                dot(p, Math.max(3, scale * 2.6), p.grounded ? '#1cbb75' : '#ff8416', 'white');
            }
        }
        ctx.restore();
        return feet;
    };

    const clipAt = index => CatClips.clips[CatClips.names[index]];

    // Most one-shot clips share a neutral first frame. Start each tile at
    // its signature pose (raised paws before contact, stars after the fall).
    // Individual playback starts at frame zero in the card and close-up.
    const previewPhase = {
        idle: 0, walk: .24, run: .36, sit: .64, loading: .28,
        lieDown: .60, sleep: .60, wake: .44,
        pawLeft: .24, pawRight: .24, pawBoth: .27, spinFall: .71,
        purr360: .32, stretch: .55, meow: .35, roll: .87
    };
    const previewStart = index => (previewPhase[CatClips.names[index]] ?? 0) * clipAt(index).duration;

    // CatCursor's yaw is measured from the viewer (+z), while the first item
    // of Cat's picker is right (+x) and the next item is upper right.
    const yawFor = direction => ((direction + 6) % 8 - 4) * Math.PI / 4;
    const sample = (index, seconds, direction, stepping, endHold) => {
        const clip = clipAt(index), yaw = yawFor(direction);
        const turns = seconds / clip.duration;
        let phase = turns - Math.floor(turns);
        // The selected clip holds one-shot clips on the final pose.
        // Old hosts send frame i at i/N, newer ones at i/(N-1). Keep
        // the grid and still-image export on their own continuous clocks.
        const hold = !clip.loop && endHold > 0;
        if (hold) {
            const span = clip.duration + endHold;
            let local = seconds % span;
            if (seconds >= span && span-local <= 4*Number.EPSILON*seconds) local=0;
            phase = Math.min(1, local / clip.duration);
        }
        if (stepping && clip.frames > 1) {
            const frameIndex = hold ? Math.round(phase*(clip.frames-1))
                             : Math.min(clip.frames-1, Math.floor(phase*clip.frames+1e-8));
            phase = frameIndex / (clip.loop ? clip.frames : clip.frames-1);
        }
        const pose = clip.pose(phase, yaw);
        pose.root.yaw += yaw;
        return pose;
    };

    // The active card and hero receive the same sampled pose. Other cards
    // keep their representative frame until the user chooses Play All.
    window.muciGalleryPose = (index, clock, elapsed) => {
        const active = clock.action === index;
        const time = active ? elapsed : previewStart(index) + (clock.action < 0 ? elapsed : 0);
        return sample(index,time,clock.direction,active && !clock.playing,active ? clock.endHold : 0);
    };

    // Shared frame bounds for the live cards and exported overview.
    // Use one fixed camera for each clip across all phases and directions.
    window.muciGalleryFrame = (name, animal, width, height) => {
        // Account for the taller silhouettes after applying breed scale.
        // Reserve the same space for the whole animation so that an ear or
        // a raised tail never causes the camera to move between frames.
        // A rabbit's turn and spiders' raised legs reach their highest
        // point between the usual quarter-frame samples.
        const headroom = animal === 'rabbit' && name === 'purr360' ? 9
                       : animal === 'tarantula' && name === 'spinFall' ? 18
                       : animal === 'widow' && name === 'spinFall' ? 12
                       : animal === 'widow' && name === 'pawBoth' ? 6
                       : animal === 'mainecoon' ? 15
                       : animal === 'siamese' ? 11
                       : animal === 'widow' && name === 'roll' ? 5 : 0;
        const top = headroom + (name === 'meow' ? 139 : name === 'purr360' ? 116
                  : name === 'roll' ? 77 : name === 'sleep' ? 87 : 106);
        // The forward fall of a rabbit and the Maine Coon's two-paw
        // strike reach below the usual floor. Keep the camera fixed per clip.
        const bottom = animal === 'rabbit' && name === 'spinFall' ? 45
                     : animal === 'mainecoon' && name === 'pawBoth' ? 42
                     : name === 'run' ? 40 : name === 'roll' ? 28 : 36;
        // A side-facing Maine Coon can also reach the lateral tile edge
        // when the window is narrow. Keep its 1.1× scale in wider tiles.
        const span = animal === 'mainecoon' ? 224 : 202;
        const scale = Math.min(width / span, height / (top + bottom));
        return {center:height/2+(top-bottom)*scale/2,
                scale:scale*Math.min(1.12,CatRig.ANIMALS[animal].scale||1)};
    };

    // Stable framing across a whole clip (including the top of a raised tail
    // and floating effects). All dimensions below are in the rig's own units.
    function drawClip(ctx, index, seconds, direction, black, joints, rect, outlineBlack = state?.outlineBlack, stepping = false, endHold = 0) {
        const {x, y, width, height} = rect;
        const name = CatClips.names[index];
        const coat = typeof black === 'string' ? black : black ? 'black' : 'orange';
        CatRig.coat=coat; CatClips.animal=CatRig.animal;
        const frame = window.muciGalleryFrame(name, CatRig.animal, width, height);
        const pose = sample(index, seconds, direction, stepping, endHold);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, width, height);
        ctx.clip();
        CatRig.draw(ctx, pose, {
            x: x + width / 2, y: y + frame.center,
            scale: frame.scale, coat, debug: joints,
            outline: coat==='black' ? outlineBlack===true : undefined,
            view: [x, y, x + width, y + height]
        });
        ctx.restore();
    }

    // Match the native 4 x 4 tile geometry. JS and AppKit have opposite Y axes.
    function tile(id, x, y, width, height, gap) {
        const w = (width - 3 * gap) / 4, h = (height - 3 * gap) / 4;
        return {x: x + (id % 4) * (w + gap), y: y + Math.floor(id / 4) * (h + gap),
                width: w, height: h};
    }

    let state, layer, brush, origin, frame, ratio;
    const previous = [];
    function paint(now, force) {
        const s = state;
        if (!s || !(s.width>0 && s.height>0)) return;
        const elapsed = s.elapsed + (s.playing ? Math.max(0, now - origin) * s.rate / 1000 : 0);
        const {width, height, direction, black, joints} = s;
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
        if (layer.width !== w || layer.height !== h || ratio !== dpr) {
            ratio = dpr;
            layer.width = w;
            layer.height = h;
            force = true;
        }
        brush.setTransform(w / width, 0, 0, h / height, 0, 0);
        if (force || s.action >= 0) brush.clearRect(0, 0, width, height);
        if (s.action >= 0) {
            drawClip(brush, s.action, elapsed, direction, black, joints,
                     {x: 12, y: 12, width: width - 24, height: height - 58}, s.outlineBlack, !s.playing, s.endHold);
            return;
        }
        for (let i = 0; i < CatClips.names.length; ++i) {
            // Stagger thumbnail draws. Sleep and the enlarged detail view
            // always follow the display clock, including at quarter speed.
            const clip = clipAt(i);
            const cadence = Math.min(60, Math.max(16, 2 * clip.frames / clip.duration));
            const bucket = Math.floor(elapsed * cadence + i / CatClips.names.length);
            if (!force && CatClips.names[i] !== 'sleep' && previous[i] === bucket) continue;
            previous[i] = bucket;
            const r = tile(i, 1, 1, width - 2, height - 2, 8);
            if (!force) brush.clearRect(r.x, r.y, r.width, r.height);
            drawClip(brush, i, elapsed + previewStart(i), direction, black, joints,
                     {x: r.x + 5, y: r.y + 3, width: r.width - 10, height: r.height - 26});
        }
    }
    function animate(now) {
        paint(now, false);
        if (state?.playing) frame = requestAnimationFrame(animate);
    }
    // A paused gallery has no RAF. Changing display scale without changing
    // the window's CSS dimensions may not dispatch a resize event.
    let resolution;
    function watchResolution() {
        resolution?.removeEventListener?.('change',watchResolution);
        resolution = null;
        if (!state || typeof matchMedia !== 'function') return;
        resolution = matchMedia('(resolution: '+devicePixelRatio+'dppx)');
        resolution.addEventListener?.('change',watchResolution);
        if (ratio !== devicePixelRatio && layer) paint(performance.now(),true);
    }
    window.muciSheet = next => {
        cancelAnimationFrame(frame);
        state = next;
        if (!state) { watchResolution(); return; }
        window.muciStripes?.(state.stripes);
        if (!layer) {
            layer = document.querySelector('canvas');
            layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
            brush = layer.getContext('2d');
            window.addEventListener('resize', () => paint(performance.now(), true));
        }
        origin = performance.now();
        paint(origin, true);
        if (!resolution) watchResolution();
        if (state.playing) frame = requestAnimationFrame(animate);
    };

    // A standalone canvas makes the PNG independent of screen resolution,
    // window visibility, the currently selected action and the user's coat.
    window.muciOverview = (labels, outlineBlack = state?.outlineBlack, stripes = state?.stripes) => {
        // Export may run on a sheet already showing a different pet. Restore
        // its actual palette even on failure or when exporting from a play view.
        const coat = CatRig.coat, animal = CatClips.animal;
        const before = window.muciStripes?.(stripes);
        try {
            return renderOverview(labels, outlineBlack);
        } finally {
            window.muciStripes?.(before);
            CatRig.coat = coat;
            CatClips.animal = animal;
        }
    };
    function renderOverview(labels, outlineBlack) {
        const image = document.createElement('canvas');
        image.width = 2880;
        image.height = 2016;
        const ctx = image.getContext('2d');
        ctx.scale(2, 2);
        function text(value, x, y, size, weight, ink, align = 'left') {
            ctx.font = weight + ' ' + size + 'px -apple-system, "PingFang SC", sans-serif';
            ctx.textBaseline = 'middle';
            ctx.textAlign = align;
            ctx.fillStyle = ink;
            ctx.fillText(value, x, y);
        }
        ctx.fillStyle = '#f3f3f3';
        ctx.fillRect(0, 0, 1440, 1008);
        text('Cat', 32, 52, 32, 700, '#242424');
        text('动作图鉴', 182, 53, 24, 500, '#242424');
        text('橘猫   /   黑猫      ·      16 个动作', 1408, 53, 17, 500, '#666', 'right');
        for (let i = 0; i < CatClips.names.length; ++i) {
            const r = tile(i, 32, 102, 1376, 874, 14);
            ctx.beginPath();
            ctx.roundRect(r.x, r.y, r.width, r.height, 17);
            ctx.fillStyle = 'white';
            ctx.fill();
            text(String(i + 1).padStart(2, '0'), r.x + 16, r.y + 23, 15, 600, '#ef7a2e');
            text(labels[i][0], r.x + 48, r.y + 23, 17, 600, '#242424');
            text(labels[i][1], r.x + r.width - 16, r.y + 23, 13, 400, '#666', 'right');
            for (const black of [false, true]) {
                drawClip(ctx, i, previewStart(i), 5, black, false,
                         {x: r.x + r.width / 2 + (black ? 0 : -158), y: r.y + 39,
                          width: 158, height: r.height - 47}, outlineBlack);
            }
        }
        return image.toDataURL('image/png');
    }
})();
