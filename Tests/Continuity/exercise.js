// Injected after measure.js in a disposable copy. No OS input events are generated.
;(() => {
    const mode = window.continuityMode;
    const notify = text => webkit.messageHandlers.status.postMessage('sample continuity ' + text);
    // Independent app-side evidence. Send times in batches, never pixels.
    // Canvas draws must not be counted as samples from the compositor.
    const draws = [];
    const initialInput = input;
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

    window.desktopOptions = config => options({...config, audio:false, reduced:false});
    // Ignore physical pointer positions, buttons and scrolling from the host.
    input = () => {
        if (!cat) initialInput(innerWidth/2, innerHeight/2, 'black', 0.64, '', 0, 0);
    };
    window.muciSpaceChanged = () => {
        edge();
        notify('edge');
    };
    window.desktopMotion = (pose, t, ...rest) => {
        motion(pose, t, ...rest);
        draws.push(Date.now());
        if (draws.length === 12) notify('draws ' + draws.splice(0).join(' '));
        if (!active && pose.state === (mode === 'spin' ? 'spinFall' : 'run')) {
            active = true;
            notify('active ' + mode);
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
            cat.pointerMove(innerWidth/2 + 330*Math.sin(elapsed*.0018),
                            innerHeight/2 + 135*Math.cos(elapsed*.0023), performance.now());
            freshMotion = true;
        }
    };
})();
