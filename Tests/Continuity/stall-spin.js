// Inject only into the disposable --stall-spin WebKit process.
// Model the cluster of late callbacks at desktop re-entry. Do not
// delay the sampler, the AppKit process or the compositor clock.
;(() => {
    let clip = 0, started, index, warned;
    const delays = [45,25,16,66,193];
    window.exerciseSpinStalls = (state,notify) => {
        if (state !== 'spinFall') { started = undefined; return; }
        const now = performance.now();
        if (started === undefined) {
            clip++;
            started = now;
            index = 0;
            warned = false;
        }
        if (clip > 2 || index === delays.length) return;
        const age = now-started;
        if (age >= 2790 && !warned) {
            warned = true;
            queueMicrotask(() => window.muciSpaceChanged());
        }
        if (age < 3050) return;
        const delay = delays[index++];
        const start = Date.now(), begin = performance.now();
        while (performance.now()-begin < delay+1) { /* intentional renderer fault */ }
        const end = Date.now();
        notify(['stall',clip,delay,start,end].join(' '));
    };
})();
