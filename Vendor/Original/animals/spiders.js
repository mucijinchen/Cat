/* Three spiders: jumping spider, tarantula, black widow. Plain script, loaded after rig.js and clips.js (see source/SPEC.md, "Other animals").
   The rig knows four legs, so: its skull is the front of the body (cephalothorax: eyes, spinner and hips sit on it), the abdomen and the eight legs are
   `lumps`, and its own legs, tail and ears are shrunk and hidden inside. Outline, shadow, eyes and effects are the rig's.
   Legs: two sets of four take turns (L1 R2 L3 R4, then R1 L2 R3 L4), as real spiders walk. Each set copies the step of one of the rig's feet, which the
   controller keeps still on the floor, so all eight stand still; the hind ones of a set lift first (wave). Channels of the pose that a spider has no use for carry the rest, so the controller blends them:
   tail.wave = legs drawn in (0..1), tail.ground = 0 while running, tail.lift = front legs on something (stretchAt), earL/earR.splay = that front leg strikes,
   earL/earR.pitch = that feeler lifts, tail.curlSide / curlUp = the abdomen swings after the body, mouth.open = drumming (head.x is the beat). */
(function (g) {
  'use strict';
  const node = typeof require !== 'undefined';
  const Rig = g.CatRig || (node ? require('../../../source/src/rig.js') : null), Clips = g.CatClips || (node ? require('../../../source/src/clips.js') : null);
  const { sin, cos, sqrt, max, min, abs, PI, hypot, acos, atan2 } = Math, TAU = PI * 2, W = [255, 255, 255], PALE = '#A79E92', RED = '#7A1E2A', T = Clips.tools, { clamp, mix, ss, bump, win, clone, over, seq, DEG } = T;
  const LETTERS = { T: [8, [[-0.2, 0.3], [8.3, -0.1]], [[4.2, 0.2], [3.9, 10.3]]], A: [8.8, [[-0.2, 10.2], [4.3, -0.4], [8.9, 10]], [[1.7, 6.8], [7.2, 6.5]]],
    P: [7, [[0.4, 10.3], [0.2, 0]], [[0.1, 0.2], [4.4, -0.1], [6.6, 1.2], [6.8, 3.4], [5.2, 5.2], [0.4, 5.8]]] };
  const C0 = { x: 0, y: 29.5, z: 14 }, P0 = { x: 0, y: 28, z: -16.5 };                 // where the clips have chest and pelvis of a standing cat
  const LEGS = [0, 1, 2, 3].flatMap((i) => [{ i, s: 1, A: i % 2 === 0 }, { i, s: -1, A: i % 2 === 1 }]);      // L1 R1 L2 R2 ...; A = which set

  // ================================================================ skeleton
  // the knee rounded off: two points a quarter of the way to its neighbours (cut() below does the same). L = [[point, radius], ...]
  const round = (L) => L.flatMap((q, i) => i !== 1 ? [q] : [L[i - 1], L[i + 1]].map((o) => [{ x: mix(q[0].x, o[0].x, 0.24), y: mix(q[0].y, o[0].y, 0.24), z: mix(q[0].z, o[0].z, 0.24) }, mix(q[1], o[1], 0.24)]));
  // how far one of the rig's feet has been moved from its place (nx, nz), as a turn and a slide. One foot
  // cannot tell how much of a sidestep was a turn; a fifth slides least (measured), and walking straight on it is exact anyway
  const drive = (L, nx, nz) => { const a = clamp(0.2 * (nx - L.x) / nz, -0.4, 0.4), c = cos(a), s = sin(a); return { a, x: L.x - nx * c + nz * s, z: L.z - nx * s - nz * c, y: L.y }; };
  const blend = (p, q, k) => ({ a: mix(p.a, q.a, k), x: mix(p.x, q.x, k), z: mix(p.z, q.z, k), y: mix(p.y, q.y, k) });
  // three bones a, b, c in one upright plane through hip and foot. The last one leans; the knee is always on the back side of the line hip - ankle, so it cannot flip
  function bones(API, hip, foot, out, [a, b, c], swing = 0) {      // swing: the knee moves out sideways, clear of the face
    const { V, add, sub, nrm, len, cross, dot, lerpV } = API, h = nrm(V(foot.x - hip.x + out.x * 7, 0, foot.z - hip.z + out.z * 7)), side = V(h.z, 0, -h.x), R = (a + b) * 0.995;
    let d = sub(foot, hip), L = len(d); if (L > R + c * 0.99) { foot = add(hip, d, (R + c * 0.99) / L); d = sub(foot, hip); }
    const to = nrm(d, V(0, -1, 0)), lean = nrm(V(-h.x * 0.42, 1, -h.z * 0.42)), at = (k) => add(foot, nrm(lerpV(lean, V(-to.x, -to.y, -to.z), k), lean), c);
    let k = 0; if (len(sub(at(0), hip)) > R) { let u = 1; for (let i = 0; i < 12; i++) { const m = (k + u) / 2; if (len(sub(at(m), hip)) > R) k = m; else u = m; } k = u; }      // out of reach: stretch it, no more than needed
    let ank = at(k), e = sub(ank, hip), D = len(e); const lo = abs(a - b) + 0.5; if (D < lo) { ank = add(hip, nrm(add(e, h, 1.5 * (lo - D)), h), lo); e = sub(ank, hip); D = lo; }
    const n = nrm(e), x = clamp((a * a - b * b + D * D) / (2 * D), -a, a), u0 = cross(n, side), up = nrm(add(u0, side, dot(out, side) * swing), V(0, 1, 0));      // square to each other: they never cancel out
    return [hip, add(add(hip, n, x), up, sqrt(max(0, a * a - x * x))), ank, foot];
  }
  function turn(p, yaw, pitch, roll) { // as the rig turns: roll, pitch, yaw
    const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch), cr = cos(roll), sr = sin(roll), x = p.x * cr - p.y * sr, y1 = p.x * sr + p.y * cr, y = y1 * cp - p.z * sp, z = y1 * sp + p.z * cp;
    return { x: x * cy + z * sy, y, z: -x * sy + z * cy };
  }

  function posed(S) {
    return (p, API) => {
      for (const k in LETTERS) if (!API.LETTERS[k]) API.LETTERS[k] = LETTERS[k];
      S.api = API; p = clone(p); const { V, add } = API, T0 = p.tail, H = p.head, ch = p.chest, pe = p.pelvis;
      const grip = ss(0.4, 1, T0.lift), fold = clamp(T0.wave), ball = ss(0.85, 1, fold), run = 1 - clamp(T0.ground), hitL = ss(0.45, 0.8, p.earL.splay), hitR = ss(0.45, 0.8, p.earR.splay), cry = clamp(p.mouth.open);
      // body
      const yaw = clamp(H.yaw, -1, 1) * S.look, pitch = H.pitch * 0.8, roll = H.roll * 0.7 + (ch.roll || 0) * 0.5;
      const c = V(ch.x - C0.x, max(S.low[0], S.c[0] + (ch.y - C0.y) * S.bob + 7 * grip), S.c[1] + (ch.z - C0.z) * 0.7), local = (x, y, z) => { const q = turn({ x, y, z }, yaw, pitch, roll); return V(c.x + q.x, c.y + q.y, c.z + q.z); };
      const w = local(0, -2, -S.skull[2] * 0.8), ay = clamp(T0.side * 0.3 + T0.curlSide * 0.22, -0.5, 0.5) + yaw * 0.25, ap = clamp(T0.curlUp * S.tip, -1.3, 0.9);      // the waist, and the abdomen hanging on it
      const ab = S.belly.map(([z, y, r]) => { const q = turn({ x: 0, y: y + (pe.y - P0.y) * S.bob - (ch.y - C0.y) * S.bob * 0.5, z: z * (1 - 0.12 * fold - 0.45 * ball) }, ay, ap, (pe.roll || 0) * 0.6); return { p: V(w.x + q.x + (pe.x - ch.x) * 0.6, w.y + q.y, w.z + q.z + (pe.z - P0.z) * 0.3), r }; });
      const dip = max(0, ...ab.map((b) => b.r * 0.94 - b.p.y)) * (1 - ss(0.3, 1.2, abs(p.root.roll) + abs(p.root.pitch))); for (const b of ab) b.p.y += dip;
      // feet
      const s2 = drive(p.legBL, 9.3, -17), s3 = drive(p.legBR, -9.3, -17), fr = hitL > hitR ? drive(p.legFR, -7.5, 22) : drive(p.legFL, 7.5, 22), B = blend(s3, fr, run * (1 - min(hitL, hitR))), A = s2;
      const drum = cry * 24, M = p.fx.meow || 0, loud = M ? clamp(p.fx.loud || 0) : 1,
        beat = cry * (clamp(H.x / 0.5, -1.2, 1.2) + (1 - loud) * 0.7 * clamp((p.mouth.open / (max(M, 0.05) * (0.62 + 0.38 * loud)) - 1) / 0.07, -1, 1)), over = ss(1.9, 2.8, abs(p.root.roll));      // a quiet cry shakes only the mouth: that is the beat then
      const legs = LEGS.map(({ i, s, A: isA }) => {
        const f = S.feet[i], m = isA ? A : B, k = cos(m.a), n = sin(m.a), al = S.hips[i], ha = V(s * sin(al), 0, cos(al)), hip = local(ha.x * S.skull[0] * 0.68, -S.skull[1] * 0.3, ha.z * S.skull[2] * 0.68);
        const o = turn({ x: ha.x, y: 0, z: ha.z }, yaw, 0, 0), x = s * f[0], z = f[1], tuck = V(c.x + ha.x * mix(S.skull[0] + S.tuck, S.skull[0] * 0.68 + 4, ball), 0, c.z + ha.z * mix(S.skull[2] + S.tuck, S.skull[2] * 0.68 + 4, ball));
        let hit = 0, q = V(mix(x * k - z * n + m.x, tuck.x, fold), m.y * S.lift * (1 + S.wave * (i - 1.5) * clamp(-m.z / 12, -1, 1)), mix(x * n + z * k + m.z, tuck.z, fold));
        if (i === 0) {
          const L = s > 0 ? p.legFL : p.legFR; hit = max(grip, s > 0 ? hitL : hitR);
          q.y += (drum + 9 * s * beat) * (1 - hit); q.z += 0.35 * drum * (1 - hit); q.x += s * 16 * over; q.z -= 6 * over;      // on its back they open, to show the eyes
          q = API.lerpV(q, V(L.x + s * mix(S.wide, S.wide * 0.4, ss(26, 40, L.z)), L.y, L.z + 1.8), hit);      // up beside the face and down round it, not across the eyes q = add(hip, API.sub(q, hip), 1 + (S.reach - 1) * hit * (1 - grip) * ss(5, 35, q.y));      // long legs reach further out when raised
        }
        q.y += S.r[i][3];
        return { i, s, j: bones(API, hip, q, V(s, 0, 0), S.legs[i], hit * mix(1.3, S.elbow, i ? 0 : ss(24, 8, q.y - S.r[i][3])) + 0.3 * ball + (i ? 0 : grip)), r: S.r[i], bones: S.legs[i] };
      });
      const feel = [1, -1].map((s) => { const e = clamp((s > 0 ? p.earL : p.earR).pitch, -0.3, 1.2), [x, y, z, l0] = S.feel, l = l0 * (1 - 0.65 * ball); return [local(s * x, y, z), local(s * (x + 1.5), y - l * 0.35 + e * 6, z + l * 0.62), local(s * (x + 0.5), y - l + e * 11, z + l * 0.72 + e * 3)]; });
      const R = p.root, tilt = ss(0.02, 0.15, abs(sin(R.roll / 2)) + abs(sin(R.pitch / 2))), pv = R.pivotY || 0;      // turned over: no leg reaches through the floor
      if (tilt) R.y += tilt * max(0, ...legs.flatMap((l) => l.j.map((q, n) => l.r[n] - pv - R.y - turn({ x: q.x, y: q.y - pv, z: q.z }, 0, R.pitch, R.roll).y)));
      p.sp = { c, ab, legs, feel, cry };
      // what is left for the rig
      Object.assign(H, { x: c.x, y: c.y, z: c.z, yaw, pitch, roll }); Object.assign(ch, c, { roll: 0 }); Object.assign(pe, add(w, V(0, 0, -5)), { roll: 0 });
      for (const l of ['legFL', 'legFR', 'legBL', 'legBR']) Object.assign(p[l], { x: c.x, y: c.y - 8, z: c.z, curl: 0 });
      Object.assign(T0, { lift: 0, side: 0, curlUp: 0, curlSide: 0, wave: 0, phase: 0, ground: 0 });
      p.eyes.open = min(p.eyes.open, 1.1);
      return p;
    };
  }

  // abdomen, legs and feelers as rows of balls. The feet the callers ask for (floor stars, dragging) are the real ones
  const NAMES = { legFL: 0, legFR: 1, legBL: 6, legBR: 7 };
  const world = (sk, p) => { const F = sk._.F, m = (v) => F.pt(v), s = p.sp; return { ab: s.ab.map((b) => ({ p: m(b.p), r: b.r })), legs: s.legs.map((l) => Object.assign({}, l, { j: l.j.map(m) })), feel: s.feel.map((l) => l.map(m)) }; };
  const lumps = (S) => (sk, p, API) => {
    const w = sk.spider = world(sk, p); S.hid = [];
    for (const n in NAMES) { const j = w.legs[NAMES[n]].j, L = sk[n]; S.hid.push([L, { hip: L.hip, knee: L.knee, paw: L.paw, foot: L.foot, toe: L.toe }]); L.hip = j[0]; L.knee = j[1]; L.paw = j[2]; L.foot = L.toe = j[3]; }
    return [w.ab.map((b) => ({ p: b.p, r: b.r })), ...w.legs.map((l) => round(l.j.map((q, n) => [q, l.r[n]])).map(([p, r]) => ({ p, r, free: true }))), ...w.feel.map((l) => l.map((q, n) => ({ p: q, r: S.feelR[n], free: true })))];
  };

  // ================================================================ paint: from the back to the front, each part with a thin line where it crosses another
  const taper = (ctx, a, ra, b, rb) => { // two discs and what lies between them
    const d = hypot(b.x - a.x, b.y - a.y), t = atan2(b.y - a.y, b.x - a.x), k = acos(clamp((ra - rb) / max(d, 1e-3), -1, 1));
    if (d <= abs(ra - rb)) { const [c, r] = ra > rb ? [a, ra] : [b, rb]; ctx.moveTo(c.x + r, c.y); ctx.arc(c.x, c.y, r, 0, TAU); return; }
    ctx.moveTo(a.x + ra * cos(t + k), a.y + ra * sin(t + k)); ctx.arc(a.x, a.y, ra, t + k, t - k + TAU); ctx.arc(b.x, b.y, rb, t - k, t + k); ctx.closePath();
  };
  const cut = (P, R, a, b) => { // the stretch a .. b of a jointed tube; 1.5 = the middle of the second bone
    const at = (u) => { const i = min(P.length - 2, u | 0), k = u - i; return [{ x: mix(P[i].x, P[i + 1].x, k), y: mix(P[i].y, P[i + 1].y, k) }, mix(R[i], R[i + 1], k)]; }, L = [at(a)];
    for (let i = Math.ceil(a); i < b; i++) if (i) for (const u of [i - 0.24, i + 0.24]) if (u > a && u < b) L.push(at(u)); L.push(at(b)); return L;
  };
  const tube = (ctx, L, col, w = 0) => { ctx.fillStyle = col; ctx.beginPath(); for (let i = 1; i < L.length; i++) taper(ctx, L[i - 1][0], L[i - 1][1] + w, L[i][0], L[i][1] + w); ctx.fill(); };
  const belt = (ctx, P, R, a, b, col) => { // a band wrapped round a leg from a to b: a little narrower than the leg, so that its edges run on past it
    const [[p], [m, r], [q]] = [a, (a + b) / 2, b].map((u) => cut(P, R, u, u)[0]), l = hypot(q.x - p.x, q.y - p.y) || 1, x = (q.x - p.x) / l, y = (q.y - p.y) / l, h = max(l / 2, r * 0.4), w = r - 0.5;
    const at = (k, n) => [m.x + x * k - y * n, m.y + y * k + x * n], c = r * 0.6; ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(...at(-h, w)); ctx.quadraticCurveTo(...at(c - h, 0), ...at(-h, -w)); ctx.lineTo(...at(h, -w)); ctx.quadraticCurveTo(...at(h + c, 0), ...at(h, w)); ctx.closePath(); ctx.fill();
  };
  // a flat mark on the abdomen: corners [0 = top of the middle ball .. 1 = top of the last one, before and after that tilted over the end, 1.6 to a unit; angle to the side], what is turned away runs along the edge
  function mark(ctx, API, ab, up, pts, col) {
    const { V, add, sub, nrm, cross, dot, lerpV, project } = API, n = ab.length - 1, ax = nrm(sub(ab[0].p, ab[n].p)), side = nrm(cross(up, ax)), top = cross(ax, side), eye = V(0, API.SE, API.CE), L = [], N = pts.length; let first = -1;
    for (let i = 0; i < N * 5; i++) {
      const p = pts[i / 5 | 0], q = pts[((i / 5 | 0) + 1) % N], k = i % 5 / 5, u = mix(p[0], q[0], k), a = mix(p[1], q[1], k), f = clamp(u), s = (u - f) * 1.6;
      let d = add(add(V(0, 0, 0), top, cos(s) * cos(a)), add(V(0, 0, 0), ax, -sin(s) * cos(a))); d = add(d, side, sin(a)); const e = dot(d, eye); if (e < 0) d = nrm(add(d, eye, -e), top); else if (first < 0) first = i;
      L.push({ d, f, out: e < 0 });
    }
    if (first < 0) return;
    for (let i = 1, j, M = L.length; i < M; i = j + 1) for (j = i; j < M && L[(first + j) % M].out; j++) if (j === i) { // from where it leaves to where it comes back
      let k = i; while (k + 1 < M && L[(first + k + 1) % M].out) k++; const A = L[(first + i) % M], B = L[(first + k) % M], a = A.d, b = B.d, fa = A.f, fb = B.f; for (let m = i; m <= k; m++) { const u = (m - i) / max(1, k - i), q = L[(first + m) % M]; q.d = nrm(lerpV(a, b, u), a); q.f = mix(fa, fb, u); }
    }
    ctx.fillStyle = col; ctx.beginPath(); L.forEach(({ d, f }, i) => { const q = project(add(lerpV(ab[1].p, ab[n].p, f), d, mix(ab[1].r, ab[n].r, f))); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.fill();
  }
  const leg = (ctx, S, coat, { i, r }, P, from, calm, s) => {
    if (s < 1) r = r.map((v) => v * s);
    calm(() => tube(ctx, cut(P, r, from ? 0.8 : 0.5, 3), coat.rim, 0.9), P); tube(ctx, cut(P, r, from, 3), coat.fur);
    const b = i ? 0 : S.band || 0; if (coat.knee) calm(() => belt(ctx, P, r, 0.86 + b, 1.32 + b, coat.knee), cut(P, r, 0.86 + b, 1.32 + b).map((q) => q[0]));      // the front pair stands beside the eyes: its bands sit on the shin
    if (coat.toe) for (const u of [2.9, 2.78]) tube(ctx, cut(P, r, u, 3), coat.toe, 0.4);      // twice: the soft edge of the figure would let the fur through
    if (S.ring && coat.mark) belt(ctx, P, r, S.ring, S.ring + 0.36, coat.mark);
  };
  const paint = (S) => (ctx, sk, pose, API, { coat }) => {
    const { project, dir, V, add, dot } = API, w = sk.spider, face = sk.headAxes.z.y * API.SE + sk.headAxes.z.z * API.CE, rim = coat.rim, D = (q) => project(q).depth, cd = D(sk.head), ad = w.ab.reduce((m, b) => m + D(b.p), 0) / w.ab.length, headIn = cd > ad;
    // S.calm: round the eyes, out to so many eye radii, lines and bands are left out and the body stays plain (only the front two pairs and the feelers get there)
    const zones = S.calm && face > -0.3 ? [1, -1].map((s) => API.decal(sk, s * API.DIM.eyeAz, API.DIM.eyeEl, 1e9)).filter((D) => D(0, 0).f > 0.08).map((D) => Array.from({ length: 16 }, (_, i) => D(cos(i / 16 * TAU) * S.calm * API.DIM.eyeR, sin(i / 16 * TAU) * S.calm * API.DIM.eyeR))) : [];
    const wide = zones.map((z) => [min(...z.map((q) => q.u)) - 7, max(...z.map((q) => q.u)) + 7, min(...z.map((q) => q.v)) - 7, max(...z.map((q) => q.v)) + 7]);
    const calm = (f, P) => { // P: what is drawn runs along these points; far from the eyes nothing need be cut out
      const Z = zones.filter((_, i) => { const [a, b, c, d] = wide[i], X = P.map((p) => p.x), Y = P.map((p) => p.y); return max(...X) > a && min(...X) < b && max(...Y) > c && min(...Y) < d; });
      if (!Z.length) return f(); ctx.save(); for (const z of Z) { ctx.beginPath(); ctx.rect(-400, -400, 800, 800); z.forEach((q, i) => i ? ctx.lineTo(q.u, q.v) : ctx.moveTo(q.u, q.v)); ctx.closePath(); ctx.clip('evenodd'); } f(); ctx.restore(); };
    const jaw = coat.fang ? dot(API.nrm(add(add(V(0, 0, 0), sk.headAxes.y, S.fang[1] / S.skull[1]), sk.headAxes.z, S.fang[2] / S.skull[2])), V(0, API.SE, API.CE)) : 0;      // the fangs slip round the edge of the head
    const jaws = (s) => { if (coat.fang && s) for (const f of fangs(S)) for (const [x, col] of [[0.8, rim], [0, coat.fang]]) { ctx.fillStyle = col; ctx.beginPath(); API.lump(ctx, sk, f.x, f.y, f.z, ...f.r.map((v) => (v + x) * s)); ctx.fill(); } };
    const parts = [], put = (k, f) => parts.push([k, f]);      // slots: 0 behind both, 1 the further body half, 2 between, 3 the nearer, 4 in front
    const lo = min(ad, cd), top = headIn ? cd : min(ad, cd + 8);
    const place = (d, f) => { // passing from one slot to the next it lies in the one behind, and a copy in front of it shrinks away
      const a = ss(0, 5, d - top), b = ss(0, 5, d - lo); if (a) f(4, a); if (a < 1 && b) f(2, b); if (a < 1 && b < 1) f(0, 1);
    };
    put(headIn ? 1 : 3, () => {
      const L = w.ab.map((b) => [project(b.p), b.r]); tube(ctx, L, rim, 0.9); tube(ctx, L, coat.top || coat.fur);
      if (S.marks) S.marks(ctx, API, w.ab, dir(sk, V(0, 1, 0)), coat, mark);
    });
    put(headIn ? 3 : 1, () => {
      const [a, b, c] = S.skull; if (jaw < 0.25) jaws(1); ctx.fillStyle = rim; ctx.beginPath(); API.lump(ctx, sk, 0, 0, 0, a + 0.9, b + 0.9, c + 0.9); ctx.fill(); ctx.fillStyle = coat.fur; ctx.beginPath(); API.lump(ctx, sk, 0, 0, 0, a, b, c); ctx.fill();
      if (S.dots && pose.eyes.dizzy <= 0.5) for (const s of [1, -1]) for (const [az, el, r] of S.dots) { // small side eyes
        const D = API.decal(sk, s * az, el, 30); if (D(0, 0).f < 0.32) continue; ctx.fillStyle = coat.eye; ctx.beginPath(); for (let i = 0; i < 14; i++) { const q = D(cos(i / 14 * TAU) * r, sin(i / 14 * TAU) * r); i ? ctx.lineTo(q.u, q.v) : ctx.moveTo(q.u, q.v); } ctx.fill();
      }
      jaws(ss(-0.1, 0.25, jaw));
    });
    const J = w.legs.map((l) => l.j.map(project)), order = J.map((P) => (P[0].depth + P[1].depth + P[2].depth + P[3].depth) / 4 + 2.5), O = order.slice();
    const at = J.map((P, i) => [0.8, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3].map((u) => { const n = min(2, u | 0), k = u - n; return [mix(P[n].x, P[n + 1].x, k), mix(P[n].y, P[n + 1].y, k), mix(P[n].depth, P[n + 1].depth, k), w.legs[i].r[n]]; }));
    for (let i = 0; i < 6; i++) { // two neighbours that cross: which one is nearer there, not on the whole
      let g = 0; for (const a of at[i]) for (const b of at[i + 2]) { const x = a[0] - b[0], y = a[1] - b[1], r = a[3] + b[3], q = r * r - x * x - y * y; if (q > 0) g += q * (a[2] - b[2]); }
      if (g * (O[i] - O[i + 2]) < 0) { const q = O[i]; O[i] = O[i + 2]; O[i + 2] = q; }
    }
    for (const [n, l] of w.legs.entries()) {
      const P = J[n], d = order[n];
      place(d, (k, s) => { const over = !headIn && k === 4; put(k + O[n] * 1e-3, () => leg(ctx, S, coat, l, P, over ? 0.5 : 0, l.i < 2 ? calm : (f) => f(), s));      // seen from behind, the hips are behind the abdomen
        if (over) put(2, () => tube(ctx, cut(P, l.r, 0, 1), coat.fur)); });
    }
    w.feel.forEach((l) => { const P = l.map(project), d = (P[0].depth + P[2].depth) / 2; place(d, (k, s) => put(k + d * 1e-3, () => { const R = S.feelR.map((v) => v * s); calm(() => tube(ctx, cut(P, R, 0.3, 2), rim, 0.9), P); tube(ctx, cut(P, R, 0, 2), coat.fur); })); });
    parts.sort((a, b) => a[0] - b[0]); for (const q of parts) q[1](); S.hid = null;
  };
  // the rig's eyes, but never cut by a leg that stands before the face: the look is what counts
  const face = (ctx, sk, pose, API, { hi, minW, coat }) => {
    const e = pose.eyes, { eyeAz, eyeEl, eyeR, eyeW } = API.DIM, al = ctx.globalAlpha, open = clamp(e.open, 0, 1.25), hap = clamp(e.happy || 0), diz = clamp(e.dizzy || 0), o = min(open, 1), shut = max(hap, 1 - ss(0.3, 0.55, open)), look = (v) => clamp(v || 0, -1, 1) * 0.09;
    ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = diz > 0.5 || shut > 0.5 ? coat.lid : coat.eye;
    for (const side of [1, -1]) {
      const D = API.decal(sk, side * eyeAz + look(e.lookX), eyeEl + look(e.lookY), diz > 0.5 ? 0.3 : 1e9), f = ss(0.08, 0.26, D(0, 0).f), pts = []; if (f <= 0) continue; ctx.globalAlpha = al * f;
      if (diz > 0.5) { const n = hi ? 44 : 30; for (let i = 0; i <= n; i++) { const t = i / n, a = t * TAU * 2.15 + (e.phase || 0) * side, r = (eyeR + 0.5) * (0.06 + 0.94 * t); pts.push(D(cos(a) * r * side, sin(a) * r)); } API.strokeDecal(ctx, pts, false, eyeW * 0.92, minW); continue; }
      const R = eyeR * mix(1, 0.75, diz * 2), n = hi ? 40 : 26, droop = 0.16 * ss(0, 0.3, o) * (1 - ss(0.45, 0.95, o)) * (1 - hap) * side;
      const top = mix(open > 1 ? open : o > 0.12 ? mix(0.3, 1, (o - 0.12) / 0.88) : mix(-0.5, 0.3, o / 0.12), 0.62, hap), bot = mix(open > 1 ? -open : mix(-0.5, -1, min(1, o / 0.3)), 0.62, hap), y = mix(mix(1.2, 0, o), -2, hap);
      for (let i = 0; i < n; i++) { const a = i / n * TAU, s = sin(a); pts.push(D(cos(a) * R * mix(1, 1.04, max(hap, 1 - o)), y + R * (s > 0 ? top * s - droop * cos(a) * s : -bot * s))); }
      if (coat.pupil && shut <= 0.5) { const seen = pts.filter((p) => p.ok); if (seen.length > 5) { ctx.fillStyle = coat.pupil; ctx.beginPath(); seen.forEach((p, i) => i ? ctx.lineTo(p.u, p.v) : ctx.moveTo(p.u, p.v)); ctx.closePath(); ctx.fill(); } }
      API.strokeDecal(ctx, pts, true, eyeW * mix(1, 1.12, hap), minW);
    }
  };
  const fangs = (S) => S.fang ? [1, -1].map((s) => ({ x: s * S.fang[0], y: S.fang[1], z: S.fang[2], r: S.fang[3] })) : [];

  // ================================================================ movement. chest = front of the body, pelvis = abdomen, in the cat's measures; the front legs strike by the cat's own path
  const STAND = g.CatPose.make({ pelvis: P0, chest: C0, head: { y: 53, z: 23 }, tail: { lift: 0, curlUp: 0 } }), FEET = ['legFL', 'legFR', 'legBL', 'legBR'];
  const only = (b, ...names) => { const p = clone(STAND); for (const n of names) Object.assign(p[n], b[n]); return p; };      // these parts of the cat's pose, the rest standing
  function moves(S) {
    const { sin: s, cos: c } = T, low = (k) => ({ chest: { y: C0.y - k / S.bob }, pelvis: { y: P0.y - k / S.bob } }), quick = S.quick || 1, down = S.c[0] - S.low[0];
    const breath = (p, t, a) => { const br = 0.5 - 0.5 * c(2 * t); p.chest.y += a * br; p.pelvis.y += 1.6 * a * (0.5 - 0.5 * c(2 * t - 0.1)) - 1.6 * a * (0.5 - 0.5 * c(0.1)); return p; };
    const feel = (p, t, at, k = 1) => { p.earL.pitch += k * (bump(t, at, 0.05) + 0.8 * bump(t, at + 0.12, 0.05)); p.earR.pitch += k * (bump(t, at + 0.06, 0.05) + 0.8 * bump(t, at + 0.18, 0.05)); return p; };
    const idle = (t) => {
      const p = feel(breath(clone(STAND), t, 1.1), t, 0.14); p.chest.x = 1.1 * s(t); p.pelvis.x = 1.1 * s(t); p.tail.curlSide = 14 * DEG * s(t);
      p.head.yaw = 26 * DEG * quick * (win(t, 0.4, 0.56, 0.035) - win(t, 0.6, 0.76, 0.035)); p.head.roll = 7 * DEG * quick * win(t, 0.6, 0.76, 0.04);       // looks round in quick jerks
      p.eyes.open = 1 - bump(t, 0.3, 0.035) - bump(t, 0.58, 0.03); return p;
    };
    const SIT = over(STAND, Object.assign(low(down * 0.62), { tail: { wave: 0.3 } }));
    const sit = (t) => { const p = feel(breath(clone(SIT), t, 0.9), t, 0.6, 0.8); p.head.roll = 4 * DEG * s(t); p.tail.curlSide = 9 * DEG * s(t); p.eyes.open = 1 - bump(t, 0.4, 0.035); return p; };
    const SLEEP = over(STAND, Object.assign(low(down + 1), { tail: { wave: S.nap }, head: { pitch: 7 * DEG }, eyes: { open: 0 } }));
    const sleep = (t) => { const p = clone(SLEEP), br = 0.5 - 0.5 * c(t); p.root.squash = 1 + 0.035 * br; p.pelvis.y += 1.6 * br; p.earL.pitch = 0.5 * bump(t, 0.72, 0.04); p.fx.zzz = 1; p.fx.phase = t; return p; };
    const step = (p, t, at, h = 5) => { p.legBL.y += h * bump(t, at, 0.05); p.legBR.y += h * bump(t, at + 0.06, 0.05); return p; };      // one set of legs is put down anew, then the other
    const lie = seq([[0, STAND], [0.26, SIT], [0.42, SIT], [0.62, over(SIT, Object.assign(low(down * 0.85), { tail: { wave: 0.3 + S.nap / 3 }, eyes: { open: 0.6 } }))], [0.84, over(SLEEP, { root: { squash: 0.94 } })], [1, sleep(0)]], { pelvis: 0.03 });
    const up = seq([[0, sleep(0)], [0.14, over(SLEEP, { eyes: { open: 0.6 }, head: { pitch: 0 } })], [0.34, over(SIT, { eyes: { open: 0.6 } })],
      [0.5, over(STAND, { chest: { y: C0.y + 5 }, pelvis: { y: P0.y + 9 }, tail: { curlUp: 0.5 }, head: { pitch: 8 * DEG }, eyes: { open: 0 } })], [0.62, over(STAND, { chest: { y: C0.y + 6 }, pelvis: { y: P0.y + 10 }, tail: { curlUp: 0.55 }, head: { pitch: 9 * DEG }, eyes: { open: 0 } })],
      [0.78, over(STAND, { chest: { y: C0.y - 2 } })], [1, STAND]], { pelvis: 0.03 });
    const strike = (t, h, b, L, R) => {
      const q = b(t, h), p = only(q, 'chest', 'pelvis', 'eyes', 'fx', ...(L ? ['legFL'] : []), ...(R ? ['legFR'] : [])), k = ss(0, 0.12, t) * (1 - ss(0.72, 1, t)), rear = win(t, 0.02, 0.4, 0.14);
      if (L) p.earL.splay = k; if (R) p.earR.splay = k;
      p.head.pitch = -17 * DEG * rear + 9 * DEG * ss(0.34, 0.4, t) * (1 - ss(0.5, 0.8, t)); p.tail.curlUp = 0.45 * ss(0.36, 0.44, t) * (1 - ss(0.5, 0.85, t)) - 0.25 * rear; return p;
    };
    const pv = max(S.c[0] + S.skull[1], ...S.belly.map(([, y, r]) => S.c[0] - 2 + y + r)) / 2 + 0.5, air = { legBL: { y: -2 }, legBR: { y: -2 } }, back = Object.assign({ tail: { wave: S.curl } }, air), wide = low(4);
    const fall = seq([[0, STAND], [0.05, over(STAND, low(5))], [0.13, over(STAND, wide)], [0.36, over(STAND, wide)], [0.43, over(STAND, { root: { roll: -13 * DEG } })], [0.5, over(STAND, { root: { roll: 17 * DEG }, chest: { y: 33 } })],
      [0.55, over(STAND, { root: { roll: 88 * DEG, y: 7 }, tail: { wave: 0.4 }, legBL: { y: -4 }, legBR: { y: -4 } })], [0.6, over(STAND, Object.assign({ root: { roll: 180 * DEG } }, back)), 'hit'], [0.65, over(STAND, Object.assign({ root: { roll: 171 * DEG, y: 1.5 } }, back))], [0.7, over(STAND, Object.assign({ root: { roll: 180 * DEG } }, back))],
      [0.82, over(STAND, Object.assign({ root: { roll: 180 * DEG } }, back))], [0.86, over(STAND, Object.assign({ root: { roll: 194 * DEG } }, back, { tail: { wave: 0.8 } }))], [0.9, over(STAND, { root: { roll: 80 * DEG, y: 15 }, tail: { wave: 0.4 } })], [0.945, over(STAND, low(down * 0.6)), 'hit'], [1, STAND]]);
    return {
      idle, sit, sleep,
      walk(t, h, b) { // the body sinks as a set of legs takes the load and rides up over it; the abdomen follows late, sway degrees to a side
        const q = b(t), p = only(q, 'chest', 'pelvis', ...FEET), k = S.heavy || 1;
        p.chest.y = C0.y - 1.2 * k + 1.5 * k * c(2 * t - 0.62); p.pelvis.y = P0.y - 1.2 * k + 2 * k * c(2 * t - 0.78); p.head.pitch = 2.5 * DEG * c(2 * t - 0.4); p.head.roll = 3 * DEG * c(t - 0.3); p.tail.curlSide = S.sway * DEG * c(t - 0.55); p.tail.curlUp = 0.1 * c(2 * t - 0.95); const go = (S.dart || 0) * (s(2 * t) + 0.35 * s(4 * t)); p.chest.z += go; p.pelvis.z += go;      // dart: forward in jerks
        p.earL.pitch = 0.3 + 0.3 * c(t); p.earR.pitch = 0.3 - 0.3 * c(t); return p;
      },
      run(t, h, b) { // two springy bounds a loop, one on each set of legs: lowest in the middle of each contact
        const p = only(b(t), 'shadow', ...FEET), a = (l) => 0.5 - 0.5 * c(2 * (t - 0.135) - l), k = S.spring || 1;
        p.tail.ground = 0; p.chest.y = C0.y - 3.5 + 7.5 * k * a(0); p.pelvis.y = P0.y - 3.5 + 8 * k * a(0.1); p.head.pitch = (5 - 7 * a(-0.1)) * DEG; p.tail.curlUp = 0.35 - 0.6 * a(0.16); p.tail.curlSide = 9 * DEG * c(t - 0.2); p.earL.pitch = p.earR.pitch = 0.5; return p;
      },
      loading(t, h, b) { const p = breath(clone(SIT), t, 0.9), q = b(t); p.spinner = q.spinner; p.eyes.open = q.eyes.open; const k = win(t, 0.12, 0.46, 0.09) - win(t, 0.58, 0.92, 0.09); p.head.roll = 11 * DEG * k; p.head.yaw = 10 * DEG * k; return feel(p, t, 0.46, 0.8); },
      lieDown(t) { const p = step(step(lie(t), t, 0.08), t, 0.5, 4); p.eyes.open *= 1 - bump(t, 0.34, 0.045); p.fx.zzz = ss(0.92, 1, t); p.fx.phase = 0; return p; },
      wake(t) { const p = step(step(up(t), t, 0.22), t, 0.4); p.fx.zzz = 1 - ss(0, 0.09, t); p.fx.phase = 0; p.eyes.open *= 1 - bump(t, 0.22, 0.03); const u = win(t, 0.78, 0.95, 0.05); p.head.roll += 12 * DEG * u * s(20 * t); p.tail.curlSide -= 18 * DEG * u * s(20 * t - 0.2); return p; },
      pawLeft: (t, h, b) => strike(t, h, b, 1, 0), pawRight: (t, h, b) => strike(t, h, b, 0, 1), pawBoth: (t, h, b) => strike(t, h, b, 1, 1),
      purr360(t, h, b) { // dances on the spot, front legs up
        const q = b(t), p = only(q, 'root', 'chest', 'pelvis', 'eyes', 'fx', 'legBL', 'legBR'), e = win(t, 0.07, 0.95, 0.1);
        p.mouth.open = 0.85 * e; p.head.x = 0.5 * e * s(7 * t); p.head.pitch = -8 * DEG * e; p.head.roll = 7 * DEG * e * s(7 * t - 0.1); p.tail.curlUp = 0.55 * e; p.tail.curlSide = 24 * DEG * e * s(7 * t - 0.25); return p;
      },
      spinFall(t, h, b) {
        const q = b(t), p = fall(t), k = 1 - ss(0.42, 0.5, t), d = win(t, 0.63, 0.83, 0.04);
        for (const l of ['legBL', 'legBR']) { p[l].x = mix(p[l].x, q[l].x, k); p[l].z = mix(p[l].z, q[l].z, k) + 4 * d * s(6 * t + (l === 'legBL' ? 0 : 0.5)); p[l].y += q[l].y * k; }
        p.root.pivotY = pv * win(t, 0, 0.97, 0.03); p.root.yaw = q.root.yaw; p.root.x = q.root.x * k; p.root.z = q.root.z * k; Object.assign(p.eyes, q.eyes); Object.assign(p.fx, q.fx);
        p.root.roll += 6 * DEG * d * s(5 * t); p.tail.curlSide -= 30 * DEG * win(t, 0.07, 0.43, 0.05); return p;
      },
      meow: (t) => Clips.scream(clone(STAND), Clips.meowAt(t), 1, t * 1.1),
      roll(t, h, b) { const p = only(b(t), 'root', 'shadow'); over(p, {}); p.root.pivotY = S.ball; Object.assign(p.chest, { y: C0.y + (S.ball + 2 - S.c[0]) / S.bob, z: C0.z - 3 / 0.7 }); p.pelvis.y = P0.y + (S.ball - S.c[0]) / S.bob / 2; p.tail.wave = 1; p.tail.curlUp = -1.3 / S.tip * 0.35; p.legBL.y = p.legBR.y = 0; return p; },
    };
  }

  // ================================================================ the three
  // c = [height, z] of the front body; belly = balls [z, y, r] from the waist back; legs = lengths [femur, tibia, foot] of the four pairs, r = radii at hip, knee, ankle, foot;
  // feet = where they stand; hips = angle round the body; bob = how much of the clips' ups and downs it takes; tip = how far the abdomen swings; look = how far the front turns by itself
  function spider(name, S, spec) {
    Rig.addAnimal(name, Object.assign({
      kind: 'spider', word: 'TAP', scale: 1.2, head: 1, headPull: 1, earLoose: true, earMelt: 0.01, mouth: false, bubble: -6,
      dim: Object.assign({ skull: S.skull, thigh: 4, shin: 4, upper: 4, fore: 4, tailN: 2, tailLen: 1, tailR0: 1, tailR1: 1 }, S.dim),
      body: { pelvis: [5, 5], mid: [5, 5], chest: [5, 5], neck: [5, 5], front: [2, 2], back: [[2, 2], [2, 2]], paw: 2, foot: [2, 2, 2] },
      ears: () => [0, 1].map((i) => ({ x: 0, y: i, z: 0, hw: 1, hh: 1, th: 1, a: 0, b: 0 })), skull: () => fangs(S).map((f) => [f]), lumps: lumps(S), paint: paint(S), eyes: false, face, pose: posed(S), legs: (sk, p) => world(sk, posed(S)(p, S.api)).legs,      // legs: for the tests
    }, spec));
    // large pictures are built twice: the rig's own legs go back into hiding before the second time, or it webs the real feet together
    const A = Rig.ANIMALS[name], body = A.body; Object.defineProperty(A, 'body', { get() { for (const [L, was] of S.hid || []) Object.assign(L, was); return body; } });
    Clips.own[name] = moves(S);
  }

  spider('jumping', {
    skull: [25, 20.5, 22], c: [33, 8], low: [21], belly: [[-5, -5, 12], [-15, -3, 17], [-26, -4, 14]], legs: [[17, 17, 14], [16, 16, 13], [16, 16, 13], [19, 18, 15]],
    r: [[5.4, 5, 4.1, 3.4], [4.2, 3.7, 3, 2.7], [4.2, 3.7, 3, 2.7], [4.4, 3.9, 3.1, 2.7]], feet: [[38, 30], [45, 13], [41, -5], [33, -23]], hips: [0.75, 1.25, 1.8, 2.4],
    ball: 27, wave: 0.2, sway: 12, dart: 2.4, reach: 1, wide: 13, elbow: 3, nap: 0.75, curl: 0.55, tuck: 9, quick: 1, spring: 1.3, bob: 0.62, lift: 1, tip: 0.5, look: 0.6, feel: [11, -14, 13, 12], feelR: [3.4, 3.4, 3], fang: [4.6, -15.5, 13, [4.7, 6.4, 4.8]], dots: [[1.0, 0.22, 2.7]],
    dim: { eyeAz: 0.41, eyeEl: 0.06, eyeR: 8.6, eyeW: 1.8, spinEl: 0.98, spinR: 6.8, spokeL: 5, spokeW: 3.2 }, ring: 2.1,
    marks(ctx, API, ab, up, coat, mark) {
      const disc = (u, r, w, n = 12) => mark(ctx, API, ab, up, Array.from({ length: n }, (_, i) => [u + r * cos(i / n * TAU), w * sin(i / n * TAU)]), coat.mark);
      if (coat.colour === 'Red-backed') return disc(0.65, 0.95, 1);
      mark(ctx, API, ab, up, [[-0.32, 0], [-0.28, 0.7], [-0.16, 1.3], [0.02, 1.3], [0.06, 0.7], [0.08, 0], [0.06, -0.7], [0.02, -1.3], [-0.16, -1.3], [-0.28, -0.7]], coat.mark); disc(1.22, 0.28, 0.55);      // a band and a spot
    },
  }, { label: 'Jumping spider', badge: [27, 36, 0.6],
    coats: {
      jumping: { label: 'Jumping spider', colour: 'Black and white', fur: '#25242A', rim: '#77737F', eye: '#F6F1E4', lid: '#F6F1E4', pupil: '#08080A', spin: [W, [92, 90, 100]], mark: '#F6F3EC', fang: '#2FBF97', mouth: '#A32A38' },
      'jumping-orange': { label: 'Jumping spider, orange', colour: 'Regal orange', fur: '#E9853D', rim: '#A34E12', eye: '#FFF3D6', lid: '#4A1F06', pupil: '#1D0D04', spin: [W, [166, 82, 22]], mark: '#FFEFD8', fang: '#1F7F78', mouth: '#6B1420' },
      'jumping-grey': { label: 'Jumping spider, grey', colour: 'Regal grey', fur: '#989CA6', rim: '#656A76', eye: '#FFFFFF', lid: '#23262D', pupil: '#14171B', spin: [W, [84, 89, 100]], mark: '#F6F6F3', fang: '#6A4FA3', mouth: RED },
      'jumping-red': { label: 'Jumping spider, red-backed', colour: 'Red-backed', fur: '#2C2224', rim: '#846A6D', eye: '#F6E6D8', lid: '#F6E6D8', pupil: '#0D0708', spin: [W, [104, 82, 84]], mark: '#E2402F', fang: '#2AB3AE', mouth: '#A32A38', swatch: 'linear-gradient(135deg, #2C2224 50%, #E2402F 50%)' },
      'jumping-peacock': { label: 'Jumping spider, peacock', colour: 'Peacock blue', fur: '#2E6FB8', rim: '#1B4579', eye: '#E9F5FF', lid: '#0A1830', pupil: '#08111F', spin: [W, [28, 72, 128]], mark: '#F58F3B', fang: '#D93A2B', mouth: '#6B1420' },
      'jumping-green': { label: 'Jumping spider, green', colour: 'Magnolia green', fur: '#A3CC6C', rim: '#64893A', eye: '#FFFFEE', lid: '#24350F', pupil: '#121A08', spin: [[38, 60, 16], [146, 184, 98]], mark: '#F07E3C', fang: '#F4F5DE', mouth: RED },
    
    },
    print: {pad: [[0, 0, 13, 13], [0, -20, 16, 11], [8, -25, 8.5, 8.5]], toes: [[19.5, -29, 4, 11.1, 62], [26.5, -39.5, 4, 9.1, -4], [21.5, -17.5, 3.5, 10.8, 93], [32.5, -21, 3.5, 7, 32], [19, -9, 3.5, 12.1, 114], [30.5, -1, 3.5, 7, 148], [13, 0.5, 3.5, 12.6, 145], [19, 14.5, 3.5, 7.7, 180]]},
  });
  spider('tarantula', {
    skull: [20, 14.5, 20.5], c: [25, 10], low: [14], belly: [[-6, -1, 13], [-18, 1, 19.5], [-32, -2, 16.5]], legs: [[23, 21, 17], [21, 19, 16], [20, 18, 15], [23, 22, 18]],
    r: [[5.6, 5.6, 4.9, 4.4], [5.5, 5.5, 4.7, 4.2], [5.5, 5.5, 4.7, 4.2], [5.6, 5.6, 4.9, 4.4]], feet: [[43, 34], [53, 13], [48, -9], [38, -34]], hips: [0.8, 1.25, 1.85, 2.45],
    ball: 28, wave: 0.5, sway: 14, reach: 1.2, wide: 18, elbow: 3, nap: 0.5, curl: 0.75, tuck: 15, quick: 0.4, heavy: 1.5, spring: 0.6, bob: 0.5, lift: 0.9, tip: 0.35, look: 0.35, feel: [7, -6, 15, 14], feelR: [4.6, 4.6, 4.2], fang: null, calm: 2, band: 1.05,
    dim: { eyeAz: 0.46, eyeEl: 0.2, eyeR: 7.4, eyeW: 1.7, spinEl: 0.9, spinR: 7, spokeL: 5.2, spokeW: 3.4 },
  }, { label: 'Tarantula', badge: [30, 35, 0.6],
    coats: {
      tarantula: { label: 'Tarantula', colour: 'Red knee', fur: '#33292A', rim: '#86706D', eye: '#F6E3C8', lid: '#F6E3C8', pupil: '#0D0808', spin: [W, [104, 88, 84]], knee: '#EA6A2E', toe: '#F2C88F', top: null, mouth: '#A32A38', swatch: 'linear-gradient(135deg, #33292A 50%, #EA6A2E 50%)' },
      'tarantula-blue': { label: 'Tarantula, cobalt blue', colour: 'Cobalt blue', fur: '#3560CC', rim: '#1F3B85', eye: '#E6F0FF', lid: '#060E26', pupil: '#070D1C', spin: [W, [30, 58, 134]], knee: null, toe: null, top: '#2A3150', mouth: '#6B1420' },
      'tarantula-gold': { label: 'Tarantula, golden knee', colour: 'Golden knee', fur: '#6A4C3A', rim: '#3D2A1F', eye: '#FFF0CF', lid: '#FFF0CF', pupil: '#160D07', spin: [W, [52, 35, 25]], knee: '#F3C64F', toe: null, top: null, mouth: '#4A0F16', swatch: 'linear-gradient(135deg, #6A4C3A 50%, #F3C64F 50%)' },
      'tarantula-pink': { label: 'Tarantula, pink toe', colour: 'Pink toe', fur: '#474B59', rim: '#858CA0', eye: '#FFE9EC', lid: '#FFE9EC', pupil: '#0E1016', spin: [W, [118, 124, 142]], knee: null, toe: '#F59DB2', top: null, mouth: '#A32A38', swatch: 'linear-gradient(135deg, #474B59 50%, #F59DB2 50%)' },
      'tarantula-green': { label: 'Tarantula, Antilles', colour: 'Antilles green', fur: '#2E9484', rim: '#1A5C52', eye: '#EAFBF4', lid: '#06211C', pupil: '#071A17', spin: [W, [26, 94, 84]], knee: null, toe: '#F4A9B8', top: '#B23A55', mouth: '#5A1020' },
      'tarantula-rose': { label: 'Tarantula, rose hair', colour: 'Rose hair', fur: '#C68879', rim: '#8A5348', eye: '#FFF3EA', lid: '#33130D', pupil: '#1D0B07', spin: [W, [134, 80, 70]], knee: null, toe: null, top: '#8F5449', mouth: '#5A1020' },
    
    },
    print: {pad: [[0, 0, 16, 19], [0, -23, 11, 10]], toes: [[12, -37, 5.5, 14.9, 38], [20, -54, 5.5, 11.6, 7], [20.5, -29, 5.5, 17.9, 70], [39.5, -41, 5.5, 12.4, 38], [21.5, -13.5, 5.5, 18.7, 107], [41.5, -1.5, 5.5, 12.8, 144], [16.5, 0.5, 5.5, 20.6, 142], [28.5, 24, 5.5, 13.6, 171]]},
  });
  spider('widow', {
    skull: [15.5, 12.5, 16], c: [29, 12], low: [12], belly: [[-6, 2, 12], [-20, 5, 22], [-26, 4, 21]], legs: [[29, 27, 22], [23, 21, 18], [18, 17, 15], [27, 25, 21]],
    r: [[3.6, 3.1, 2.7, 2.5], [3.5, 3, 2.6, 2.4], [3.5, 3, 2.6, 2.4], [3.6, 3.1, 2.7, 2.5]], feet: [[47, 36], [51, 14], [38, -6], [36, -38]], hips: [0.9, 1.3, 1.85, 2.4],
    ball: 28, wave: 0.3, sway: 27, heavy: 0.6, reach: 1.45, wide: 13, elbow: 3, nap: 0.6, curl: 0.75, tuck: 16, quick: 0.5, bob: 0.7, lift: 1.35, tip: 0.45, look: 0.4, feel: [5, -7, 12, 8], feelR: [2.8, 2.7, 2.4], fang: null, dots: null,
    dim: { eyeAz: 0.44, eyeEl: 0.1, eyeR: 5, eyeW: 1.5, spinEl: 0.92, spinR: 6.4, spokeL: 4.8, spokeW: 3.2 },
    marks(ctx, API, ab, up, coat, mark) { mark(ctx, API, ab, up, [[-0.3, 0.52], [1.2, 0.09], [1.95, 0.5], [1.95, -0.5], [1.2, -0.09], [-0.3, -0.52]], coat.mark); },
  }, { label: 'Black widow', badge: [28, 34, 0.52],
    coats: {
      widow: { label: 'Black widow', colour: 'Black', fur: '#17151A', rim: '#716B79', eye: '#F6E6D8', lid: '#F6E6D8', pupil: '#08070A', spin: [W, [84, 80, 92]], mark: '#E52A33', top: null, mouth: '#A32A38' },
      'widow-red': { label: 'Black widow, red', colour: 'Red', fur: '#D9492B', rim: '#8E2611', eye: '#FFF0DC', lid: '#36100A', pupil: '#1D0805', spin: [W, [146, 42, 20]], mark: '#F8C544', top: '#231B1D', mouth: '#5A1020' },
      'widow-brown': { label: 'Black widow, brown', colour: 'Brown', fur: '#8E6A4C', rim: '#583E2A', eye: '#FFF0DC', lid: '#20130A', pupil: '#160D07', spin: [W, [84, 58, 40]], mark: '#FFA94A', top: null, mouth: RED },
      'widow-white': { label: 'Black widow, white', colour: 'White', fur: '#C9B79F', rim: '#8A7760', eye: '#FFFDF6', lid: '#33291C', pupil: '#1A140C', spin: [[70, 54, 36], [186, 167, 141]], mark: '#A8896A', top: '#F6F1E7', outline: PALE, mouth: RED, swatch: '#F6F1E7' },
      'widow-plum': { label: 'Black widow, plum', colour: 'Plum', fur: '#6B3A58', rim: '#A06C8C', eye: '#FBE9F0', lid: '#FBE9F0', pupil: '#170A12', spin: [W, [168, 120, 150]], mark: '#F2DEC6', top: null, mouth: '#A32A38' },
    
    },
    print: {pad: [[0, 0, 17, 17], [0, -20, 7.5, 7.5]], toes: [[11, -35.5, 2.5, 15.9, 29], [14, -56, 2.5, 10.5, -27], [18.5, -27.5, 2.5, 16.6, 64], [34, -43, 2.5, 10.8, 13], [19, -14.5, 2.5, 16.3, 108], [35.5, 0, 2.5, 11.9, 166], [15, -2, 2.5, 19.4, 142], [21, 22, 2.5, 12.8, -153]]},
  });
  if (typeof module !== 'undefined') module.exports = g.CatRig;
})(typeof globalThis !== 'undefined' ? globalThis : window);
