'use strict';

// node Tests/upstream.js。仅验证随包源码，虚拟时钟与 Canvas 命令接收器均在内存中。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const vm = require('node:vm');

const vendor = path.resolve(__dirname, '../Vendor/CatCursor');
const read = name => fs.readFileSync(path.join(vendor, name));
const page = fs.readFileSync(path.resolve(__dirname,'../Resources/index.html'),'utf8');
const tags = [...page.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);
const script = name => name==='yarn.js' ? read('Resources/yarn.js').toString() :
    fs.readFileSync(path.join(__dirname,'..',['desktop.js','mixer.js'].includes(name)?'Resources':'Vendor/Original',name),'utf8');
let passed = 0;
function test(label, run) {
    try {
        run();
        console.log('✓', label);
        ++passed;
    } catch (error) {
        console.error('✕', label);
        throw error;
    }
}

test('CatCursor 固定版本与全部 10 个 Git blob SHA 一致', () => {
    const manifest = read('REVISION');
    const [commit, ...entries] = manifest.toString().trim().split('\n');
    assert.equal(commit, '0596250094582a65ceca5d44b72557069d4f35a8');
    assert.equal(createHash('sha256').update(manifest).digest('hex'),
        'b799b75c0301f04fa74535f09c02fdb94c7e5ebaa187f9baf32c9cd9a55ecb0f');
    assert.equal(entries.length, 10);
    for (const row of entries) {
        const [sha, name] = row.split('  ');
        const bytes = read(name);
        const actual = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
        assert.equal(actual, sha, name);
    }
    console.log('上游版本', commit);
});

test('12 份资源匹配构建清单，腊肠犬下颌修正可还原至原版 DMG',()=>{
  const entries=read('../Original/SHA256.txt').toString().trim().split('\n');
  assert.equal(entries.length,12);
  for(const line of entries) {
    const [hash,name]=line.split('  ');
    assert.ok(tags.includes(name));
    assert.equal(createHash('sha256').update(script(name)).digest('hex'),hash);
  }
  const originalDog=script('lib/dog.js').replace('[J.map((q) => D(q, 2.2))]','[[D(J, 2.2)]]');
  assert.equal(createHash('sha256').update(originalDog).digest('hex'),
      'adf6a59f444afe0b840e203afad1df65eecd5ca7dc1189e07d45d910ff957e2b');
  // This additional overlay asset is injected by both native shells.
  const paw=fs.readFileSync(path.resolve(__dirname,'../Resources/paws.js'));
  assert.equal(createHash('sha256').update(paw).digest('hex'),
    '6a335c4604d50e6bd8b2a850387afa73d1bd6adba282c1e147fe8c06c9932496');
  assert.ok(!tags.includes('cat.js'));
});
let now = 1000;
const world = vm.createContext({ performance: { now: () => now } });
function load(name) { vm.runInContext(script(name), world, { filename: name }); }
for(const tag of tags.slice(0,-1)) load(tag);
const { CatClips, CatRig, CatController, createYarn } = world;
const names = 'idle walk run sit loading lieDown sleep wake pawLeft pawRight pawBoth spinFall purr360 stretch meow roll'.split(' ');
const legs = ['legFL', 'legFR', 'legBL', 'legBR'];
const clips = CatClips.clips;
const tau = 2 * Math.PI;
const close = (a, b) => Math.abs(a - b) < 1e-7;
const samples = {};

function finite(value) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), '数值无效 ' + value);
    else if (value && typeof value === 'object') for (const key of Object.keys(value)) finite(value[key]);
}
function point(p) {
    assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), '无效关节');
    const q = CatRig.project(p);
    assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.depth), '投影无效');
}
function poseAt(clip, i, heading) {
    // 循环动作不重复首帧，单次动作取到终点。叠加方向，保留动作自身的旋转。
    const p = clip.pose(i / (clip.loop ? clip.frames : clip.frames - 1));
    p.root.yaw += heading;
    return p;
}

