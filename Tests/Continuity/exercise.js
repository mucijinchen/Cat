// Injected after measure.js in a disposable copy. No OS input events are generated.
;(() => {
    const mode = window.continuityMode;
    const walk = mode === 'run' && window.continuityReduced === true;
    const expected = walk ? 'walk' : mode === 'spin' ? 'spinFall' : 'run';
    const notify = text => muciPostStatus('sample continuity ' + text);
    // Independent app-side evidence. Send times in batches, never pixels.
    // Canvas draws must not be counted as samples from the compositor.
    const paints = [], draws = [];
    const initialInput = input;
    // The cold-start check never activates another app. Keep its motion
    // within the guarded corner rectangle used by Plate --corner.
    const corner = window.continuityCorner === true;
    const x = () => corner ? innerWidth - 210 : innerWidth/2;
    const y = () => corner ? 210 : innerHeight/2;
    const options = window.desktopOptions;
    const motion = window.desktopMotion;
    const edge = window.muciSpaceChanged;
    let active = false, start, previousSpin = -Infinity, delayed = false;
    // Reproduce a stale WebKit surface without stopping the model clock.
    // Only the disposable app receives this fault, never the distributed app.
    function delaySurface() {
        const still = canvas.cloneNode();
        still.getContext('2d').drawImage(canvas,0,0);
        document.body.append(still);
        canvas.style.visibility = 'hidden';
        notify('delay');
        setTimeout(() => { canvas.style.visibility = ''; still.remove(); },106);
    }

    window.desktopOptions = config => options({...config, audio:false, reduced:walk});
    // Ignore physical pointer positions, buttons and scrolling from the host.
    input = () => {
        if (!cat) initialInput(x(), y(), 'black', 0.64, '', 0, 0);
    };
    window.muciSpaceChanged = () => {
        edge();
        notify('edge');
    };
    window.desktopMotion = (pose, t, ...rest) => {
        // Keep the historical end-of-callback series. Also record the
        // actual canvas paint before synchronous native pose exports.
        paints.push(Date.now());
        motion(pose, t, ...rest);
        draws.push(Date.now());
        window.exerciseSpinStalls?.(pose.state, notify);
        if (draws.length === 12) {
            notify('paints ' + paints.splice(0).join(' '));
            notify('draws ' + draws.splice(0).join(' '));
        }
        if (!active && pose.state === expected) {
            active = true;
            notify('active ' + (walk ? 'walk' : mode));
        }
        if (mode === 'spin') {
            if (pose.state !== 'spinFall' && t - previousSpin > 3610) {
                delayed = false;
                previousSpin = t;
                cat.trigger('spinFall');
            } else if (window.delaySurface && !delayed && t - previousSpin >= 1580) {
                delayed = true;
                delaySurface();
            }
        } else {
            if (start === undefined) start = t;
            const elapsed = t - start;
            cat.pointerMove(x() + (corner ? 65 : 330)*Math.sin(elapsed*.0018),
                            y() + (corner ? 32 : 135)*Math.cos(elapsed*.0023), performance.now());
            freshMotion = true;
        }
    };
})();
