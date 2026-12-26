// Cat Cursor 0.1.0, adapted from the local overlay's audio block.
// Decode the supplied recordings in memory. Route all voices through the UI gain.
CatSounds.voices.spider = { loud: ['thump1','thump2','thump3'], soft:['thumplow1','thumplow2'], happy:'purr', sleep:'hamsleep', again:0.36 };
const animal = () => CatRig.ANIMALS[CatRig.animal];
const sound = (() => {
  const buf = {}, loops = {}, last = {}; let on = false, ctx = null, fall = null, turn = 0, sleepAt = 0;
  let master, meter, mutedTest = false, volume = 0.65, generation = 0;
  const playing = new Set(), automaticSources = new Set();
  let automaticPCM = null;
  let previewSource = null;
  function reset() {
    generation++;
    window.catPCM?.stop(0);window.catPCM?.stop(1);
    for (const src of playing) { try { src.stop(); } catch {} }
    playing.clear(); automaticSources.clear();
    automaticPCM = fall = previewSource = null;
    for (const key in loops) delete loops[key];
    for (const key in last) delete last[key];
  }
  function later(fn, delay, ...args) {
    const active = generation;
    setTimeout(() => { if (active === generation && on) fn(...args); }, delay);
  }
  function changeState(method) {
    // A system interruption can reject resume/suspend even on a live graph.
    try { ctx[method]()?.catch?.(()=>{}); } catch {}
  }
  function set(v, level = volume, test = false) {
    volume = Math.max(0, Math.min(1, level)); mutedTest = test;
    // A closed audio graph cannot resume. On the next activation replace
    // it and ignore any pending decodes owned by the previous context.
    if (ctx?.state === 'closed') {
      reset();
      ctx = master = meter = null;
      for (const n in buf) delete buf[n];
    }
    if (master) master.gain.value = test ? 0 : volume;
    on = v && !!window.AudioContext;
    if (!on) { reset(); if (ctx) changeState('suspend'); return; }
    if (!ctx) {
      // A Windows CI worker may have no output device. Exercise the real
      // graph with Chromium's silent sink and inspect samples before the gain.
      if (test && window.chrome?.webview) {
        try { ctx = new AudioContext({sinkId:{type:'none'}}); } catch {}
      }
      try {
        if (!ctx) ctx = new AudioContext();
        master = ctx.createGain(); master.gain.value = mutedTest ? 0 : volume;
        meter = ctx.createAnalyser(); meter.fftSize = 2048;
        meter.connect(master).connect(ctx.destination);
      } catch {
        // Audio creation can fail before the first pointer sample. Leave
        // visuals usable and retry the graph on the next sound activation.
        try { ctx?.close?.()?.catch?.(()=>{}); } catch {}
        ctx = master = meter = null;
        on = false;
        return;
      }
      // Prioritize rolling and the active voice. Limit decode work per task
      // so startup input can be processed between batches, even on older WebKit.
      const graph = ctx, voiceSet = mine();
      const queue = [...new Set(['roll','pat','pats',...voiceSet.loud,...voiceSet.soft,
        ...Object.keys(CatSounds)])].filter(n=>typeof CatSounds[n]==='string');
      function decodeBatch() {
        if (graph !== ctx) return;
        for(let i=0; i<3 && queue.length; i++) {
          const n=queue.shift(), base64=CatSounds[n];
          // Some engines reject bad data before returning a promise.
          try {
            let bytes;
            if (Uint8Array.fromBase64) bytes=Uint8Array.fromBase64(base64);
            else {
              const raw=atob(base64);
              bytes=new Uint8Array(raw.length);
              for(let j=0;j<raw.length;j++) bytes[j]=raw.charCodeAt(j);
            }
            graph.decodeAudioData(bytes.buffer, a=>{if (graph === ctx) buf[n]=a;}, ()=>{})?.catch?.(()=>{});
          } catch { /* skip this recording and continue the batch */ }
        }
        if(queue.length) setTimeout(decodeBatch,20);
      }
      decodeBatch();
    }
    changeState('resume');
  }
  const fallback = () => window.catPCM && ctx.state !== 'running';
  const ready = (n) => on && (ctx.state === 'running' || fallback()) && buf[n];
  const voice = () => ({ orange: 0.88, black: 1.06 }[CatRig.coat] || 1);          // the orange cat is the bigger one
  const mine = () => CatSounds.voices[CatRig.animal] || CatSounds.voices[animal().kind] || CatSounds.voices.cat;
  function node(n, rate, gain) { const s = ctx.createBufferSource(), v = ctx.createGain(); s.buffer = buf[n]; s.playbackRate.value = rate; v.gain.value = gain; s.connect(v).connect(meter); playing.add(s); s.onended = () => { playing.delete(s); automaticSources.delete(s); }; return { s, g: v }; }
  function play(n, { rate = 1, gain = 1, vary = 0.1, gap = 0.04, group = n, replace = null } = {}) { // once; gap: not again within so many seconds
    if (!ready(n)) return null;
    const now=performance.now()/1000;
    if (now-last[group]<gap) return null;
    last[group]=now;
    // Retire the active preview only after a replacement has passed the
    // readiness and anti-repeat checks. Normal effects stay independent.
    if (replace?.s) {
      if (playing.has(replace.s)) replace.s.stop();
    } else replace?.stop();
    rate*=1+(Math.random()-.5)*vary;
    if (fallback()) return window.catPCM.start(buf[n],rate,volume*gain);
    const v = node(n,rate,gain); v.s.start(); return v;
  }
  function loop(n, want, rate, fade, out) { // fades in while wanted, fades out when not
    let L = loops[n];
    const t = ctx.currentTime;
    if (L?.native) {
      if (want && fallback() && L.level === volume) return;
      L.native.stop();
      delete loops[n];
      L = null;
    } else if (L && fallback()) {
      // A suspended Web Audio clock cannot finish a fade. Stop before switching.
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
  let request = 0, automaticVoice = false;
  // A silent volume change cancels a delayed call without booking a voice slot.
  function silenceVoice() {
    ++request;
    delete last.meow;
    stopAutomaticSources();
  }
  // Once a call has reached the audio graph, invalidating JS timers alone
  // cannot stop a queued offline PCM render or an already-started voice.
  function stopAutomaticSources() {
    for (const src of automaticSources) {
      try { src.stop(); } catch {}
      playing.delete(src);
    }
    automaticSources.clear();
    automaticPCM?.stop();
    automaticPCM = null;
  }
  function cancelAutomaticVoice() {
    if (automaticVoice) silenceVoice();
    else stopAutomaticSources();
  }
  function playVoice(n, options) {
    const source = play(n,options);
    if (automaticVoice && source) {
      if (source.s) automaticSources.add(source.s);
      else automaticPCM = source;
    }
    return source;
  }
  function meow(loud, automatic = false) {
    if (!on) return;
    automaticVoice = automatic;
    if (ctx.state!=='running') changeState('resume');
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
    if (playVoice(pick, { rate: voice(), gap: loud ? 0.7 : 0.35, group: 'meow' }) && loud && v.again) {
      const id=request, coat=CatRig.coat, next=L[(turn + 1) % L.length];
      later(()=>{if (id===request && coat===CatRig.coat) playVoice(next,{gain:0.8});},v.again*1000);
    }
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
  let previewRequest = 0;
  function preview() {
    if (!on) return;
    const id = ++previewRequest, coat = CatRig.coat, n = mine().happy;
    const deadline = performance.now() + 420;
    if (!n) return;
    if (ctx.state !== 'running') changeState('resume');
    function attempt() {
      if (!on || id !== previewRequest || coat !== CatRig.coat || performance.now() > deadline) return;
      if (!ready(n)) { later(attempt, 20); return; }
      const next = play(n, { rate:voice(), vary:0, replace:previewSource });
      if (next) previewSource = next;
    }
    attempt();
  }
  return { set, meow, silenceVoice, cancelAutomaticVoice, paw, change, frame, reset, preview,
    diagnostics() {
      const data = new Float32Array(2048); meter?.getFloatTimeDomainData(data);
      return {decoded:Object.keys(buf).length, running:ctx?.state==='running', muted:master?.gain.value===0,
        peak:data.reduce((a,b)=>Math.max(a,Math.abs(b)),0), loops:Object.keys(loops)};
    }
  };
})();