test('双毛色、八方向、16 动作的全部采样帧和三维关节投影有效', () => {
    assert.deepEqual(Array.from(CatClips.names), names);
    let frames = 0;
    for (const coat of ['black', 'orange']) {
        CatRig.coat = coat;
        assert.equal(CatRig.coat, coat);
        for (const name of names) {
            const clip = clips[name];
            assert.ok(clip.duration > 0 && Number.isInteger(clip.frames) && clip.frames > 1);
            for (let d = 0; d < 8; ++d) {
                const heading = d * tau / 8;
                for (let i = 0; i < clip.frames; ++i) {
                    const p = poseAt(clip, i, heading);
                    const s = CatRig.solve(p);
                    finite(p);
                    finite(s);
                    for (const key of ['root', 'pelvis', 'spine', 'chest', 'neck', 'head']) point(s[key]);
                    for (const ear of [s.earL, s.earR]) { point(ear.base); point(ear.tip); }
                    for (const key of legs) {
                        for (const joint of ['hip', 'knee', 'paw', 'foot', 'toe', 'floor']) point(s[key][joint]);
                    }
                    assert.equal(s.tail.length, 13);
                    s.tail.forEach(point);
                    if (name === 'idle' && i === 0) {
                        const yaw = Math.atan2(s.chest.x - s.pelvis.x, s.chest.z - s.pelvis.z);
                        assert.ok(close(Math.cos(yaw - heading), 1));
                    }
                    if (coat === 'black' && d === 0) (samples[name] ??= []).push({ p, s });
                    frames++;
                }
            }
        }
    }
    assert.equal(frames, 7136);
    console.log('每组 446 帧，合计', frames, '个骨架，双耳、脊柱、四足及 13 个尾部采样点');
});

test('四肢步态交替，走路全程有支撑，奔跑包含腾空', () => {
    for (const name of ['walk', 'run']) {
        const frames = samples[name];
        const contacts = frames.map(({ s }) => legs.filter(k => s[k].floor.y < 1e-6).length);
        const peaks = [], planted = [];
        for (const key of legs) {
            const y = frames.map(({ s }) => s[key].floor.y);
            assert.ok(Math.min(...y) >= -1e-6 && Math.max(...y) > 5);
            peaks.push(y.indexOf(Math.max(...y)));
            planted.push(y.filter(v => v < 1e-6).length);
        }
        console.log(name, '左前/右前/左后/右后接地帧数', planted.join('/'),
            '抬爪峰值帧', peaks.map(i => i + 1).join('/'), '腾空', contacts.filter(n => !n).length, '帧');
        if (name === 'walk') {
            assert.deepEqual(planted, [10, 10, 10, 10]);
            assert.deepEqual(peaks, [1, 9, 13, 5]);
            assert.ok(contacts.every(n => n >= 2));
        } else {
            assert.ok(contacts.includes(0) && planted.every(n => n > 0));
            assert.ok(clips.run.strideLength > clips.walk.strideLength);
        }
    }
});

test('坐姿下沉，后腿收拢，四爪固定，尾巴放低，加载指示器旋转', () => {
    const stand = samples.idle[0].s, seat = samples.sit[0].s;
    for (const { s } of samples.sit) {
        assert.ok(s.pelvis.y < stand.pelvis.y && s.head.y > stand.head.y && s.tail[12].y < stand.tail[12].y);
        for (const key of legs) {
            assert.ok(close(s[key].floor.y, 0));
            assert.deepEqual(s[key].floor, seat[key].floor);
        }
        for (const key of ['legBL', 'legBR']) assert.ok(s[key].floor.z > stand[key].floor.z);
    }
    assert.ok(samples.loading.every(({ p }) => p.spinner.alpha > 0));
    assert.equal(new Set(samples.loading.map(({ p }) => p.spinner.phase)).size, 8);
    console.log('站立到坐姿 · 骨盆高度', stand.pelvis.y, '→', seat.pelvis.y,
        '后足纵向位置', stand.legBL.floor.z, '→', seat.legBL.floor.z, '（模型单位）');
});

