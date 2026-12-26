// Menu actions absent in upstream (pin a ball, show crosshairs, play local audio).
// The animation loop, pointer handling, drag/drop and ball rendering are desktop.js.
(() => {
    'use strict';
    const report = text => webkit.messageHandlers.status.postMessage(text);
    const upstreamDraw = drawYarn;
    let pinned = false, marker = false, state, lastBox;
    window.desktopOptions = options => { muciSettings(options); marker = options.debug; };
    window.muciStop = () => {
        stopCat();
        pinned = false;
        reported = false;
        state = lastBox = null;
        frameCount = started = worst = 0;
    };
    // WebKit may defer a display callback while its host changes Spaces.
    // Re-arm it when the page is visible, even with a stationary pointer.
    // Keep the last bitmap, the same controller and exactly one draw loop.
    document.addEventListener?.('visibilitychange', () => {
        if (document.hidden || !cat || window.chrome?.webview) return;
        const now = performance.now();
        if (last !== null && now - last < 20) return;
        if (recoveryTimer !== null) clearTimeout(recoveryTimer);
        recoveryTimer = null;
        cancelAnimationFrame(frame);
        recoverUntil = Math.max(recoverUntil,now+200);
        tick(now,true);
    });
    window.pinBall = show => {
        pinned = show;
        lastBox = null;
        if (!show) {
            if (held) cat.drop();
            held = false;
            yarn = null;
            ballCanvas.hidden = true;
            return;
        }
        if (!cat || held) return;
        yarn = createYarn();
        const scale = window.muciScale || 0.78;
        yarn.bounds(0, innerWidth, 0, innerHeight, scale, true);
        const b = yarn.b;
        const px = Math.min(innerWidth - 65, Math.max(65, lastMove.x + (lastMove.x > innerWidth/2 ? -98 : 98)));
        const pz = (Math.min(innerHeight - 50, Math.max(65, lastMove.y + 36)) + b.r*cos)/sin;
        for (const t of b.tail) { t.x += px-b.x; t.z += pz-b.z; }
        b.x = px; b.z = pz;
        released = performance.now();
    };
    window.tapBall = () => {
        if (pinned && yarn && !held) yarn.push(260, -240, 110);
    };
    function cross(x,y,ink) {
        ctx.strokeStyle = ink; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(x-5,y); ctx.lineTo(x+5,y); ctx.moveTo(x,y-5); ctx.lineTo(x,y+5); ctx.stroke();
    }
    drawYarn = function(p,dt,now) {
        if (state !== p.state) {
            state = p.state;

        }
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
        if (pinned && yarn && !held) released = now;
        upstreamDraw(p,dt,now);
        if (pinned && yarn && !held) {
            const b = yarn.b, end = b.tail[b.tail.length-1], center = yarn.center();
            const box = [center.x,center.y,b.r,end.x,end.z*sin].map(Math.round).join(' ');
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
