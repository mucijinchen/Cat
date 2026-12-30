'use strict';
// Identical input and display timestamps go through two isolated copies of the
// upstream page. One page also loads the actual Cat UI bindings. Compare
// in world space before the UI's black-coat border preference is applied.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
function makeWorld(adapted,chase) {
    const ctx = new Proxy({}, {get: (o,k) => o[k] || (() => {})});
    function canvas() { return {style:{}, cloneNode:canvas, getContext: () => ctx}; }
    const screen = canvas();
    let callback, t, captured;
    const world = vm.createContext({
        innerWidth:1440, innerHeight:900, devicePixelRatio:2,
        document:{querySelector:()=>screen,body:{append(){}}},
        performance:{now:()=>t}, requestAnimationFrame: f => { callback = f; return 1; },
        cancelAnimationFrame: () => { callback = null; },
        webkit:{ messageHandlers:{ status:{ postMessage(){} } } }
    });
    world.window = world;
    const run = file => vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'), world, {filename:file});
    const page=fs.readFileSync(path.join(root,'Resources/index.html'),'utf8');
    for (const [,file] of page.matchAll(/<script src="([^"]+)"/g)) {
        run((file==='yarn.js'?'Vendor/CatCursor/Resources/':['desktop.js','mixer.js'].includes(file)?'Resources/':'Vendor/Original/')+file);
    }
    world.CatRig.draw = (ctx,pose,options) => {
        captured = {pose, x:options.x, y:options.y, scale:options.scale, outline:options.outline};
    };
    if (adapted) {
        run('Resources/bridge.js');
        run('Resources/desktopUI.js');
        world.desktopOptions({rest:1,speed:1,distance:9,chase,sensitivity:1,petting:true,reduced:false,debug:false});
    }
    else {
        // Only the desktop leash is a product setting. Keep the reference
        // controller independent and compare every pose and physics value.
        world.CatController.TUNE.tow = chase ? .026 * 2.3 : .008;
        world.CatController.TUNE.towMax = chase ? 64 : 8;
    }
    const body = new vm.Script('({state:cat.state, yaw:cat._.yaw, held, b:yarn?.b})');
    return (now, input) => {
        t = now;
        captured = null;
        if (input) world.input(...input);
        callback(t);
        assert.ok(captured);
        if (adapted && world.CatRig.coat === 'black') assert.equal(captured.outline,false);
        delete captured.outline;
        return JSON.stringify([captured,body.runInContext(world)]);
    };
}
for (const chase of [false,true]) for (const rate of [60,120]) {
    const upstream = makeWorld(false,chase), muci = makeWorld(true,chase);
    const states = new Set(); let resting=false;
    for (let i=0;i<15*rate;i++) {
        const time = 1000 + i*1000/rate, age=i/rate;
        const coat = age<11 ? 'black':'orange';
        let input;
        if (age<2) input = [510+Math.floor(i/(rate/10))*.5,430,coat,.78,'',0,0];
        else if (age<4) input = [520+Math.sin((age-2)*5)*145,430+80*Math.sin((age-2)*4),coat,.78,'',0,0];
        else if (age<7) input = [520,430,coat,.78,'scroll',0,Math.floor(age*3)%2?16:-16];
        else if (age===8) input = [520,430,coat,.78,'right',0,0];
        else if (age>=9 && age<10) input = [520+(age-9)*100,430,coat,.78,'drag',0,0];
        else if (age===10) input = [620,430,coat,.78,'drop',0,0];
        else if (age===11) input = [620,430,coat,.78,'',0,0];
        const a=upstream(time,input), b=muci(time,input);
        assert.equal(a,b,rate+'Hz 轨迹差异，帧 '+i);
        const state=JSON.parse(a)[1].state;
        if(age>11 && state==='lieDown') resting=true;
        if(resting) assert.ok(['lieDown','sleep'].includes(state),'静止时意外苏醒 '+age);
        states.add(state);
    }
    for (const s of ['walk','run','roll','pawRight','stretch','sit','lieDown','sleep']) assert.ok(states.has(s),s);
    console.log('✓ 参考动作逐帧一致', chase?'追随':'贴近光标', rate+' Hz',15*rate,'帧',Array.from(states).join(' / '));
}