test('趴下衔接睡觉，呼吸与睡眠标记生效，醒来复位', () => {
    const sleep = samples.sleep;
    assert.equal(clips.lieDown.next, 'sleep');
    assert.equal(clips.wake.next, 'idle');
    assert.ok(sleep.every(({ p }) => p.eyes.open === 0 && p.fx.zzz === 1));
    assert.ok(new Set(sleep.map(({ s }) => s.head.y)).size > 8);
    assert.ok(close(samples.lieDown.at(-1).s.head.y, sleep[0].s.head.y));
    assert.ok(close(samples.wake[0].s.head.y, sleep[0].s.head.y));
    assert.ok(close(samples.wake.at(-1).s.head.y, samples.idle[0].s.head.y));
});

test('转晕、呼噜、伸展、喵叫及整圈翻滚保留各自动作和特效', () => {
    const fx = (name, effect) => samples[name].some(({ p }) => p.fx[effect] > 0);
    assert.ok(fx('spinFall', 'stars') && samples.spinFall.some(({ p }) => p.root.roll > 2));
    assert.ok(fx('purr360', 'hearts') && fx('purr360', 'purr'));
    assert.ok(close(samples.purr360.at(-1).p.root.yaw, tau));
    assert.ok(samples.stretch.every(({ s }) => s.chest.y < s.pelvis.y && s.legFL.floor.z > s.head.z));
    assert.ok(fx('meow', 'meow') && samples.meow.some(({ p }) => p.mouth.open > 0.9));
    assert.ok(close(clips.roll.pose(1).root.pitch, tau));
    const middle = samples.roll[12].s;
    assert.ok(legs.every(key => middle[key].floor.y > middle.head.y));
});

// 使用统一的毫秒输入时间和以秒计的 update 步长。只通过控制器公开方法喂入事件。
function simulate(hz, seconds, input = () => {}) {
    const cat = CatController.create({ x: 480, y: 350, scale: 1 });
    cat.setBounds(1024, 800);
    cat.pointerMove(480, 350, now);
    const start = now, frames = [], states = [], hits = [], voices = [];
    cat.on('hit', e => hits.push(e));
    cat.on('meow', e => voices.push(e));
    for (let i = 0; i < Math.round(seconds * hz); ++i) {
        input(cat, i, i / hz);
        now = start + (i + 1) * 1000 / hz;
        const frame = cat.update(1 / hz, now);
        finite(frame);
        assert.equal(cat.state, frame.state);
        if (frame.state !== states.at(-1)) states.push(frame.state);
        frames.push(frame);
    }
    return { frames, states, hits, voices };
}

test('控制器能从公开的 trigger 入口触发全部动作', () => {
    for (const name of names) {
        const { frames } = simulate(120, 0.8, (c, i) => { if (i === 3) c.trigger(name); });
        assert.ok(frames.slice(3).some(f => f.state === name), name);
    }
});

test('慢移、快速追赶、屏幕边缘裁剪和缩放', () => {
    const { states, frames } = simulate(120, 3, (c, i, t) => {
        if (t < 1.5) c.pointerMove(480 + t * 65, 350, now);
        else if (t < 2.3) c.pointerMove(577.5 + (t - 1.5) * 360, 350, now);
        if (i === 320) { c.setScale(0.65); c.pointerMove(1800, -80, now); }
    });
    assert.ok(states.indexOf('walk') > 0 && states.indexOf('run') > states.indexOf('walk'));
    assert.ok(frames[270].x - frames[0].x > 200);
    assert.equal(frames.at(-1).scale, 0.65);
    assert.equal(frames.at(-1).hotspot.x, 1024);
    assert.equal(frames.at(-1).hotspot.y, 0);
});

test('左右键与中键分别拍击，命中回调只发送一次并带有正确落点', () => {
    for (const [side, state] of [['left', 'pawLeft'], ['right', 'pawRight'], ['both', 'pawBoth']]) {
        const { states, hits, frames } = simulate(120, 0.95, (c, i) => {
            if (i === 10) c.press(side, 480, 350, now);
        });
        assert.deepEqual(states, ['idle', state, 'idle']);
        assert.equal(hits.length, 1);
        assert.equal(hits[0].side, side);
        assert.ok(close(hits[0].x, 480) && close(hits[0].y, 350));
        assert.equal(frames.some(f => f.pose.fx.impactL > 0), side !== 'right');
        assert.equal(frames.some(f => f.pose.fx.impactR > 0), side !== 'left');
    }
});

