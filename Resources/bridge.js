// Only adapt MuciCat controls. Keep the pinned CatCursor files intact.
(() => {
    'use strict';
    // The black theme uses CatRig's own outline switch to omit the white
    // sticker border on the ears, tail and legs. Geometry and shading are unchanged.
    const draw = CatRig.draw;
    CatRig.draw = (ctx, pose, options = {}) => {
        if ((options.coat || CatRig.coat) === 'black' && options.outline === undefined) {
            return draw(ctx, pose, {...options, outline: false});
        }
        return draw(ctx, pose, options);
    };
    const T = CatController.TUNE;
    const defaults = JSON.parse(JSON.stringify(T));
    let reduced = false;
    const create = CatController.create;
    CatController.create = options => create({...options, reducedMotion: reduced});
    window.muciSettings = options => {
        const {rest = 1, speed = 1, distance = 9, chase = false, sensitivity = 1, petting = true} = options;
        sound.set(!!options.audio,options.volume,!!options.test);
        reduced = !!options.reduced;
        if (cat) cat.setReducedMotion(reduced);
        T.sitAfter = defaults.sitAfter * rest;
        T.sleepAfter = defaults.sleepAfter * rest;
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
        T.soft.strokes = petting ? defaults.soft.strokes : Infinity;
    };
    window.onerror = message => webkit.messageHandlers.status.postMessage('error:' + message);
})();
