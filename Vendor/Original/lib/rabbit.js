/* The rabbit: another animal on the cat's skeleton (see SPEC.md, "Other animals"). Plain script, loaded after rig.js and clips.js.
   Two long ears close together, a round back with heavy haunches, round cheeks, long hind feet, a cotton ball for a tail. It hops.
   Two channels of the pose that a cotton tail has no use for carry what the cat does not have, so the controller blends them like the rest:
   tail.wave = how far the tips of the ears trail behind (radians, + = backwards), tail.phase = the twitching of the nose (radians). */
(function (g) {
  'use strict';
  const node = typeof require !== 'undefined';
  const Rig = g.CatRig || (node ? require('./rig.js') : null), Clips = g.CatClips || (node ? require('./clips.js') : null);
  const { sin, cos, sqrt, max, min, abs, PI, hypot } = Math, TAU = PI * 2;
  const T = Clips.tools, { clamp, mix, ss, bump, win, clone, over, add, seq, frac, DEG } = T;
  // proportions: head size, skull and cheeks; ears: length, half width, root; the fold is how far a tip hangs over (radians, left and right)
  const H = { head: 0.84, skull: [22.5, 20.5, 21.5], cheek: [9, 8.5, 9.5], cx: 12, cy: -8, cz: 8, earLen: 35, earW: 6.6, earT: 4, earX: 8.5, earY: 12, earZ: -3, splay: 0.2, fold: [0, 0] };

  // ---------------------------------------------------------------- flat patches
  // A patch is a cap cut off an ellipsoid: every point u of the unit ball with u . a > c. Seen from one side its edge is the part of that circle in
  // sight, closed along the edge of the ellipsoid; both ends are worked out exactly, so the patch turns with the body without a jump.
  // M = the ellipsoid's three half axes in the world, C = its centre.
  function ellipsoid(API, C, M) {
    const w = { x: 0, y: API.SE, z: API.CE }, q = API.nrm(API.V(...M.map((m) => API.dot(m, w) / API.dot(m, m))));    // the way to the viewer, inside the ball
    const e1 = API.nrm(API.cross(abs(q.y) < 0.9 ? API.V(0, 1, 0) : API.V(1, 0, 0), q)), e2 = API.cross(q, e1), c = API.project(C), P = M.map(API.project);
    return { q, e1, e2, at: (x, y, z) => [c.x + P[0].x * x + P[1].x * y + P[2].x * z, c.y + P[0].y * x + P[1].y * y + P[2].y * z], depth: c.depth,
      rim(a) { const k = cos(a), s = sin(a); return this.at(e1.x * k + e2.x * s, e1.y * k + e2.y * s, e1.z * k + e2.z * s); } };
  }
  const poly = (ctx, L) => { L.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); };
  const taper = (ctx, a, ra, b, rb) => { // two discs and what lies between them
    const d = hypot(b.x - a.x, b.y - a.y), t = Math.atan2(b.y - a.y, b.x - a.x), k = Math.acos(max(-1, min(1, (ra - rb) / max(d, 1e-3))));
    if (d <= abs(ra - rb)) { const [c, r] = ra > rb ? [a, ra] : [b, rb]; ctx.moveTo(c.x + r, c.y); ctx.arc(c.x, c.y, r, 0, TAU); return; }
    ctx.arc(a.x, a.y, ra, t + k, t - k + TAU); ctx.arc(b.x, b.y, rb, t - k, t + k); ctx.closePath();
  };
  const outline = (ctx, E, n = 28) => poly(ctx, Array.from({ length: n }, (_, i) => E.rim(i / n * TAU)));
  function cap(ctx, API, E, a, c, col, n = 24) {
    a = API.nrm(a); const q = E.q, aq = API.dot(a, q), s = sqrt(1 - c * c), t = API.sub(q, API.V(a.x * aq, a.y * aq, a.z * aq)), tl = API.len(t);
    const b1 = API.nrm(t, abs(a.y) < 0.9 ? API.nrm(API.V(a.z, 0, -a.x)) : API.V(1, 0, 0)), b2 = API.cross(a, b1), K = tl < 1e-5 ? (aq > 0 ? -2 : 2) : -c * aq / (s * tl);
    if (K >= 1 && aq < c) return;                                                   // round the back
    const L = [], f = K >= 1 ? 0 : K <= -1 ? PI : Math.acos(K), on = (r) => { const k = s * cos(r), m = s * sin(r); return API.V(a.x * c + b1.x * k + b2.x * m, a.y * c + b1.y * k + b2.y * m, a.z * c + b1.z * k + b2.z * m); };
    ctx.fillStyle = col; ctx.beginPath();
    if (!f) outline(ctx, E, 40);
    else {
      const m = max(6, Math.ceil(n * f / PI)); for (let i = 0; i <= m; i++) { const u = on(f * (2 * i / m - 1)); L.push(E.at(u.x, u.y, u.z)); }
      if (f < PI) { const u = on(f), r = Math.atan2(API.dot(u, E.e2), API.dot(u, E.e1)), g0 = Math.atan2(API.dot(a, E.e2), API.dot(a, E.e1)) - r, d = Math.atan2(sin(g0), cos(g0)), z = Math.ceil(abs(d) * 6); for (let j = 1; j < 2 * z; j++) L.push(E.rim(r + d * j / z)); }
      poly(ctx, L);
    }
    ctx.fill();
  }

  // The light mark on the face: a muzzle of two round caps melted together. Worked out once, as points of the unit ball.
  const MASK = (() => {
    const nr = (v) => { const l = hypot(...v); return v.map((q) => q / l); }, dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], n = 64, r = [];
    const caps = [[nr([0.3, -0.52, 0.85]), 0.86], [nr([-0.3, -0.52, 0.85]), 0.86]], m = nr([0, -0.55, 0.9]), e1 = [1, 0, 0], e2 = [0, m[2], -m[1]];
    const at = (f, a) => [0, 1, 2].map((i) => m[i] * cos(a) + (e1[i] * cos(f) + e2[i] * sin(f)) * sin(a));
    for (let i = 0; i < n; i++) { let a = 1.6; while (a > 0.1 && !caps.some(([c, k]) => dt(at(i / n * TAU, a), c) > k)) a -= 0.005; r.push(a); }
    for (let z = 0; z < 6; z++) { const o = r.slice(); for (let i = 0; i < n; i++) r[i] = (o[(i + n - 1) % n] + 2 * o[i] + o[(i + 1) % n]) / 4; }
    return r.map((a, i) => { const q = at(i / n * TAU, a); return { x: q[0], y: q[1], z: q[2] }; });
  })();
  function mask(ctx, API, E, col) { // the part in sight, closed along the edge of the head
    const P = MASK, n = P.length, d = P.map((u) => API.dot(u, E.q)); let s = 0; while (s < n && d[s] > 0) s++;
    if (s < n) { let i = 0; while (i < n && d[(s + i) % n] <= 0) i++; if (i === n) return; }
    const L = [], cut = (i, j) => { const k = d[i] / (d[i] - d[j]), u = API.lerpV(P[i], P[j], k); return Math.atan2(API.dot(u, E.e2), API.dot(u, E.e1)); }; let out = null, first = null;
    const go = (a, b) => { let w = (b - a) % TAU; if (w < 0) w += TAU; if (w > PI * 1.5) w -= TAU; const z = Math.ceil(abs(w) * 6); for (let j = 1; j < z; j++) L.push(E.rim(a + w * j / z)); };
    for (let c = 0; c < n; c++) {
      const i = (s + c) % n, j = (i + 1) % n;
      if (d[i] > 0) L.push(E.at(P[i].x, P[i].y, P[i].z));
      if (d[i] > 0 !== d[j] > 0) { const r = cut(i, j); if (d[j] > 0) { if (out != null) go(out, r); else first = r; } else out = r; L.push(E.rim(r)); }
    }
    if (out != null && first != null) go(out, first);
    ctx.fillStyle = col; ctx.beginPath(); poly(ctx, L); ctx.fill();
  }

  // ---------------------------------------------------------------- shape
  const unit = (v, k) => ({ x: v.x * k, y: v.y * k, z: v.z * k });
  const CHEEK = { x: H.cx, y: H.cy, z: H.cz, r: H.cheek };
  const skull = () => [[Object.assign({}, CHEEK), Object.assign({}, CHEEK, { x: -CHEEK.x })]];

  // Ears: a long leaf along a bent line. pitch lays it back, splay leans it outwards, tip = how much further the end goes back than the root.
  // Points from the root (s = 0) to the end (s = 1), in skull space.
  const wide = (s) => 0.62 + 0.38 * Math.sin(Math.min(1, s / 0.62) * PI / 2) - 0.5 * Math.pow(clamp((s - 0.62) / 0.38), 2);
  function earLine(side, e, tip, n) {
    const L = [], q = { x: side * H.earX, y: H.earY, z: H.earZ }, ds = H.earLen / n, fold = H.fold[side > 0 ? 0 : 1];
    for (let i = 0; i <= n; i++) {
      const s = i / n, a = -(clamp(e.pitch, -0.6, 2.4) * mix(0.8, 1.06, s) + (0.12 + tip) * s * s), b = -(H.splay + clamp(e.splay, -0.7, 2.2) - 0.16 * s + fold * ss(0.3, 0.62, s)) * side, k = wide(s);
      L.push({ x: q.x, y: q.y, z: q.z, a, b, hw: H.earW * k, hh: 2.6 + 0.6 * k, th: H.earT * k });
      q.x += -Math.sin(b) * cos(a) * ds; q.y += cos(b) * cos(a) * ds; q.z += sin(a) * ds;
    }
    return L;
  }
  let TIP = 0;                                             // set by skull(), which the rig calls with the pose before the ears
  const ears = (side, e, hi) => earLine(side, e, TIP, hi ? 12 : 7).reverse();

  // letters for the bubble, in the hand of the others: [width, stroke ...] in a box 10 high
  const LETTERS = {
    T: [8, [[-0.2, 0.3], [8.3, -0.1]], [[4.2, 0.2], [3.9, 10.3]]],
    H: [8.2, [[0.3, -0.3], [0.1, 10.2]], [[8, -0.2], [8.1, 10]], [[0.2, 5.2], [8, 4.8]]],
    U: [8.4, [[0.1, -0.2], [0, 4.2], [0.5, 7.6], [1.9, 9.6], [4.1, 10.2], [6.3, 9.6], [7.8, 7.5], [8.2, 4], [8.3, -0.4]]],
    M: [10.6, [[0.2, 10.3], [0.9, 0.1], [4.7, 6.6], [8.5, -0.3], [9.5, 10]]],
    P: [7, [[0.4, 10.3], [0.2, 0]], [[0.1, 0.2], [4.4, -0.1], [6.6, 1.2], [6.8, 3.4], [5.2, 5.2], [0.4, 5.8]]],
  };
  function pose(p, API) {
    for (const k in LETTERS) if (!API.LETTERS[k]) API.LETTERS[k] = LETTERS[k];
    p = clone(p); const P = p.pelvis, C = p.chest, D = p.head, hx = D.x - C.x, hy = D.y - C.y, hz = D.z - C.z, up = C.y - P.y;
    P.y = 3.5 + 0.74 * P.y; C.y = P.y - 2 + 0.86 * up; P.z *= 0.72; C.z *= 0.74;
    D.x = C.x + 0.85 * hx; D.y = C.y + 0.76 * hy; D.z = C.z + 0.66 * hz + 2.5;
    const a = p.legFL, b = p.legFR, k = ss(8, 34, min(a.y, b.y)) * ss(28, 38, min(a.z, b.z));   // both paws on something high and far: its arms are short, so it stands up to it
    C.y += 7 * k; C.z += 5 * k; D.y += 7 * k; D.z += 4 * k;
    const o = p.eyes.open; p.eyes.open = o < 0.42 ? 0.1 * o : mix(0.042, max(o, 0.6), ss(0.42, 0.5, o));   // open or shut, hardly ever in between
    p.rab = { tip: clamp(p.tail.wave, -1.6, 2.2), nose: sin(p.tail.phase) };
    const sl = clamp(Math.atan2(C.y - P.y, max(4, hypot(C.x - P.x, C.z - P.z))), -0.6, 0.5) * (1 - ss(8, 18, up));   // the tail stands straight off the rump, however the back slopes
    Object.assign(p.tail, { lift: mix(180, mix(-42 - 22 * sl, 12, ss(8, 18, up)), clamp(p.tail.ground)) * DEG, curlUp: 0, side: 0, curlSide: 0, wave: 0, phase: 0, ground: 0 });
    return p;
  }
  // long hind feet
  const lumps = (sk, pose, API) => ['legBL', 'legBR'].map((n) => { const L = sk[n]; return [{ p: API.add(L.foot, L.dir, -1), r: 4.4 }, { p: API.add(L.foot, L.dir, 7), r: 3.9 }]; });

  // ---------------------------------------------------------------- paint
  // both cheeks and what lies between them, as one outline: the two are the same size, so it is one ellipse pulled apart
  function jowls(ctx, API, sk, q, k) {
    const A = sk.headAxes, P = [A.x, A.y, A.z].map(API.project), c = API.project(API.hp(sk, 0, q.y * k, q.z * k)), dx = P[0].x * q.x * k, dy = P[0].y * q.x * k, L = [];
    for (let i = 0; i < 40; i++) {
      const a = i / 40 * TAU, u = cos(a), v = sin(a), w = P.map((p, j) => (p.x * u + p.y * v) * q.r[j] * k), h = hypot(...w) || 1, s = dx * u + dy * v > 0 ? 1 : -1; let X = c.x + s * dx, Y = c.y + s * dy;
      P.forEach((p, j) => { X += p.x * q.r[j] * k * w[j] / h; Y += p.y * q.r[j] * k * w[j] / h; }); L.push([X, Y]);
    }
    if (L.reduce((s, p, i) => { const q = L[(i + 1) % L.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) < 0) L.reverse();   // the same way round as the skull, or the two cut a hole where they overlap
    poly(ctx, L);
  }

  // From the back to the front; whatever comes to lie in front of something light grows out of it instead of jumping (k = how far it is in front, 0..1).
  function paint(ctx, sk, pose, API, { hi, coat }) {
    const { V, project, smooth } = API, A = sk.headAxes, S = API.DIM.skull, hd = project(sk.head).depth, up = API.up(sk);
    const sd = API.nrm(API.sub(sk.chest, sk.pelvis), V(0, 1, 0)), bk = API.back(sk), lat = API.cross(bk, sd), l = API.len(API.sub(sk.chest, sk.pelvis)) / 2, r = 17.5;
    const E = ellipsoid(API, API.lerpV(sk.pelvis, sk.chest, 0.55), [unit(lat, r), unit(bk, r), unit(sd, l + r)]);
    const open = 1 - smooth(pose.rab.tip, 0.75, 1.15);                               // rolled into a ball (the ears wrapped round): only the face shows, no belly, no paws
    const lit = open * max(smooth(up, 0.5, 0.9), smooth(API.dot(E.q, V(0, -1, 0.35)), 0.3, 0.6));   // the light belly shows when it sits up or lies on its back
    if (lit > 0) cap(ctx, API, E, V(0, -1, 0.35), mix(1, 0.5, lit), coat.light);
    // legs, where they cross the light belly or the muzzle
    const legs = ['legFL', 'legFR', 'legBL', 'legBR'].map((n) => {
      const L = sk[n], a = project(L._front ? API.lerpV(L.hip, sk.chest, 0.22) : L.knee), b = project(L.paw), f = project(L.foot), w = L._front ? max(smooth(L.paw.y - pose.root.y, 12, 24), 1 - smooth(up, 0.35, 0.55)) : 1, over = open * w * smooth(f.depth - E.depth, -16, -8);
      return { over, top: min(over, smooth(f.depth - hd, 6, 12)), draw(k) { if (k <= 0) return; ctx.fillStyle = coat.fur; ctx.beginPath(); if (L._front) taper(ctx, a, 5.2 * k, b, 4.8 * k); else taper(ctx, a, 9.5 * k, b, 5 * k); ctx.fill(); ctx.beginPath(); taper(ctx, b, 4.8 * k, f, 5 * k); ctx.fill(); } };
    });
    for (const L of legs) L.draw(L.over);
    // head
    const hk = smooth(hd - E.depth, -8, 0);
    if (hk > 0) {
      const G = ellipsoid(API, sk.head, [unit(A.x, S[0] * 1.08), unit(A.y, S[1] * 1.06), unit(A.z, S[2] * 1.05)]);
      ctx.save(); ctx.beginPath(); API.lump(ctx, sk, 0, 0, 0, S[0] * hk, S[1] * hk, S[2] * hk); jowls(ctx, API, sk, CHEEK, hk);
      ctx.fillStyle = coat.fur; ctx.fill(); ctx.clip(); mask(ctx, API, G, coat.light); ctx.restore();
    }
    // inside of the ears: a strip down the leaf, turned a little outwards, so it shows from the side as well. The nearer ear covers the further one
    const pair = [1, -1].map((s) => {
      const e = s > 0 ? pose.earL : pose.earR, L = earLine(s, e, pose.rab.tip, 12), P = [], F = []; let face = 0;
      L.forEach((q, i) => {
        const ca = cos(q.a), sa = sin(q.a), cb = cos(q.b), sb = sin(q.b), c = API.hp(sk, q.x, q.y, q.z), w = (x, y, z) => V(A.x.x * x + A.y.x * y + A.z.x * z, A.x.y * x + A.y.y * y + A.z.y * z, A.x.z * x + A.y.z * y + A.z.z * z);
        const X = w(cb, sb, 0), Z = w(sb * sa, -cb * sa, ca), t = 0.5 * s, n = API.nrm(API.add(unit(Z, cos(t)), X, sin(t))), f = n.y * API.SE + n.z * API.CE;
        F.push([project(c), q.hw * H.head]); if (i > 1 && i < 12) { const k = Math.sin(PI * clamp((i - 1) / 11.4)) ** 0.7 * 0.56 * smooth(f, 0.02, 0.4); face = max(face, k);
          const o = API.add(API.add(c, Z, q.th * cos(t)), X, q.hw * sin(t) * 0.7), u = unit(X, cos(t)), v = unit(Z, -sin(t)), y = API.add(u, v); P.push([project(API.add(o, y, q.hw * k)), project(API.add(o, y, -q.hw * k))]); }
      });
      return { depth: F[8][0].depth, P, F, face };
    }).sort((a, b) => a.depth - b.depth);
    pair.forEach((q, i) => {
      if (i && pair[0].face >= 0.05) { const w = (j) => q.F[j][1] * smooth(q.F[j][0].depth - hd, -12, -4); ctx.fillStyle = coat.fur; for (let j = 3; j < 12; j++) if (w(j) > 0 && w(j + 1) > 0) { ctx.beginPath(); taper(ctx, q.F[j][0], w(j), q.F[j + 1][0], w(j + 1)); ctx.fill(); } }
      if (q.face < 0.05) return;
      const L = q.P.map((p) => p[0]).concat(q.P.map((p) => p[1]).reverse()), n = L.length;
      ctx.fillStyle = coat.pink; ctx.beginPath(); ctx.moveTo((L[n - 1].x + L[0].x) / 2, (L[n - 1].y + L[0].y) / 2); L.forEach((p, j) => { const z = L[(j + 1) % n]; ctx.quadraticCurveTo(p.x, p.y, (p.x + z.x) / 2, (p.y + z.y) / 2); }); ctx.closePath(); ctx.fill();
    });
    for (const L of legs) L.draw(L.top);
    // cotton tail
    { const q = sk.tail[sk.tail.length - 1], c = project(q), k = smooth(c.depth + 11 - API.depthAt(c.x, c.y, 1 << API.TAIL), 0, 5) * smooth(c.depth - project(sk.pelvis).depth, -17.5, -14); if (k > 0) { ctx.fillStyle = coat.light; ctx.beginPath(); ctx.arc(c.x, c.y, 5 * k, 0, TAU); ctx.fill(); } }
  }

  // ---------------------------------------------------------------- face: a small nose, never still
  function face(ctx, sk, pose, API, { coat }) {
    const tw = pose.rab.nose, D = API.decal(sk, 0, -0.17, 0.4), f = API.smooth(D(0, 0).f, 0.05, 0.22); if (f <= 0) return; ctx.globalAlpha *= f;
    const L = Array.from({ length: 16 }, (_, i) => { const a = i / 16 * TAU, s = sin(a); return D(cos(a) * (2.8 + 0.3 * tw) * (s < 0 ? 1 + 0.6 * s : 1), 0.6 * tw + s * (s > 0 ? 1.4 : 2.3)); }).filter((q) => q.ok);
    if (L.length > 2) { ctx.fillStyle = coat.nose; ctx.beginPath(); poly(ctx, L.map((q) => [q.u, q.v])); ctx.fill(); }
  }

  Rig.addAnimal('rabbit', {
    kind: 'rabbit', bubble: 18,
    coats: { rabbit: { label: 'Grey rabbit', fur: '#98A2AF', rim: '#78828F', eye: '#FFFFFF', lid: '#2E343C', pupil: '#14171B', spin: [[255, 255, 255], [92, 101, 112]], mouth: '#7A1E2A', light: '#EDEFF2', pink: '#F0A9AC', nose: '#E07C86' } },
    dim: { skull: H.skull, thigh: 11, shin: 10, upper: 10.5, fore: 10.5, tailN: 12, tailLen: 13, tailR0: 5.6, tailR1: 6, eyeAz: 0.52, eyeEl: 0.12, eyeR: 5.5, eyeW: 1.5, spinEl: 0.86, spinR: 6.4, spokeL: 4.7, spokeW: 3 },
    head: H.head, headPull: 1, scale: 1, badge: [24, 54, 0.6], body: { pelvis: [18.5, 19.5], mid: [19.5, 18], chest: [13.8, 14.5], neck: [11.5, 13], front: [6.6, 5.4], back: [[10.5, 13], [8.5, 10.5]], paw: 4.6, foot: [4.3, 6.8, 4.9] },
    earMelt: 3, earLoose: true, word: 'THUMP', mouth: false, skull: (p) => { TIP = p.rab ? p.rab.tip : 0; return skull(); }, ears, lumps, pose, paint, face,
  });
  // ---------------------------------------------------------------- movement, in the cat's measures; pose() above turns them into the rabbit's
  const sn = T.sin, cs = T.cos;                                   // of whole turns
  const plus = (p, d, k) => { if (k) for (const j in d) for (const c in d[j]) p[j][c] += d[j][c] * k; return p; };
  const less = (a, b) => { const o = {}; for (const j in a) { o[j] = {}; for (const c in a[j]) o[j][c] = a[j][c] - b[j][c]; } return o; };
  const cat = (n) => { const was = Clips.animal; Clips.animal = 'cat'; const p = Clips.clips[n].pose(0); Clips.animal = was; return p; };
  const own = {}, both = (p, pitch, splay = 0) => { p.earL.pitch += pitch; p.earR.pitch += pitch; p.earL.splay += splay; p.earR.splay += splay; return p; };
  const nose = (p, t, n) => { p.tail.wave = 0; p.tail.phase = TAU * n * t; return p; };       // n twitches in the clip

  own.idle = (t, h, b) => { const p = nose(b(t), t, 14), l = win(t, 0.66, 0.92, 0.06); p.earR.splay += 0.3 * l; p.earR.pitch += 0.2 * l; both(p, 0.04 * (1 - cs(t))); return p; };

  // Hopping. The hind feet push off together, the front feet take the landing one just after the other. On the floor a foot goes back at exactly the
  // stride's speed (the same path as the cat's, clips.js), so nothing slides; the middle of its path is the cat's too, as the controller counts on that.
  const STRIDE = Clips.strideLength.walk, HOP = { legBL: [0, 0.44], legBR: [0.02, 0.44], legFL: [0.52, 0.4], legFR: [0.6, 0.4] };
  function foot(ph, duty, lift) {
    ph = frac(ph); const half = STRIDE * duty / 2; if (ph < duty) return { z: half - STRIDE * ph, y: 0, curl: 0 };
    const h = 1 - duty, u = (ph - duty) / h, m = -STRIDE * h, u2 = u * u, u3 = u2 * u;
    return { z: (2 * u3 - 3 * u2 + 1) * -half + (u3 - 2 * u2 + u) * m + (3 * u2 - 2 * u3) * half + (u3 - u2) * m, y: lift * Math.pow(sin(PI * Math.pow(u, 0.85)), 1.25), curl: Math.pow(sin(PI * Math.pow(u, 0.7)), 2) };
  }
  own.walk = (t, h, b) => {
    const p = nose(b(t), t, 2), I = cat('idle');
    for (const k in HOP) { const f = foot(t - HOP[k][0], HOP[k][1], k[3] === 'F' ? 9 : 10), L = p[k]; L.x = (k[4] === 'L' ? 1 : -1) * 8.6; L.z = (k[3] === 'F' ? 17 : -17) + f.z; L.y = f.y; L.curl = 0.6 * f.curl; }
    const far = cs(t - 0.46);                                      // +1 stretched out, -1 gathered up
    Object.assign(p.pelvis, { x: 0, y: 27.5 + 5.5 * cs(t - 0.72), z: -15.5 - 3 * far, roll: 0 }); Object.assign(p.chest, { x: 0, y: 28.5 + 5 * cs(t - 0.28), z: 13.5 + 3 * far, roll: 0 });
    Object.assign(p.head, { x: 0, y: 53 + 5.5 * cs(t - 0.33), z: 24 + 3 * far, yaw: 0, roll: 0, pitch: 3 * DEG - 7 * DEG * cs(t - 0.24) });
    both(p, 0.3 + 0.26 * cs(t - 0.4) - p.earL.pitch); p.earL.splay = p.earR.splay = -0.16; p.tail.wave = 0.15 + 0.4 * cs(t - 0.52);
    p.shadow.scale = 1 - 0.05 * (0.5 + 0.5 * far); return p;
  };
  // the cat's bounding feet, with the body thrown much higher and the ears streaming
  own.run = (t, h, b) => {
    const p = nose(b(t), t, 2), far = cs(t - 0.36), air = 0.5 + 0.5 * cs(2 * t - 0.74);
    p.pelvis.y = 25 + 5 * air + 6 * cs(t - 0.74); p.chest.y = 26 + 5 * air + 6 * cs(t - 0.22); p.pelvis.z = -16 - 5 * far; p.chest.z = 14 + 6 * far;
    p.head.y = 47 + 5 * air + 6 * cs(t - 0.27); p.head.z = 27 + 5 * far; p.head.pitch = 5 * DEG - 9 * DEG * cs(t - 0.2);
    p.earL.pitch = p.earR.pitch = 0.95 + 0.25 * cs(t - 0.36); p.earL.splay = p.earR.splay = 0.02; p.tail.wave = 0.25 + 0.35 * cs(t - 0.5); return p;
  };

  // sits up; now and then an ear turns to listen
  const up = (p) => add(p, { pelvis: { y: 1 }, chest: { y: 1 }, head: { y: 1, roll: -0.06 } });
  own.sit = (t, h, b) => { const p = nose(up(b(t)), t, 14), l = win(t, 0.14, 0.36, 0.05), r = win(t, 0.58, 0.86, 0.05); p.earL.splay += 0.45 * l; p.earL.pitch += 0.25 * l; p.earR.splay += 0.45 * r; p.earR.pitch += 0.3 * r; p.head.yaw += 5 * DEG * (l - r); return p; };
  own.loading = (t, h, b) => { const p = nose(up(b(t)), t, 12); for (const s of [1, -1]) { const e = s > 0 ? p.earL : p.earR, q = 2 * t + (s > 0 ? 0 : 0.5); e.pitch += 0.38 - 0.38 * cs(q); e.splay += 0.1 - 0.1 * cs(q - 0.08); } p.tail.wave = 0; return p; };

  // asleep: a loaf, feet tucked under, ears laid along the back
  const loaf = (p) => { Object.assign(p.pelvis, { x: 1, y: 20, z: -11 }); Object.assign(p.chest, { x: 0, y: 14.5, z: 7 }); Object.assign(p.head, { x: 1, y: 26, z: 17, yaw: 14 * DEG, pitch: 7 * DEG, roll: 4 * DEG });
    Object.assign(p.legFL, { x: 7, z: 14, curl: 0.4 }); Object.assign(p.legFR, { x: -6, z: 15, curl: 0.4 }); Object.assign(p.legBL, { x: 11, z: -1, curl: 0 }); Object.assign(p.legBR, { x: -11, z: -1, curl: 0 });
    Object.assign(p.earL, { pitch: 1.42, splay: -0.1 }); Object.assign(p.earR, { pitch: 1.42, splay: -0.1 }); p.tail.wave = 0.45; p.tail.phase = 0; return p; };
  own.sleep = (t, h, b) => { const p = b(t), br = 0.5 - 0.5 * cs(t), f = bump(t, 0.72, 0.03) + 0.6 * bump(t, 0.79, 0.03); loaf(p); p.pelvis.y += 2 * br; p.chest.y += 2 * br; p.head.y += 1.6 * (0.5 - 0.5 * cs(t - 0.08)); p.earL.pitch -= 0.25 * f; return p; };
  const toSleep = less(own.sleep(0, 0, () => cat('sleep')), cat('sleep')), toSit = less(up(cat('sit')), cat('sit'));
  own.lieDown = (t, h, b) => { const p = plus(plus(b(t), toSit, ss(0.05, 0.24, t) * (1 - ss(0.36, 0.56, t))), toSleep, ss(0.5, 0.88, t)); p.tail.phase = TAU * 6 * min(1, t / 0.8); p.tail.wave = 0.45 * ss(0.5, 0.88, t); return p; };
  own.wake = (t, h, b) => { const p = plus(b(t), toSleep, 1 - ss(0.04, 0.3, t)); p.tail.phase = TAU * 9 * t; p.tail.wave = 0.45 * (1 - ss(0.04, 0.3, t)) + 0.3 * win(t, 0.4, 0.68, 0.1); both(p, 0.6 * win(t, 0.4, 0.68, 0.1)); return p; };

  // the paws are the cat's; the ears trail behind the blow
  const swat = (t, h, b) => { const p = b(t, h); p.tail.wave = 0; p.tail.phase = TAU * 2 * t; const k = 0.35 * bump(t, 0.3, 0.14) - 0.3 * bump(t, 0.47, 0.1); both(p, k); p.tail.wave = 0.9 * k; return p; };
  own.pawLeft = own.pawRight = own.pawBoth = swat;

  // a binky: two leaps for joy with half a turn and a twist in each
  const JOY = (() => {
    const I = cat('idle'), dn = over(I, { pelvis: { y: 19 }, chest: { y: 20 }, head: { y: 41, pitch: 5 * DEG } }), fly = over(I, { pelvis: { y: 31, z: -19 }, chest: { y: 33, z: 17 }, head: { y: 58, z: 26, pitch: -10 * DEG }, legFL: { y: 7, z: 24, curl: 0.5 }, legFR: { y: 7, z: 24, curl: 0.5 }, legBL: { y: 3, z: -27 }, legBR: { y: 3, z: -27 } });
    const s = over(up(cat('sit')), { head: { x: 0, yaw: 0.1, roll: 0 }, legBL: { x: 11, z: -10 }, legBR: { x: -11, z: -10 }, legFL: { x: 8.6, z: 17 }, legFR: { x: -8.6, z: 17 }, pelvis: { y: 17, z: -11 } });
    return seq([[0, I], [0.09, dn], [0.2, fly], [0.36, dn], [0.42, dn], [0.53, fly], [0.69, dn], [0.77, s], [0.88, s], [1, I]]);
  })();
  own.purr360 = (t, h, b) => {
    const p = JOY(t), q = b(t), e = b(t).fx; let air = 0, yaw = 0, tw = 0;
    for (const a of [0.12, 0.45]) { const u = clamp((t - a) / 0.23); air += 4 * u * (1 - u); yaw += PI * ss(0, 1, u); tw += (a < 0.3 ? 1 : -1) * sin(TAU * u) * (u > 0 && u < 1 ? 1 : 0) * sin(PI * u); }
    p.root.yaw = yaw; p.root.y = 27 * air; p.shadow.scale = 1 - 0.3 * air; p.shadow.alpha = 1 - 0.45 * air;
    p.pelvis.roll = 0.5 * tw; p.chest.roll = -0.3 * tw; p.root.roll = 0.26 * tw; p.head.roll += 0.35 * tw; p.legBL.x += 7 * tw; p.legBR.x += 7 * tw;
    const f = (x) => { let v = 0; for (const a of [0.12, 0.45]) v += 0.55 * bump(x, a + 0.05, 0.07) - 0.35 * bump(x, a + 0.18, 0.07) + 0.45 * bump(x, a + 0.27, 0.05); return v; };
    both(p, f(t) + 0.12 * win(t, 0.74, 0.95, 0.06), 0.25 * air); p.tail.wave = 1.2 * f(t - 0.02) * win(t, 0.02, 0.98, 0.04); p.tail.phase = TAU * 8 * t;
    p.eyes.happy = q.eyes.happy; Object.assign(p.fx, e); return p;
  };

  // whirls with the ears flying outwards, tips over onto its back and paddles
  own.spinFall = (t, h, b) => {
    const p = b(t), k = ss(0.5, 0.57, t) * (1 - ss(0.86, 0.91, t)), w = win(t, 0.07, 0.46, 0.08), f = 0.3 * sn((t - 0.64) / 0.115) * win(t, 0.62, 0.86, 0.05); p.root.pivotY = 20 * ss(0, 0.05, t) * (1 - ss(0.95, 1, t)); p.root.y *= 1 - k;
    for (const n of ['legFL', 'legFR', 'legBL', 'legBR']) { const L = p[n]; L.y = L.y < 0 ? 0.6 * L.y : L.y; L.x *= 1 - 0.3 * k; L.z *= 1 - 0.15 * k; }
    both(p, 0.35 * w + 0.5 * k + f, 1.0 * w + 0.25 * k); p.tail.wave = 0.2 * w + f; p.tail.phase = 0; p.tail.ground = 1; return p;
  };

  // rolled up, the ears wrapped along the back
  const BALL = over(cat('roll'), { root: { pivotY: 21, pitch: 0, y: 0 }, pelvis: { y: 23.5, z: -4 }, chest: { y: 25.5, z: 3 }, head: { y: 24, z: 5, pitch: 22 * DEG }, earL: { pitch: 1.95, splay: -0.05 }, earR: { pitch: 1.95, splay: -0.05 }, shadow: { scale: 1 },
    tail: { wave: 1.3, phase: 0, ground: 0 }, legFL: { x: 7, y: 9, z: 10 }, legFR: { x: -7, y: 9, z: 10 }, legBL: { x: 9, y: 8, z: 0 }, legBR: { x: -9, y: 8, z: 0 } });
  own.roll = (t) => { const p = clone(BALL); p.root.pitch = TAU * t; return p; };

  // ---------------------------------------------------------------- the volume keys: a rabbit does not call, it thumps
  // Hind foot up and down hard, twice in one breath: on the floor at 0.12 s and 0.48 s; kept going, it does so in pairs, every 1.08 s. The controller lays this over any clip.
  const thud = (c) => { // [how high the foot is, the jolt after it has landed]
    let up = 0, jolt = 0; const n = Math.round((c - 0.12) / 0.36);
    for (let i = max(0, n - 1); i <= n + 1; i++) { if (i % 3 === 2) continue; const u = c - 0.12 - 0.36 * i; if (u > -0.12 && u < 0) up += u < -0.05 ? ss(-0.12, -0.05, u) : 1 - ((u + 0.05) / 0.05) ** 2; if (u >= 0 && u < 0.24) jolt += ss(0, 0.03, u) * (1 - u / 0.24) ** 2 * cos(u * 26); }
    return [up, jolt];
  };
  function thump(p, e, loud, clock) {
    const k = clamp(e), q = ss(0, 0.1, e) * (0.6 + 0.4 * loud), [lift, jolt] = thud(clock);
    p.pelvis.y += (-2.5 * k + 7 * lift - 3.5 * jolt) * q; p.pelvis.roll += 0.14 * lift * q; p.chest.y += (2.5 * k - 1.6 * jolt) * q; p.head.y += (3.5 * k - 2.4 * jolt) * q; p.head.pitch -= 5 * DEG * k * q;
    p.legBL.y += 22 * lift * q; p.legBL.z -= 5 * lift * q; p.legBL.x += 3 * lift * q;
    for (const E of [p.earL, p.earR]) { E.pitch = mix(E.pitch, 0.02 + 0.16 * jolt * loud, k); E.splay = mix(E.splay, -0.06 + 0.05 * jolt, k); } p.tail.wave = mix(p.tail.wave, 0.35 * jolt * loud, k);
    p.eyes.open = max(p.eyes.open, mix(p.eyes.open, 1.12, k)); p.fx.meow = max(p.fx.meow, k); p.fx.loud = loud; p.fx.boil = Math.floor(clock * 7) % 3; return p;
  }
  const calls = Clips.scream;
  Clips.scream = (p, e, loud, clock) => Clips.animal === 'rabbit' ? thump(p, e, loud, clock) : calls(p, e, loud, clock);
  const I0 = cat('idle');
  own.meow = (t) => { const p = thump(clone(I0), Clips.meowAt(t), 1, t * 1.1); p.tail.phase = TAU * 3 * t; return p; };

  const reach = Clips.stretchAt;                                  // long and low, the ears back
  Clips.stretchAt = (t, h) => { const p = reach(t, h); if (Clips.animal !== 'rabbit') return p; p.pelvis.y -= 3 - 2.4 * clamp(h / 32); both(p, 1.05 - 0.4 * clamp(h / 34) + 0.05 * sn(t)); p.tail.wave = 0.15; p.tail.phase = TAU * 10 * t; return p; };
  own.stretch = (t) => Clips.stretchAt(t, 0);
  Clips.own.rabbit = own;
  if (typeof module !== 'undefined') module.exports = g.CatRig;
})(typeof globalThis !== 'undefined' ? globalThis : window);