for (const hz of [60, 120]) {
    test(hz + ' Hz 静止坐下、趴下、入睡，轻移唤醒', () => {
        const { states, frames } = simulate(hz, 8.4, (c, i) => {
            if (i === 5 * hz) c.pointerMove(489, 350, now);
        });
        assert.deepEqual(states.slice(0, 5), ['idle', 'sit', 'lieDown', 'sleep', 'wake']);
        assert.ok(states.slice(5).includes('walk') && states.at(-1) === 'idle');
        const at = name => (frames.findIndex(f => f.state === name) + 1) / hz;
        assert.ok(Math.abs(at('sit') - CatController.TUNE.sitAfter) <= 2 / hz);
        assert.ok(Math.abs(at('lieDown') - CatController.TUNE.sleepAfter) <= 2 / hz);
        assert.ok(frames[Math.floor(1.8 * hz)].pose.pelvis.y < frames[0].pose.pelvis.y);
        assert.equal(frames[Math.floor(4.8 * hz)].pose.eyes.open, 0);
        console.log(hz, 'Hz · 坐下/趴下/睡着/唤醒（秒）',
            ['sit', 'lieDown', 'sleep', 'wake'].map(k => at(k).toFixed(3)).join('/'));
    });
    test(hz + ' Hz 连续滚动四次换向，跨圈保持翻滚，停止后站稳', () => {
        const { frames, states } = simulate(hz, 4, (c, i) => {
            if (i < hz * 3 && i % (hz / 30) === 0) {
                const dy = Math.floor(i / (hz * 0.6)) % 2 ? 28 : -28;
                c.scroll(-dy / 5, dy, now);
            }
        });
        assert.deepEqual(states, ['idle', 'roll', 'idle']);
        let last = 0, turns = 0, total = 0, peak = 0;
        for (let i = 1; i < hz * 3; ++i) {
            const delta = frames[i].pose.root.pitch - frames[i - 1].pose.root.pitch;
            const d = Math.atan2(Math.sin(delta), Math.cos(delta));
            if (last * d < 0) ++turns;
            if (d) last = d;
            total += Math.abs(d);
            peak = Math.max(peak, Math.abs(d));
        }
        assert.equal(turns, 4);
        assert.ok(total > 2 * tau && peak < 10 / hz);
        console.log(hz, 'Hz · 方向切换', turns, '次，累计旋转', (total / tau).toFixed(2),
            '圈，持续输入期间最大单帧角差', (peak * 360 / tau).toFixed(2) + '°');
    });
}

test('快速急转触发转晕，轻柔往返触发呼噜，结束后均能恢复', () => {
    for (const [amplitude, half, state] of [[120, 8, 'spinFall'], [30, 20, 'purr360']]) {
        const { states } = simulate(120, 4.5, (c, i) => {
            if (i < half * 7) c.pointerMove(480 + amplitude * Math.sin(Math.PI * i / half), 350, now);
        });
        assert.equal(states.filter(s => s === state).length, 1);
        assert.ok(states.slice(states.indexOf(state) + 1).includes('idle'));
    }
});

test('加载开关与喵叫音量事件使用公开入口', () => {
    const load = simulate(120, 1.6, (c, i) => {
        if (i === 10) c.setLoading(true);
        if (i === 110) c.setLoading(false);
    });
    assert.equal(load.frames[70].state, 'loading');
    assert.notEqual(load.frames.at(-1).state, 'loading');
    const voice = simulate(120, 1.6, (c, i) => { if (i === 10) c.meow(0.6); });
    assert.deepEqual(voice.states, ['idle', 'meow', 'idle']);
    assert.equal(voice.voices.length, 1);
    assert.ok(close(voice.voices[0].loud, 0.6));
});

