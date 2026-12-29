// Loaded in a dedicated Mac worker, after the same local rig and coats
// used by the live canvas. No controllers, input, audio or wall clocks.
(() => {
    'use strict';
    let canvas, context;
    function prepare(width,height) {
        if (canvas && canvas.width === width && canvas.height === height) return;
        canvas = new OffscreenCanvas(width,height);
        context = canvas.getContext('2d',{willReadFrequently:true});
        if (!context || !canvas.convertToBlob) throw Error('no offscreen canvas');
    }
    async function encode({id,width,height,ratio,coat,stripe,pose,view}) {
        prepare(width,height);
        CatRig.coat = coat;
        muciSetStripe(coat, stripe);
        context.setTransform(ratio,0,0,ratio,0,0);
        context.clearRect(0,0,width/ratio,height/ratio);
        context.save();
        (globalThis.muciDrawCoverage || CatRig.draw)(context,pose,view,ratio);
        context.restore();
        const data = await canvas.convertToBlob({type:'image/png'});
        postMessage({id,blob:data});
    }
    try {
        prepare(1,1);
        let ready = Promise.resolve();
        onmessage = ({data}) => {
            ready = ready.then(() => encode(data)).catch(() => postMessage({error:true,id:data.id}));
        };
        postMessage({ready:true});
    } catch { postMessage({error:true}); }
})();
