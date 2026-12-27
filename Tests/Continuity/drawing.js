// Injected only in the disposable timing test. No physical input or capture.
;(() => {
    const spin = window.drawingMode === 'spin';
    const options = window.desktopOptions;
    window.desktopOptions = config => options({...config,audio:false,reduced:false});
    const original = input;
    const x = innerWidth-210, y = 210;
    let moves = 0;
    input = () => {
        if (!cat) original(x,y,'black',.64,'',0,0);
    };
    const send = s => muciPostStatus('sample drawing '+s);
    const handoff = window.injectHandoff;
    const draws = [], delays = [], native = [], worker = [];
    // Keep the native-only regression independent of the worker path.
    if (window.injectDrawingDelay && !handoff) window.Worker = undefined;
    const raf = requestAnimationFrame.bind(window), later = setTimeout.bind(window);
    const cancel = cancelAnimationFrame.bind(window);
    let until = 0, start, timer, delayedID = 0;
    // Hold only RAF and the page's short fallback timers. Keep JS
    // available to receive native events during the simulated stall.
    window.requestAnimationFrame = fn => {
        const remaining = until-performance.now();
        if (remaining <= 0) return raf(fn);
        timer = later(() => fn(performance.now()),remaining);
        return --delayedID;
    };
    window.cancelAnimationFrame = id => {
        if (id < 0) clearTimeout(timer);
        else cancel(id);
    };
    window.setTimeout = (fn,delay,...args) =>
        later(fn,delay<=32 ? Math.max(delay,until-performance.now()) : delay,...args);
    if (handoff) {
        // During a Space handoff a pace packet can sit behind a busy
        // host queue. Delay only this packet, never the renderer itself.
        const post = muciPostStatus;
        muciPostStatus = text => {
            const wait = until - performance.now() - 22;
            if (text === 'pace' && wait > 0) later(() => post(text), wait);
            else post(text);
        };
    }
    const painted = drawYarn;
    drawYarn = (p,dt,t) => {
        painted(p,dt,t);
        const now = performance.now();
        if (start === undefined) {
            start = now;
            if (handoff) for (const at of [300,1290,2530]) later(() => window.muciSpaceChanged(), at);
            if (spin) cat.trigger('spinFall');
            else setInterval(() => {
                if (moves < 48) original(x+.5*(++moves),y,'black',.64,'',0,0);
            },75);
        }
        draws.push(now-start);
        if (window.injectDrawingDelay && delays.length<3 &&
            now-start >= [550,1540,2780][delays.length]) {
            delays.push(now-start);
            until = now+(handoff ? 57 : 66);
        }
        if (now-start>=3850 && !window.drawingDone) {
            window.drawingDone = true;
            send('result '+JSON.stringify({draws,delays,native,worker,moves}));
        }
    };
    if (window.muciRecoverFrame) {
        const recover = window.muciRecoverFrame;
        window.muciRecoverFrame = source => {
            const count = draws.length;
            recover(source);
            if (count!==draws.length) (source==='worker' ? worker : native).push(draws.at(-1));
        };
    }
})();