test('抓球时双爪伸展并跟随，松开后解除抓取', () => {
    const { frames } = simulate(120, 2, (c, i) => {
        if (i === 10) assert.ok(c.grab({ height: 24, dy: 18 }));
        if (i > 10 && i < 90) c.pointerMove(480 + i, 350, now);
        if (i === 90) c.drop();
    });
    assert.equal(frames[80].state, 'stretch');
    assert.ok(frames[80].grip.on && frames[80].grip.g > 0.95 && frames[80].grip.x > 520);
    assert.equal(frames.at(-1).grip, null);
});

test('毛线球抛出限速、边缘反弹、重力落地和线头约束', () => {
    const yarn = createYarn(), b = yarn.b, box = yarn.box;
    yarn.bounds(0, 1024, 0, 800, 1, true);
    assert.equal(b.tail.length, 15);
    yarn.carry(box.x1 - 1, b.z, 1 / 60);
    yarn.push(9000, 5000, 400);
    assert.ok(close(Math.hypot(b.vx, b.vz), 1500));
    let bounces = 0, high = 0;
    for (let i = 0; i < 960; ++i) {
        const vy = b.vy;
        yarn.step(1 / 120, false);
        finite(b);
        finite(yarn.center());
        if (i === 0) assert.ok(b.vx < 0);
        if (vy < 0 && b.vy > 0) ++bounces;
        high = Math.max(high, b.y);
        assert.ok(b.x >= box.x0 && b.x <= box.x1 && b.z >= box.z0 && b.z <= box.z1 && b.y >= 0);
        let previous = b;
        for (const knot of b.tail) {
            const length = Math.hypot(knot.x - previous.x, knot.z - previous.z);
            assert.ok(length < b.r * (previous === b ? 0.6 : 0.28));
            previous = knot;
        }
    }
    assert.ok(bounces >= 1 && high > 40);
    assert.equal(Math.hypot(b.y, b.vx, b.vy, b.vz), 0);
    console.log('线头', b.tail.length, '节 · 弹地', bounces, '次 · 最高点', high.toFixed(2), '模型单位');
});

// 只接收上游实际发出的绘制命令，检查数值、填充色和上下文配对。此处不模拟像素输出。
function canvas() {
    const ctx = {
        depth: 0, colors: new Set(), fills: 0,
        getTransform: () => ({ a: 1, b: 0 }),
        save() { this.depth++; },
        restore() { assert.ok(--this.depth >= 0); },
        fill() { this.fills++; this.colors.add(this.fillStyle); }
    };
    for (const key of ['beginPath', 'moveTo', 'lineTo', 'closePath', 'stroke', 'clip', 'arc', 'ellipse',
        'setTransform', 'translate', 'scale', 'transform', 'rotate', 'clearRect', 'quadraticCurveTo', 'bezierCurveTo']) {
        ctx[key] = (...args) => {
            for (const n of args) assert.ok(typeof n === 'boolean' || Number.isFinite(n), key);
        };
    }
    return { ctx, style: {}, getContext: () => ctx, cloneNode: canvas };
}

test('腊肠犬张嘴时每个下颌轮廓点坐标都有效', () => {
    const old = CatRig.coat, species = CatClips.animal;
    try {
        CatRig.coat = 'dachshund';
        CatClips.animal = CatRig.animal;
        const controller = CatController.create({heading:0.35,scale:0.64});
        controller.trigger('spinFall');
        let p;
        for (let i=1; i<=153; i++) p=controller.update(1/60,i*1000/60);
        p.pose.mouth.open = 0.8;
        const {ctx}=canvas();
        CatRig.draw(ctx,p.pose,{x:80,y:112,scale:.64,view:[-590,-415,880,500]});
        assert.equal(ctx.depth,0);
        assert.ok(ctx.fills>0);
    } finally { CatRig.coat = old; CatClips.animal = species; }
});

