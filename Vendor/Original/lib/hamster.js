/* The hamster: a third animal on the cat's skeleton (see SPEC.md, "Other animals"). Plain script, loaded after rig.js and clips.js.
   One egg of a body with the head sunk into it, full cheeks, small round ears set wide, a stub of a tail, tiny pink paws.
   Two channels of the pose that a stub tail has no use for carry what the cat does not have, so the controller blends them like the rest:
   tail.wave = how full the cheeks are (0..1), tail.phase = the twitching of the nose (radians). */
(function (g) {
  'use strict';
  const node = typeof require !== 'undefined';
  const Rig = g.CatRig || (node ? require('./rig.js') : null), Clips = g.CatClips || (node ? require('./clips.js') : null);
  const { sin, cos, sqrt, max, min, abs, PI, hypot } = Math, TAU = PI * 2;
  const T = Clips.tools, { clamp, mix, ss, bump, win, clone, over, add, seq, DEG } = T;

  // proportions: head size, skull and cheek radii, where the cheeks and ears sit, radius of the egg; how pose() shrinks the cat's measures; the tail
  const H = { head: 0.92, skull: [24.5, 20.5, 21], cheek: [12, 10, 11], cx: 15, cy: -8.5, cz: 6, bodyR: 18, earX: 19, earY: 16, earR: 7.2, bz: 0.55, hy: 0.62, hz: 0.6, hz0: 4, by: 10.5, tl: -40, tlen: 11.5, tr: [3, 2.6] };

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

  // The mask of the face: two cheeks and a muzzle, three round caps melted into one edge without corners. Worked out once, as points of the unit ball.
  const MASK = (() => {
    const nr = (v) => { const l = hypot(...v); return v.map((q) => q / l); }, dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], n = 64, r = [];
    const caps = [[nr([0.62, -0.5, 0.62]), 0.79], [nr([-0.62, -0.5, 0.62]), 0.79], [nr([0, -0.6, 1]), 0.82]], m = nr([0, -0.62, 1]), e1 = [1, 0, 0], e2 = [0, m[2], -m[1]];
    const at = (f, a) => [0, 1, 2].map((i) => m[i] * cos(a) + (e1[i] * cos(f) + e2[i] * sin(f)) * sin(a));
    for (let i = 0; i < n; i++) { let a = 1.6; while (a > 0.1 && !caps.some(([c, k]) => dt(at(i / n * TAU, a), c) > k)) a -= 0.005; r.push(a); }
    for (let z = 0; z < 5; z++) { const o = r.slice(); for (let i = 0; i < n; i++) r[i] = (o[(i + n - 1) % n] + 2 * o[i] + o[(i + 1) % n]) / 4; }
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
  const cheeks = (pose) => { const f = (pose.ham || {}).cheek || 0; return { x: H.cx + 2.5 * f, y: H.cy, z: H.cz, r: [H.cheek[0] + 3.4 * f, H.cheek[1] + 2.6 * f, H.cheek[2] + 2 * f] }; };
  function skull(pose) { const q = cheeks(pose); return [[Object.assign({}, q), Object.assign({}, q, { x: -q.x })]]; }
  // ears: a small ball, half sunk into the head; pitch folds it back, splay turns it outwards
  const earAt = (side, e) => {
    const a = -clamp(e.pitch, -0.5, 1.7) * 0.8, b = -0.52 - 0.5 * clamp(e.splay, -0.6, 1), r = H.earR, px = H.earX - 4, py = H.earY - 5, pz = -2;
    const y1 = r * 0.95 * cos(a), z1 = r * 0.95 * sin(a);
    return { x: side * (px - y1 * sin(b)), y: py + y1 * cos(b), z: pz + z1, a, b: side * b, r };
  };
  function ears(side, e) { const q = earAt(side, e), L = []; for (let i = 0; i < 3; i++) { const k = 1 - i * 0.18; L.push({ x: q.x * k + side * (H.earX - 6) * (1 - k), y: q.y * k + (H.earY - 7) * (1 - k), z: q.z * k - 2 * (1 - k), hw: q.r, hh: q.r, th: q.r, a: q.a, b: q.b }); } return L; }

  // letters for the bubble, in the hand of the others: [width, stroke ...] in a box 10 high
  const LETTERS = {
    S: [7, [[6.9, 1.6], [5.4, 0.1], [2.6, -0.1], [0.5, 1.7], [1.1, 3.9], [3.6, 5], [6.1, 6.3], [6.6, 8.3], [4.7, 10], [2, 10], [-0.2, 8.3]]],
    Q: [10.2, [[5.4, -0.2], [2.3, 0.4], [0.3, 2.8], [0, 6], [1.5, 9], [4.4, 10.2], [7.4, 9], [9.1, 6.2], [9, 3], [7.1, 0.6], [4.2, -0.1]], [[5.4, 6.9], [9.8, 10.9]]],
    U: [8.4, [[0.1, -0.2], [0, 4.2], [0.5, 7.6], [1.9, 9.6], [4.1, 10.2], [6.3, 9.6], [7.8, 7.5], [8.2, 4], [8.3, -0.4]]],
    A: [8.8, [[-0.2, 10.2], [4.3, -0.4], [8.9, 10]], [[1.7, 6.8], [7.2, 6.5]]],
    K: [7.4, [[0.4, -0.3], [0.2, 10.2]], [[7, -0.2], [0.6, 5.6]], [[2.5, 4.2], [7.6, 10.2]]],
  };
  function pose(p, API) {
    for (const k in LETTERS) if (!API.LETTERS[k]) API.LETTERS[k] = LETTERS[k];
    p = clone(p); const P = p.pelvis, C = p.chest, D = p.head;
    const hx = D.x - C.x, hy = D.y - C.y, hz = D.z - C.z, up = C.y - P.y;
    P.y = H.by + 1 + 0.36 * P.y; C.y = P.y - 1 + 0.62 * up; P.z *= H.bz; C.z *= H.bz;
    D.x = C.x + 0.75 * hx; D.y = C.y + H.hy * hy; D.z = C.z + H.hz * hz + H.hz0;
    const a = p.legFL, b = p.legFR, k = ss(0, 34, min(a.y, b.y)) * ss(28, 38, min(a.z, b.z));   // both paws on something high and far: short arms, so it stands up to it
    C.y += 11 * k; C.z += 4 * k; D.y += 11 * k; D.z += 3 * k;
    for (const l of [p.legBL, p.legBR]) if (l.y > 0) l.y *= 0.5;                      // short hind legs barely leave the floor
    const o = p.eyes.open; p.eyes.open = o < 0.42 ? 0.1 * o : mix(0.042, max(o, 0.6), ss(0.42, 0.5, o));   // beady eyes: open or shut, hardly ever in between
    p.ham = { cheek: clamp(max(p.tail.wave, p.spinner.alpha * (0.72 + 0.28 * T.sin(p.spinner.phase)))), nose: sin(p.tail.phase) };
    p.tail = Object.assign(p.tail, { lift: mix(180, mix(H.tl, 35, ss(4, 16, up)), clamp(p.tail.ground)) * DEG, curlUp: 0.6, side: 0.4 * clamp(p.tail.side, -0.6, 0.6), curlSide: 0, wave: 0, phase: 0 });
    return p;
  }

  // ---------------------------------------------------------------- paint
  // both cheeks and what lies between them, as one outline: the two are the same size, so it is one ellipse pulled apart
  function jowls(ctx, API, sk, q, k) {
    const A = sk.headAxes, P = [A.x, A.y, A.z].map(API.project), c = API.project(API.hp(sk, 0, q.y * k, q.z * k)), dx = P[0].x * q.x * k, dy = P[0].y * q.x * k, L = [];
    for (let i = 0; i < 40; i++) {
      const a = i / 40 * TAU, u = cos(a), v = sin(a), w = P.map((p, j) => (p.x * u + p.y * v) * q.r[j] * k), h = hypot(...w) || 1, s = dx * u + dy * v > 0 ? 1 : -1; let X = c.x + s * dx, Y = c.y + s * dy;
      P.forEach((p, j) => { X += p.x * q.r[j] * k * w[j] / h; Y += p.y * q.r[j] * k * w[j] / h; }); L.push([X, Y]);
    }
    poly(ctx, L);
  }

  // What crosses what: everything is laid down from the back to the front, and a paw, an ear or the head that comes to lie in front of something grows out of it
  // instead of jumping (k = how far it is in front, 0..1).
  function paint(ctx, sk, pose, API, { coat }) {
    const { V, project, smooth } = API, A = sk.headAxes, S = API.DIM.skull, hd = project(sk.head).depth;
    // body: an ellipsoid a touch larger than the egg, cream underneath
    const sd = API.nrm(API.sub(sk.chest, sk.pelvis), V(0, 1, 0)), bk = API.back(sk), lat = API.cross(bk, sd), l = API.len(API.sub(sk.chest, sk.pelvis)) / 2, r = H.bodyR + 1.5, up = API.up(sk);
    const E = ellipsoid(API, API.lerpV(sk.pelvis, sk.chest, 0.5), [unit(lat, r), unit(bk, r), unit(sd, l + r)]);
    // legs: the pink paw; the fur of the leg only where it would cross the belly
    const legs = ['legFL', 'legFR', 'legBL', 'legBR'].map((n) => {
      const L = sk[n], a = project(L._front ? API.lerpV(L.hip, sk.chest, 0.22) : L.knee), b = project(L.paw), d = L.dir, s = API.nrm(API.cross(V(0, 1, 0), d), V(1, 0, 0));
      const F = ellipsoid(API, L.foot, [unit(s, 5.4), unit(API.cross(d, s), 4.8), unit(d, 7.2)]), c = project(L.foot), w = L._front ? smooth(L.paw.y - pose.root.y, 12, 26) : 1;
      const overBody = smooth(F.depth - E.depth, -7, -1), overHead = min(overBody, smooth(F.depth - hd, 3, 9));
      const fur = (k) => { if (k > 0 && w > 0) { ctx.fillStyle = coat.fur; ctx.beginPath(); if (L._front) taper(ctx, a, 5 * w * k, b, 4.6 * w * k); else taper(ctx, a, 8.2 * k, b, 5 * k); ctx.fill(); } }, paw = (k) => { if (k <= 0) return;
        ctx.fillStyle = coat.pink; ctx.beginPath(); poly(ctx, Array.from({ length: 20 }, (_, i) => { const q = F.rim(i / 20 * TAU); return [c.x + (q[0] - c.x) * k, c.y + (q[1] - c.y) * k]; })); ctx.fill();
      };
      return { depth: F.depth, overBody, overHead, fur, paw };
    }).sort((a, b) => a.depth - b.depth);
    const show = (k) => { for (const L of legs) L.fur(k(L)); for (const L of legs) L.paw(k(L)); };
    // head: cream muzzle and cheeks
    const q = cheeks(pose), G = ellipsoid(API, sk.head, [unit(A.x, S[0] * 1.14), unit(A.y, S[1] * 1.06), unit(A.z, S[2] * 1.05)]);
    const head = (k) => {
      if (k <= 0) return;
      ctx.save(); ctx.beginPath(); API.lump(ctx, sk, 0, 0, 0, S[0] * k, S[1] * k, S[2] * k); jowls(ctx, API, sk, q, k);
      ctx.fillStyle = coat.fur; ctx.fill(); ctx.clip(); mask(ctx, API, G, coat.cream); ctx.restore();
    };
    const hk = smooth(hd - E.depth, -8, 0);
    show((L) => L.overBody < 1 ? 1 : 0);
    if (hk < 1) head(1);
    ctx.fillStyle = coat.fur; ctx.beginPath(); outline(ctx, E); ctx.fill();
    cap(ctx, API, E, V(0, -1, mix(0.35, 0.1, up)), mix(0.56, 0.42, up), coat.cream);
    show((L) => L.overHead < 1 ? L.overBody : 0);
    head(hk);
    // inside of the ears: opens forwards and outwards, so it shows from the front as well as from the side
    for (const s of [1, -1]) {
      const e = earAt(s, s > 0 ? pose.earL : pose.earR), ca = cos(e.a), sa = sin(e.a), cb = cos(e.b), sb = sin(e.b);
      const m = (x, y, z) => { const y1 = y * ca - z * sa, z1 = y * sa + z * ca, X = x * cb - y1 * sb, Y = x * sb + y1 * cb; return V(A.x.x * X + A.y.x * Y + A.z.x * z1, A.x.y * X + A.y.y * Y + A.z.y * z1, A.x.z * X + A.y.z * Y + A.z.z * z1); };
      const B = ellipsoid(API, API.hp(sk, e.x, e.y, e.z), [m(e.r, 0, 0), m(0, e.r, 0), m(0, 0, e.r)]), w = project((s > 0 ? sk.earL : sk.earR).tip);
      const k = smooth(w.depth + e.r - API.depthAt(w.x, w.y, 1 << API.EARL | 1 << API.EARR | 1 << API.SKULL), 2, 7) * smooth(B.depth - hd, -16, -9); if (k <= 0) continue;   // sunk into the body when it curls up
      cap(ctx, API, B, V(s * 0.6, 0.05, 1), mix(1, 0.72, k), coat.pink, 16);
    }
    for (const L of legs) L.fur(L.overHead ** 4); for (const L of legs) L.paw(L.overHead);
  }

  // ---------------------------------------------------------------- face: a tiny nose, and a mouth with two front teeth when it squeaks
  function face(ctx, sk, pose, API, { hi, coat }) {
    const mo = clamp(pose.mouth.open, 0, 1.15), al = ctx.globalAlpha, tw = (pose.ham || {}).nose || 0;
    const D = API.decal(sk, 0, -0.2, 0.4), f = API.smooth(D(0, 0).f, 0.05, 0.22); if (f <= 0) return; ctx.globalAlpha = al * f;
    const fill = (L, col) => { const s = L.map((q) => D(q[0], q[1])).filter((q) => q.ok); if (s.length < 3) return; ctx.fillStyle = col; ctx.beginPath(); poly(ctx, s.map((q) => [q.u, q.v])); ctx.fill(); };
    if (mo > 0.03) {
      const w = mix(2, 6, sqrt(min(1, mo))), h = 10.5 * mo, top = -3.2;
      fill(Array.from({ length: 24 }, (_, i) => { const a = i / 24 * TAU, s = sin(a); return [cos(a) * w * (s > 0 ? 1 : 1 - 0.12 * s * s), top + s * (s > 0 ? 1.6 : h)]; }), coat.mouth);
      const t = 3.4 * min(1, mo * 1.5); fill([[-2.3, top + 1.4], [2.3, top + 1.4], [2, top - t], [-2, top - t]], '#FFFFFF');
    }
    fill(Array.from({ length: 16 }, (_, i) => { const a = i / 16 * TAU, s = sin(a); return [cos(a) * (2.7 + 0.25 * tw) * (s < 0 ? 1 + 0.45 * s : 1), 0.7 * tw + s * (s > 0 ? 1.5 : 2.1)]; }), coat.nose);
  }

  Rig.addAnimal('hamster', {
    coats: { hamster: { label: 'Golden hamster', fur: '#EDBB72', rim: '#D99F52', eye: '#FFF6E2', lid: '#5A3512', pupil: '#1D0D04', spin: [[255, 255, 255], [176, 112, 42]], mouth: '#7A1E2A',
      cream: '#FFF3DC', pink: '#F2A79B', nose: '#D9695F' } },
    dim: { skull: H.skull, thigh: 9, shin: 8.5, upper: 10, fore: 10, tailN: 12, tailLen: H.tlen, tailR0: H.tr[0], tailR1: H.tr[1], eyeAz: 0.45, eyeEl: 0.16, eyeR: 5.7, eyeW: 1.5, spinEl: 0.92, spinR: 6.6, spokeL: 4.8, spokeW: 3.1 },
    head: H.head, headPull: 1, scale: 0.94, badge: [23, 52, 0.68], body: { pelvis: [H.bodyR + 2, H.bodyR + 2.5], mid: [H.bodyR + 1, H.bodyR + 1], chest: [H.bodyR - 1.5, H.bodyR - 1], neck: [H.bodyR - 2, H.bodyR - 0.5], front: [6.4, 5.4], back: [[8, 10], [6.6, 8]], paw: 4.5, foot: [4.2, 6.4, 4.8] },
    earMelt: 3, earLoose: true, word: 'SQUEAK', mouth: false, skull, ears, pose, paint, face,
  });

  // ---------------------------------------------------------------- movement: the cat's clips, changed where a hamster would do it differently. All in the cat's
  // measures; pose() above turns them into the hamster's.
  const twitch = (p, t, a, b, n) => { p.tail.phase = 1.5 * win(t, a, b, (b - a) * 0.25) * T.sin(n * (t - a) / (b - a)); return p; };
  const plus = (p, d, k) => { if (k) for (const j in d) for (const c in d[j]) p[j][c] += d[j][c] * k; return p; };
  const less = (a, b) => { const o = {}; for (const j in a) { o[j] = {}; for (const c in a[j]) o[j][c] = a[j][c] - b[j][c]; } return o; };
  const base = (n) => { const was = Clips.animal; Clips.animal = 'cat'; const p = Clips.clips[n].pose(0); Clips.animal = was; return p; };

  // upright on its haunches, both front paws together under the chin
  const upright = (p) => { add(p, { pelvis: { y: 2 }, chest: { y: 6 }, head: { y: 5, roll: -0.05 } }); Object.assign(p.legFL, { x: 5.4, y: 21, z: 20.5, curl: 0.4 }); Object.assign(p.legFR, { x: -5.4, y: 21, z: 20.5, curl: 0.4 }); return p; };
  const idle = (t, h, b) => { const p = twitch(b(t), t, 0.08, 0.26, 5); if (t > 0.6) twitch(p, t, 0.76, 0.96, 6); p.tail.wave = 0.75 * win(t, 0.36, 0.72, 0.08) * (0.85 + 0.15 * T.cos(8 * t)); return p; };
  const sit = (t, h, b) => {
    const p = twitch(upright(b(t)), t, 0.06, 0.34, 9); if (t > 0.5) twitch(p, t, 0.62, 0.94, 10);
    const rub = win(t, 0.62, 0.94, 0.08) * T.sin(5 * t), up = win(t, 0.08, 0.36, 0.08);            // sniffs the air, then rubs its paws
    p.legFL.y += 1.5 * rub; p.legFR.y -= 1.5 * rub; p.head.y += 1.5 * up; p.head.pitch -= 7 * DEG * up; return p;
  };
  const loading = (t, h, b) => { const p = upright(b(t)), n = T.sin(4 * t); p.legFL.y += 0.8 * n; p.legFR.y += 0.8 * n; p.head.y += 0.5 * n; return twitch(p, t, 0, 1, 16); };

  // asleep: rolled up, the nose tucked in
  const curl = (p) => { Object.assign(p.pelvis, { x: 2, y: 22, z: -7 }); Object.assign(p.chest, { x: 0, y: 19, z: 3 }); Object.assign(p.head, { x: 3, y: 8, z: 7, yaw: 38 * DEG, pitch: 20 * DEG, roll: 8 * DEG });
    Object.assign(p.legFL, { x: 12, z: 6, curl: 0 }); Object.assign(p.legFR, { x: -5, z: 9, curl: 0 }); p.tail.ground = 0; Object.assign(p.legBL, { x: 11, z: 2 }); Object.assign(p.legBR, { x: -9, z: -6 }); return p; };
  const sleep = (t, h, b) => { const p = b(t), br = 0.5 - 0.5 * T.cos(t); curl(p); p.pelvis.y += 3 * br; p.chest.y += 3 * br; p.head.y += 1.2 * br; return p; };
  const toSleep = less(curl(base('sleep')), base('sleep')), toSit = less(upright(base('sit')), base('sit'));
  const lieDown = (t, h, b) => plus(plus(b(t), toSit, ss(0.05, 0.24, t) * (1 - ss(0.36, 0.56, t))), toSleep, ss(0.56, 0.9, t));
  const wake = (t, h, b) => plus(b(t), toSleep, 1 - ss(0.06, 0.32, t));

  // low and quick: the body hardly rises, it only stretches and gathers a little
  const walk = (t, h, b) => { const p = b(t); p.pelvis.x += 1.2 * T.cos(t - 0.31); p.pelvis.y += 1.6 * T.cos(4 * t); p.chest.y += 1.6 * T.cos(4 * t - 0.3); p.head.y -= 1.5; return p; };
  const run = (t, h, b) => {
    const p = b(t), k = 0.35; for (const j of ['pelvis', 'chest', 'head']) for (const c of ['y', 'z']) p[j][c] = mix({ pelvis: { y: 27, z: -16.5 }, chest: { y: 26, z: 15 }, head: { y: 46, z: 29 } }[j][c], p[j][c], k);
    const q = 1.6 * T.cos(4 * t); p.pelvis.y += q; p.chest.y += q; p.head.y += 0.6 * q; p.earL.pitch += 0.2; p.earR.pitch += 0.2; return p;
  };

  // content: hops round to the viewer, sits up and washes its face
  const wrap = (a) => Math.atan2(sin(a), cos(a));
  const purr = (() => {
    const I = base('idle'), S = upright(over(base('sit'), { head: { x: 0, z: 13, yaw: 0, roll: 0, pitch: 6 * DEG }, legBL: { x: 13, z: 8 }, legBR: { x: -13, z: 8 }, tail: I.tail }));
    const crouch = over(I, { pelvis: { y: 20 }, chest: { y: 24 }, head: { y: 44 } });
    return seq([[0, I], [0.06, crouch], [0.2, S], [0.84, S], [1, I]]);
  })();
  const purr360 = (t, h, b) => {
    const p = purr(t), q = b(t), turn = -0.9 * wrap(h == null ? -PI / 4 : h), on = win(t, 0.2, 0.86, 0.08), n = 6 * (t - 0.2) / 0.66;
    p.root.yaw = turn * ss(0.06, 0.2, t) * (1 - ss(0.86, 0.98, t));
    const hop = (bump(t, 0.13, 0.07) + bump(t, 0.92, 0.06)) * min(1, 0.35 + abs(turn)); p.root.y = 9 * hop; p.shadow.scale = 1 - 0.1 * hop;
    for (const s of [1, -1]) { const L = s > 0 ? p.legFL : p.legFR, a = T.sin(n + (s > 0 ? 0 : 0.08)); L.x += s * (7.5 - 1.5 * a) * on; L.y += (10 + 6 * a) * on; L.z += (8 + 2 * a) * on; L.curl = mix(L.curl, 0.3, on); }
    p.head.pitch += (7 + 6 * T.sin(n - 0.1)) * DEG * on; p.head.roll = 5 * DEG * on * T.sin(n / 2); p.head.y -= 1.5 * on * T.sin(n);
    p.eyes.happy = q.eyes.happy; Object.assign(p.fx, q.fx); return p;
  };

  // a rolling ball of hamster
  const BALL = over(base('roll'), { root: { pivotY: 20.5, pitch: 0, y: 0 }, pelvis: { y: 26, z: -2 }, chest: { y: 26, z: 2 }, head: { y: 20, z: 3, pitch: 20 * DEG }, earL: { pitch: 1.5, splay: 0 }, earR: { pitch: 1.5, splay: 0 }, shadow: { scale: 1 },
    legFL: { x: 7.5, y: 10, z: 11 }, legFR: { x: -7.5, y: 10, z: 11 }, legBL: { x: 10, y: 8, z: -3 }, legBR: { x: -10, y: 8, z: -3 } });
  const roll = (t) => { const p = clone(BALL); p.root.pitch = TAU * t; return p; };

  // dizzy: the cat's whirl, but it tips over onto a round back and paddles with short legs
  const spinFall = (t, h, b) => {
    const p = b(t), k = ss(0.5, 0.57, t) * (1 - ss(0.86, 0.91, t)); p.root.pivotY = 20.5 * ss(0, 0.05, t) * (1 - ss(0.95, 1, t)); p.root.y *= 1 - k; p.tail.ground = 1 - k;
    for (const n of ['legFL', 'legFR', 'legBL', 'legBR']) { const L = p[n]; L.y = L.y < 0 ? 0.45 * L.y : L.y; L.x *= 1 - 0.35 * k; L.z *= 1 - 0.2 * k; }
    return p;
  };

  Clips.own.hamster = { idle, walk, run, sit, loading, lieDown, sleep, wake, purr360, roll, spinFall };
  if (typeof module !== 'undefined') module.exports = g.CatRig;
})(typeof globalThis !== 'undefined' ? globalThis : window);
