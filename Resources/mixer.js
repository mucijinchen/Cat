// Cat Cursor 0.1.0, adapted from the local overlay's audio block.
// Decode the supplied recordings in memory. Route all voices through the UI gain.
CatSounds.voices.spider = { loud: ['thump1','thump2','thump3'], soft:['thumplow1','thumplow2'], happy:'purr', sleep:'hamsleep', again:0.36 };
const animal = () => CatRig.ANIMALS[CatRig.animal];
const sound = (() => {
  const buf = {}, loops = {}, last = {}; let on = false, ctx = null, fall = null, turn = 0, sleepAt = 0;
  let master, meter, mutedTest = false, volume = 0.65, generation = 0;
  const playing = new Set();
  function reset() {
    generation++;
    window.catPCM?.stop(0);window.catPCM?.stop(1);
    for (const src of playing) { try { src.stop(); } catch {} }
    playing.clear(); fall = null;
    for (const key in loops) delete loops[key];
    for (const key in last) delete last[key];
  }
  function later(fn, delay, ...args) {
    const active = generation;
    setTimeout(() => { if (active === generation && on) fn(...args); }, delay);
  }
  function set(v, level = volume, test = false) {
    volume = Math.max(0, Math.min(1, level)); mutedTest = test;
    if (master) master.gain.value = test ? 0 : volume;
    on = v && !!window.AudioContext;
    if (!on) { reset(); if (ctx) ctx.suspend(); return; }
    if (!ctx) {
      // A Windows CI worker may have no output device. Exercise the real
      // graph with Chromium's silent sink and inspect samples before the gain.
      if (test && window.chrome?.webview) {
        try { ctx = new AudioContext({sinkId:{type:'none'}}); } catch {}
      }
      if (!ctx) ctx = new AudioContext();
      master = ctx.createGain(); master.gain.value = mutedTest ? 0 : volume;
      meter = ctx.createAnalyser(); meter.fftSize = 2048;
      meter.connect(master).connect(ctx.destination);
      // Prioritize rolling and the active voice. Limit decode work per task
      // so startup input can be processed between batches, even on older WebKit.
      const voiceSet = mine();
      const queue = [...new Set(['roll','pat','pats',...voiceSet.loud,...voiceSet.soft,
        ...Object.keys(CatSounds)])].filter(n=>typeof CatSounds[n]==='string');
      function decodeBatch() {
        for(let i=0; i<3 && queue.length; i++) {
          const n=queue.shift(), base64=CatSounds[n];
          let bytes;
          if (Uint8Array.fromBase64) bytes=Uint8Array.fromBase64(base64);
          else {
            const raw=atob(base64);
            bytes=new Uint8Array(raw.length);
            for(let j=0;j<raw.length;j++) bytes[j]=raw.charCodeAt(j);
          }
          ctx.decodeAudioData(bytes.buffer, a=>{buf[n]=a;}, ()=>{});
        }
        if(queue.length) setTimeout(decodeBatch,20);
      }
      decodeBatch();
    }
    ctx.resume();
  }
  const fallback = () => window.catPCM && ctx.state !== 'running';
  const ready = (n) => on && (ctx.state === 'running' || fallback()) && buf[n];
  const voice = () => ({ orange: 0.88, black: 1.06 }[CatRig.coat] || 1);          // the orange cat is the bigger one
  const mine = () => CatSounds.voices[CatRig.animal] || CatSounds.voices[animal().kind] || CatSounds.voices.cat;
  function node(n, rate, gain) { const s = ctx.createBufferSource(), v = ctx.createGain(); s.buffer = buf[n]; s.playbackRate.value = rate; v.gain.value = gain; s.connect(v).connect(meter); playing.add(s); s.onended = () => playing.delete(s); return { s, g: v }; }
  function play(n, { rate = 1, gain = 1, vary = 0.1, gap = 0.04, group = n } = {}) { // once; gap: not again within so many seconds
    if (!ready(n)) return null;
    const now=performance.now()/1000;
    if (now-last[group]<gap) return null;
    last[group]=now;
    rate*=1+(Math.random()-.5)*vary;
    if (fallback()) return window.catPCM.start(buf[n],rate,volume*gain);
    const v = node(n,rate,gain); v.s.start(); return v;
  }
  function loop(n, want, rate, fade, out) { // fades in while wanted, fades out when not
    let L = loops[n];
    const t = ctx.currentTime;
    if (L?.native) {
      if (!want || !fallback() || L.level!==volume) { L.native.stop(); delete loops[n]; }
      return;
    }
    if (L && fallback()) {
      // WebView2 can suspend in the middle of a roll. Retire the old
      // source before handing the same loop to the Windows output.
      L.s.stop(); playing.delete(L.s); delete loops[n]; L = null;
    }
    if (want && !L && ready(n)) {
      if (fallback()) {
        loops[n]={native:window.catPCM.start(buf[n],rate,volume,CatSounds.loops[n]),level:volume};
        return;
      }
      const v = loops[n] = node(n, rate, 0), [a, len] = CatSounds.loops[n]; v.s.loop = true; v.s.loopStart = a; v.s.loopEnd = a + len;
      v.g.gain.setValueAtTime(0, t); v.g.gain.linearRampToValueAtTime(1, t + fade); v.s.start(t, a);
    } else if (!want && L) { L.g.gain.cancelScheduledValues(t); L.g.gain.setTargetAtTime(0, t, out / 3); L.s.stop(t + out * 2); delete loops[n]; }
  }
  let request = 0;
  function meow(loud) {
    if (!on) return;
    if (ctx.state!=='running') ctx.resume();
    const id=++request, coat=CatRig.coat, delay=(mine().wait||0)*1000;
    const deadline=performance.now()+delay+420;
    function attempt() {
      if (request!==id || !on || CatRig.coat!==coat || performance.now()>deadline) return;
      const v=mine(), group=loud?v.loud:v.soft;
      if (!group.some(ready)) { later(attempt,20); return; }
      call(loud);
    }
    if (delay) later(attempt,delay); else attempt();
  }      // the rabbit lifts its foot first
  function call(loud) {
    const v = mine(), L = (loud?v.loud:v.soft).filter(ready);
    if (!L.length) return;
    const pick = loud ? L[turn = (turn + 1 + Math.floor(Math.random() * 2)) % L.length] : L[Math.floor(Math.random() * L.length)];
    if (play(pick, { rate: voice(), gap: loud ? 0.7 : 0.35, group: 'meow' }) && loud && v.again) later(play, v.again * 1000, L[(turn + 1) % L.length], { gain: 0.8 });   // barks are short: two in one breath, as the mouth does
  }
  const paw = (side) => play(side === 'both' ? 'pats' : 'pat', { vary: 0.16 });
  function change(s, prev) {
    if (s === 'stretch') play('rub'); else if (prev === 'stretch' && s !== 'spinFall') play('drop');
    if (s === 'spinFall') fall = play('fall', { vary: 0 }); if (s === 'sleep') sleepAt = performance.now();
  }
  function frame(s) { // the long ones follow what the cat is doing; '' when it is out of sight
    if (!ctx) return;
    const v = mine(), want = { purr360: v.happy, roll: 'roll', sleep: performance.now() - sleepAt < 14000 && v.sleep }[s];   // a sleeper goes quiet after a while
    for (const n in loops) if (n !== want) loop(n, false, 1, 0, n === 'roll' ? 0.12 : s ? 0.6 : 0.05);
    if (want) loop(want, true, want === 'roll' ? 1 : voice(), { purr360: 0.35, roll: 0.08, sleep: 1.2 }[s]);
    if (!s && fall) { (fall.s || fall).stop(); fall = null; }
  }
  return { set, meow, paw, change, frame, reset,
    preview() { play(mine().happy, { rate:voice(), vary:0 }); },
    diagnostics() {
      const data = new Float32Array(2048); meter?.getFloatTimeDomainData(data);
      return {decoded:Object.keys(buf).length, running:ctx?.state==='running', muted:master?.gain.value===0,
        peak:data.reduce((a,b)=>Math.max(a,Math.abs(b)),0), loops:Object.keys(loops)};
    }
  };
})();