test('两种毛色的全部动作均发出有效绘制命令，实际填色与所选毛色一致', () => {
    for (const coat of ['black', 'orange']) {
        CatRig.coat = coat;
        for (const name of names) {
            const { ctx } = canvas();
            const clip = clips[name];
            CatRig.draw(ctx, poseAt(clip, Math.floor(clip.frames / 2), tau / 8),
                { x: 480, y: 350, scale: 0.6, view: [0, 0, 1024, 800] });
            assert.equal(ctx.depth, 0, name);
            assert.ok(ctx.colors.has(CatRig.COATS[coat].fur), name + ' ' + coat);
        }
    }
});

test('desktop.js 的真实输入入口驱动拖球、抛出、独立淡出、状态消息与停止', () => {
    assert.equal(tags.at(-1),'desktop.js');
    const catCanvas = canvas(), messages = [];
    let ballCanvas, next, serial = 0;
    Object.assign(world, {
        innerWidth: 1024, innerHeight: 800, devicePixelRatio: 2, window: world,
        document: { querySelector: () => catCanvas, body: { append: c => { ballCanvas = c; } } },
        webkit: { messageHandlers: { status: { postMessage: m => messages.push(m) } } },
        requestAnimationFrame(fn) { assert.equal(next, undefined); next = fn; return ++serial; },
        cancelAnimationFrame(id) { assert.equal(id, serial); next = undefined; }
    });
    load('desktop.js');
    assert.deepEqual(messages, ['ready']);
    const input = (x, action) => world.input(x, 350, 'black', 0.6, action, 0, 0);
    function tick() {
        const fn = next;
        next = undefined;
        fn(now += 1000 / 60);
        assert.equal(catCanvas.ctx.depth, 0);
        assert.equal(ballCanvas.ctx.depth, 0);
    }
    input(310, '');
    tick();
    assert.equal(messages[1], 'drawn');
    assert.equal(catCanvas.width, 300);
    assert.ok(catCanvas.ctx.fills > 0);
    for (let i = 1; i <= 28; ++i) {
        input(310 + 11 * i, 'drag');
        tick();
    }
    assert.ok(ballCanvas.ctx.fills > 0 && !ballCanvas.hidden);
    assert.equal(ballCanvas.style.opacity, 1);
    const heldAt = ballCanvas.style.transform;
    input(618, 'drop');
    for (let i = 0; i < 36; ++i) tick();
    assert.notEqual(ballCanvas.style.transform, heldAt);
    assert.ok(ballCanvas.style.opacity > 0 && ballCanvas.style.opacity < 1);
    for (let i = 0; i < 20; ++i) tick();
    assert.equal(ballCanvas.hidden, true);
    while (serial < 220) tick();
    assert.equal(messages.filter(m => m === 'drawn').length, 1);
    assert.ok(messages.some(m => /^fps \d+\.\d worstMs \d+\.\d$/.test(m)));
    world.stopCat();
    assert.equal(next, undefined);
    assert.equal(ballCanvas.hidden, true);
});

test('全部 66 种外观及 12 种模型的 16 动作八方向逐帧求解',()=>{
    const groups=vm.runInContext('Object.entries(CatColours)',world);
    assert.equal(groups.length,12);
    const catalog=fs.readFileSync(path.resolve(__dirname,'../Sources/PetModel.swift'),'utf8');
    let count=0, shapes=0;
    for(const [animal,coats] of groups) {
        for(const coat of coats) {
            assert.ok(catalog.includes('("'+coat+'",'));
            CatRig.coat=coat;
            assert.equal(CatRig.animal,animal);
            shapes++;
        }
        CatClips.animal=animal;
        for(const clip of Object.values(clips)) for(let h=0;h<8;h++) for(let i=0;i<clip.frames;i++){
            const yaw=h*Math.PI/4;
            const pose=clip.pose(i/clip.frames,yaw); pose.root.yaw+=yaw;
            const sk=CatRig.solve(pose);
            finite(pose); finite(sk);
            for(const leg of legs) point(sk[leg].foot);
            count++;
        }
    }
    assert.equal(shapes,66); assert.equal(count,42816);
    console.log('逐帧求解',count,'组');
});
console.log('Cat Cursor 离屏测试全部通过，共', passed, '组');
