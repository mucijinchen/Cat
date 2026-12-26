/* The mouse on the cat's skeleton (see source/SPEC.md, "Other animals"). Loaded after rig.js and clips.js.
 *   A pear lying down: high round rump, narrow shoulders, wedge of a head running out into the snout, two big round dishes for ears and a bare tail as long as
 *   the body, held just off the floor. Short legs, so it scurries: the body stays level and only stretches and gathers.
 * The twitching of the nose goes by tail.phase (radians): it swings the tail only where tail.wave is set, and the controller blends it like the rest. */
(function (g) {
  'use strict';
  const node = typeof require !== 'undefined' && typeof module !== 'undefined', SRC = '../../../source/src/';
  const Rig = g.CatRig || (node ? require(SRC + 'rig.js') : null), Clips = g.CatClips || (node ? require(SRC + 'clips.js') : null);
  const { sin, cos, sqrt, max, min, abs, PI, hypot, atan2, acos, ceil } = Math, TAU = PI * 2;
  const T = Clips.tools, { clamp, mix, ss, bump, win, clone, over, add, seq, DEG } = T, LEGS = ['legFL', 'legFR', 'legBL', 'legBR'];
  const W = [255, 255, 255], PALE = '#A79E92', RED = '#7A1E2A';

  // ---------------------------------------------------------------- shape (skull space)
  const K = [18.5, 16.5, 18.5], EAR = 13.2, FLAT = [18.7, -9, 1.5];
  // the snout: one lump from between the cheeks to the nose; it lifts and drops a little as the mouse sniffs
  const snout = (n) => [{ x: 0, y: -4, z: 8, r: [14, 11, 11] }, { x: 0, y: -6 + 0.3 * n, z: 19, r: [8.4, 7, 8] }, { x: 0, y: -6.5 + 0.8 * n, z: 26.5, r: [4.4, 4, 4.4] }];
  // the lower jaw: inside the snout while the mouth is shut (mo = 0), out below it when it squeaks
  const jaw = (mo) => ({ x: 0, y: -8.5 - 5.5 * mo, z: 19, r: [4.4 + 0.8 * mo, 3, 6 - 0.4 * mo] }), gape = (p) => clamp(p.mouth.open, 0, 1.15);
  const nose = (n) => [0, -5.2 + 1.1 * n, 30];
  const LINE = 1;      // seen from behind nothing but fur is in sight: a line parts ears, head and body
  const twitch = (p) => sin(p.tail.phase || 0);
  // An ear: a round dish that opens forwards, outwards and a little up, on a short stalk. pitch folds it back, splay turns it outwards; a pitch beyond 1.7 (the
  // ball) lays it flat against the side of the body
  const earAt = (side, e) => {
    const f = clamp(e.pitch || 0, -0.6, 1.7), o = clamp(e.splay || 0, -0.7, 1), a = 0.62 * f + 0.2 * f * f, y = 11.5, x = 10 + 4 * o - 4 * max(0, f), l = ss(1.7, 2.4, e.pitch || 0);
    return { x: side * mix(9 + x, FLAT[0], l), y: mix(10 + y * cos(a) - 3.5 * o, FLAT[1], l), z: mix(-3 - y * sin(a), FLAT[2], l), a: mix(-0.72 - 0.35 * f, -PI / 2, l), b: -side * mix(0.95 + 0.25 * o, PI / 2, l) };
  };
  const ears = (side, e) => { const q = earAt(side, e), s = (k, r, th) => ({ ...q, x: mix(side * 9, q.x, k), y: mix(9, q.y, k), z: mix(-3, q.z, k), hw: r, hh: r, th }); return [s(1, EAR, 4), s(0.5, EAR * 0.6, 4.5), s(0.05, 5, 5)]; };

  // The cat's measures made a mouse's. Then the reach: legs do not stretch, so for a paw beyond it the whole front (or rump) leans after it, and only a mouse
  // lying on its back lets go, or one whose paw is left far behind (a sharp turn at a run), or one that throws both paws too far apart (the last round)
  const ARM = 23.4, LEG = 20.4;
  function shape(p) { // pelvis, chest and head of a mouse from the cat's
    const P = p.pelvis, C = p.chest, D = p.head, hx = D.x - C.x, hy = D.y - C.y, hz = D.z - C.z, up = C.y - P.y, far = ss(35, 40, max(p.legFL.z, p.legFR.z));      // reaching out: the head stays up and back, off the paws
    P.y = 8 + 0.39 * P.y; C.y = P.y - 3.5 + 0.8 * up; P.z *= 0.72; C.z *= 0.72;
    D.x = C.x + 0.8 * hx; D.y = C.y + 0.42 * hy + 9 * far; D.z = C.z + 0.7 * hz + 7 - 9 * far; return p;
  }
  function pose(p, API) {
    if (!API.LETTERS.K) API.LETTERS.K = [7.4, [[0.4, -0.3], [0.2, 10.2]], [[7, -0.2], [0.6, 5.6]], [[2.5, 4.2], [7.6, 10.2]]];
    p = shape(clone(p)); const P = p.pelvis, C = p.chest, D = p.head, free = max(ss(0.2, 0.5, abs(p.root.roll)), ss(0, 12, p.root.pivotY || 0));
    for (const l of [p.legBL, p.legBR]) if (l.y > 0) l.y *= 0.55;                 // short legs barely leave the floor
    for (let i = 0; i < 4; i++) for (const n of LEGS) {
      const front = n[3] === 'F', J = front ? C : P, L = p[n], s = n[4] === 'L' ? 1 : -1, up = ss(0.05, 0.85, (C.y - P.y) / (hypot(C.x - P.x, C.y - P.y, C.z - P.z) || 1)), r = J.roll || 0, x = s * (front ? 8.6 : 9.2 + 2 * up), y = front ? -5 - up : 4 * up - 5;      // the joint as rig.js places it
      const dx = L.x - J.x - x * cos(r) + y * sin(r), dy = L.y + 4.6 - J.y - x * sin(r) - y * cos(r), dz = L.z - J.z - (front ? 1 + 9.5 * up : 2.5 * up), d = hypot(dx, dy, dz), k = max(0, 1 - (front ? ARM : LEG) / d), far = i ? 0 : ss(9, 16, k * d), give = i < 3 ? max(free, far) : max(free, ss(1, 8, L.y)), m = k * (1 - give);
      L.x -= dx * k * give; L.y -= dy * k * give; L.z -= dz * k * give;
      for (const q of front ? [C, D] : [P]) { q.x += dx * m; q.y += dy * m; q.z += dz * m; }
    }
    const o = p.eyes.open; p.eyes.open = o < 0.42 ? 0.1 * o : mix(0.042, max(o, 0.6), ss(0.42, 0.5, o));                                             // beads: open or shut
    const t = p.tail, w = 1 - ss(-1.9, -0.3, t.lift), R = p.root, pv = R.pivotY || 0, over = ss(0.02, 0.15, abs(sin(R.roll / 2)) + abs(sin(R.pitch / 2))); t.lift = mix(0.3 * t.lift - 0.5, t.lift, w); t.curlUp *= mix(0.15, 1.45, w);            // held low; rolled up it goes round the ball
    if (over) R.y += over * max(0, ...LEGS.map((n) => { const L = p[n]; return 1 - pv - R.y - (L.x * sin(R.roll) + (L.y + 1 - pv) * cos(R.roll)) * cos(R.pitch) + L.z * sin(R.pitch); })); return p;      // turned over: no foot reaches through the floor
  }

  // ---------------------------------------------------------------- drawing
  const taper = (ctx, a, ra, b, rb) => { // two discs and what lies between them
    const d = hypot(b.x - a.x, b.y - a.y), t = atan2(b.y - a.y, b.x - a.x), k = acos(max(-1, min(1, (ra - rb) / max(d, 1e-3))));
    if (d <= abs(ra - rb)) { const [c, r] = ra > rb ? [a, ra] : [b, rb]; ctx.moveTo(c.x + r, c.y); ctx.arc(c.x, c.y, r, 0, TAU); return; }
    ctx.moveTo(a.x + ra * cos(t + k), a.y + ra * sin(t + k)); ctx.arc(a.x, a.y, ra, t + k, t - k + TAU); ctx.arc(b.x, b.y, rb, t - k, t + k); ctx.closePath();
  };
  const strip = (ctx, API, L, grow = 0) => { let a = API.project(L[0].p); for (let i = 1; i < L.length; i++) { const b = API.project(L[i].p); taper(ctx, a, L[i - 1].r + grow, b, L[i].r + grow); a = b; } };
  const fill = (ctx, col, f) => { ctx.fillStyle = col; ctx.beginPath(); f(); ctx.fill(); };
  const poly = (ctx, L) => { L.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); };
  // A flat patch as in hamster.js: the cap u . a > c of the ellipsoid (centre C, half axes M in the world). In sight is an arc of its edge, closed along the
  // edge of the ellipsoid; both ends are exact, so it turns with the body without a jump
  function cap(ctx, API, C, M, a, c, col) {
    const { V, dot, cross, nrm } = API, w = V(0, API.SE, API.CE), q = nrm(V(...M.map((m) => dot(m, w) / dot(m, m)))), o = API.project(C), P = M.map(API.project); a = nrm(a);
    const at = (x, y, z) => [o.x + P[0].x * x + P[1].x * y + P[2].x * z, o.y + P[0].y * x + P[1].y * y + P[2].y * z], aq = dot(a, q), s = sqrt(1 - c * c), sum = (k, u, m, v, n, w) => V(k * u.x + m * v.x + n * w.x, k * u.y + m * v.y + n * w.y, k * u.z + m * v.z + n * w.z);
    const t = API.sub(q, V(a.x * aq, a.y * aq, a.z * aq)), tl = API.len(t), b1 = nrm(t, V(1, 0, 0)), b2 = cross(a, b1), k = tl < 1e-5 ? (aq > 0 ? -2 : 2) : -c * aq / (s * tl); if (k >= 1) return;
    const f = k <= -1 ? PI : acos(k), on = (r) => sum(c, a, s * cos(r), b1, s * sin(r), b2), n = max(6, ceil(24 * f / PI)), L = [], put = (u) => L.push(at(u.x, u.y, u.z)); for (let i = 0; i <= n; i++) put(on(f * (2 * i / n - 1)));
    if (f < PI) { const e1 = nrm(API.sub(a, V(q.x * aq, q.y * aq, q.z * aq))), e2 = cross(q, e1), u = on(f), r = atan2(dot(u, e2), dot(u, e1)); for (let i = 1; i < 12; i++) put(sum(cos(r * (1 - i / 6)), e1, sin(r * (1 - i / 6)), e2, 0, q)); }
    fill(ctx, col, () => poly(ctx, L));
  }
  const axes = (sk, a, b, r) => { // axes of an ear in the world
    const A = sk.headAxes, ca = cos(a), sa = sin(a), cb = cos(b), sb = sin(b), m = (x, y, z) => { const y1 = y * ca - z * sa, z1 = y * sa + z * ca, X = x * cb - y1 * sb, Y = x * sb + y1 * cb; return { x: A.x.x * X + A.y.x * Y + A.z.x * z1, y: A.x.y * X + A.y.y * Y + A.z.y * z1, z: A.x.z * X + A.y.z * Y + A.z.z * z1 }; };
    return [m(r[0], 0, 0), m(0, r[1], 0), m(0, 0, r[2])];
  };

  const limbs = (ctx, sk, pose, API, coat) => LEGS.map((m) => { // body, head = how far the paw is in front of it, 0..1
    const { project, smooth } = API, L = sk[m], B = body, F = [{ p: L.foot, r: B.foot[0] + 0.8 }, { p: API.add(L.foot, L.dir, 4), r: B.foot[0] + 0.3 }], arm = L._front ? smooth(L.paw.y - pose.root.y, 10, 20) : 0, at = project(L.foot), d = at.depth, near = smooth(L._side * project(sk.headAxes.x).depth, -0.3, -0.12);      // near: the arm is on this side of the snout
    // under the skin of the body (seen from behind): not before the face either
    const bare = [['pelvis', sk.pelvis], ['mid', API.spine(sk, 0.5)], ['chest', sk.chest]].reduce((m, [n, c]) => { const b = project(c), r = B[n][0], a = hypot(at.x - b.x, at.y - b.y); return a < r ? min(m, 1 - smooth(r - a, 0, 5) * smooth(b.depth + sqrt(r * r - a * a) - d, 0, 4)) : m; }, 1);
    return { d, near, body: smooth(d - project(API.spine(sk, 0.35)).depth, 0, 7), head: smooth(d - project(sk.head).depth, -2, 5) * arm * bare, draw(k, j = 1) { if (k <= 0) return;
      if (arm * j) fill(ctx, coat.fur, () => taper(ctx, project(API.lerpV(L.hip, sk.chest, 0.2)), 5 * k * arm * j, project(L.paw), 4.4 * k * arm * j));
      fill(ctx, coat.pink, () => strip(ctx, API, F.map((q) => ({ p: q.p, r: q.r * k })))); } };
  }).sort((a, b) => a.d - b.d);

  // Laid down from the back to the front, each part in the colour of the fur with its patch on top. A foot that comes to lie in front of the body grows out of it
  function paint(ctx, sk, pose, API, { hi, coat }) {
    const { V, project, smooth } = API, B = body, up = API.up(sk), dep = (p) => project(p).depth, A = sk.headAxes, mid = dep(API.spine(sk, 0.35)), hd = dep(sk.head), n = twitch(pose);
    const torso = (hi ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1]).map((t) => { const u = 1 - t, r = (k) => mix(...B[k], up); return { p: API.spine(sk, t), r: u * u * r('pelvis') + 2 * t * u * r('mid') + t * t * r('chest') }; }).concat([{ p: sk.neck, r: mix(...B.neck, up) }]);
    const legs = limbs(ctx, sk, pose, API, coat);
    const tail = () => { // from where it leaves the body
      const f = (p) => max(...torso.map((b) => b.r - 1 - API.len(API.sub(p, b.p)))), L = sk.tail.map((p, i) => ({ p, r: tailR(i) + 0.5 })); let i = 0, a = f(L[0].p), b = a;
      while (i < 6 && (b = f(L[i + 1].p)) > 0) { a = b; i++; } const k = a > 0 && b < a ? clamp(a / (a - b)) : 0, T = [{ p: API.lerpV(L[i].p, L[i + 1].p, k), r: mix(L[i].r, L[i + 1].r, k) }, ...L.slice(i + 1)];
      fill(ctx, coat.rim, () => strip(ctx, API, T, 0.9)); fill(ctx, coat.tail, () => strip(ctx, API, T));
    };
    const td = dep(sk.tail[5]) - mid;
    for (const L of legs) if (L.body < 1) L.draw(1);
    if (td < 0) tail();
    const away = A.z.y * API.SE + A.z.z * API.CE, shown = smooth(away, -0.45, -0.1), edge = LINE * smooth(-away, -0.1, 0.35), mo = gape(pose);
    const muzzle = () => { fill(ctx, coat.fur, () => { for (const q of snout(n)) API.lump(ctx, sk, q.x, q.y, q.z, ...q.r.map((v) => v + 0.6)); });
      fill(ctx, coat.light, () => { for (let i = 0; i <= 5; i++) { const k = i / 5; API.lump(ctx, sk, 0, mix(-9.5, -8.2 + 0.6 * n, k), mix(9, 24.5, k), mix(11, 3.6, k), mix(6.4, 2.6, k), mix(8.5, 4, k)); } });
      if (mo > 0.03) { const j = jaw(mo); // squeaking: the mouth opens between the muzzle and the jaw, two front teeth in it
        fill(ctx, coat.mouth, () => API.lump(ctx, sk, 0, -9.6 - 1.6 * mo, 21.5, 4.6 * sqrt(min(1, mo)), 1 + 3.2 * mo, 6)); fill(ctx, coat.light, () => API.lump(ctx, sk, j.x, j.y, j.z, ...j.r.map((v) => v + 0.6)));
        fill(ctx, '#FFFFFF', () => { for (const x of [-1, 1]) API.lump(ctx, sk, x, -9.4, 26, 1, 1.8 * min(1, mo * 1.5), 1); }); }
      fill(ctx, coat.nose, () => API.lump(ctx, sk, ...nose(n), 3.2, 2.7, 2.6)); };
    // turning away the head slides over the muzzle: what shows of it is a circle round the nose that shrinks
    const from = (r, f) => { const c = project(API.hp(sk, ...nose(0))); ctx.save(); ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, TAU); ctx.clip(); f(); ctx.restore(); };
    const head = () => { if (shown < 1) muzzle(); if (edge) fill(ctx, coat.rim, () => API.lump(ctx, sk, 0, 0, 0, ...K.map((v) => v + edge))); fill(ctx, coat.fur, () => API.lump(ctx, sk, 0, 0, 0, ...K)); if (shown === 1) muzzle(); else if (shown) from(44 * shown, muzzle); };
    const on = smooth(hd - mid, -4, 4);      // the head comes from behind the body: it is laid over it in a circle that grows from the nose, so nothing jumps
    if (on < 1) head(); if (hd < mid) dishes(ctx, sk, pose, API, { coat }, true);
    fill(ctx, coat.fur, () => strip(ctx, API, torso)); if (edge) { const L = torso.slice(0, -1); fill(ctx, coat.rim, () => strip(ctx, API, L, edge)); fill(ctx, coat.fur, () => strip(ctx, API, L)); }
    { const sd = API.nrm(API.sub(sk.chest, sk.pelvis), V(0, 1, 0)), bk = API.back(sk), lat = API.cross(bk, sd), l = API.len(API.sub(sk.chest, sk.pelvis)) / 2, r = mix(15, 14, up), u = (v, k) => ({ x: v.x * k, y: v.y * k, z: v.z * k });      // belly
      ctx.save(); ctx.beginPath(); strip(ctx, API, torso, 0.6); ctx.clip(); cap(ctx, API, API.lerpV(sk.pelvis, sk.chest, 0.5), [u(lat, r + 1), u(bk, r + 1), u(sd, l + r)], V(0, -1, 0.1), mix(0.5, 0.42, up), coat.light); ctx.restore(); }
    for (const L of legs) L.draw(L.body);
    const last = td >= 0 && dep(sk.tail[10]) > dep(API.hp(sk, 0, -6, 20)); if (td >= 0 && !last) tail();
    if (on === 1) head(); else if (on) from(52 * on, head);
    if (last) tail();      // asleep it lies before the nose
  }
  // The rig draws the line of the head after everything else and lets only the body hide it: so each ear has a handful of small balls inside, moved up to the viewer, that counts as body
  const pips = (sk, pose, API) => [1, -1].map((s) => {
    const q = earAt(s, s > 0 ? pose.earL : pose.earR), C = API.add(API.hp(sk, q.x, q.y, q.z), API.V(0, API.SE, API.CE), 14), M = axes(sk, q.a, q.b, [7.6, 7.6, 1]);
    return [0, 1, 2, 3, 4, 5, 6].map((i) => ({ p: i < 6 ? API.add(API.add(C, M[0], cos(i / 6 * TAU)), M[1], sin(i / 6 * TAU)) : C, r: 4.4, free: true }));
  });
  // The dishes of the ears. Folded back over the body and seen from behind (asleep, rolling) an ear also needs its rim of fur and a line, or the pink is a loose patch
  function dishes(ctx, sk, pose, API, { coat }, behind = false) { // behind: only the ears that the body hides, painted before it
    const { V, cross, nrm, dot, smooth } = API, dep = (p) => API.project(p).depth, mid = dep(API.spine(sk, 0.35)), under = dep(sk.head) < mid, z = sk.headAxes.z, w = V(0, API.SE, API.CE), away = smooth(-dot(z, w), -0.1, 0.35);
    for (const s of [1, -1]) {
      const e = s > 0 ? pose.earL : pose.earR, q = earAt(s, e), C = API.hp(sk, q.x, q.y, q.z), k = away * smooth(e.pitch, 0.8, 1.3), M = (r) => axes(sk, q.a, q.b, [r, r, 4]); if ((under && dep(C) < mid) !== behind) continue;
      if (k > 0) { // the edge of the whole dish as it is seen
        const E = M(EAR), n = nrm(V(...E.map((m) => dot(m, w) / dot(m, m)))), a = nrm(cross(n, V(0, 1, 0)), V(1, 0, 0)), b = cross(n, a), o = API.project(C), P = E.map(API.project);
        for (const [r, col] of [[k + LINE / EAR, coat.rim], [k, coat.fur]]) fill(ctx, col, () => poly(ctx, Array.from({ length: 24 }, (_, i) => { const c = r * cos(i / 24 * TAU), d = r * sin(i / 24 * TAU), x = a.x * c + b.x * d, y = a.y * c + b.y * d, u = a.z * c + b.z * d; return [o.x + P[0].x * x + P[1].x * y + P[2].x * u, o.y + P[0].y * x + P[1].y * y + P[2].y * u]; })));
      }
      cap(ctx, API, C, M(EAR), V(0, 0, 1), 0.62, coat.pink);
    }
  }

  function face(ctx, sk, pose, API, { coat }) {
    for (const L of limbs(ctx, sk, pose, API, coat)) L.draw(L.head, L.near);      // washing: the paws pass over the eyes
  }

  const tailR = (i) => mix(3.1, 1.3, Math.pow(i / 12, 0.9));
  const body = { pelvis: [17.5, 18], mid: [15.5, 17], chest: [11, 14.5], neck: [11, 14], front: [5, 4.4], back: [[9, 9], [6.5, 6.5]], paw: 3.6, foot: [3.3, 7.2, 3.8] };
  Rig.addAnimal('mouse', { label: 'Mouse',
    kind: 'hamster', word: 'EEK', scale: 1, badge: [25, 45, 0.58], head: 1, headPull: 1, earMelt: 2, mouth: false, body,
    dim: { skull: K, thigh: 10.5, shin: 10.5, upper: 12, fore: 12, tailN: 12, tailLen: 62, tailR0: 3.1, tailR1: 1.3, eyeAz: 0.66, eyeEl: 0.2, eyeR: 4.6, eyeW: 1.4, spinEl: 1.0, spinR: 6.6, spokeL: 5, spokeW: 3.3 },
    skull: (p) => { const n = twitch(p), q = nose(n); return [snout(n).concat([{ x: q[0], y: q[1], z: q[2], r: [3, 2.5, 2.4] }]), [{ x: 0, y: -5, z: 12, r: [5, 5, 5] }, jaw(gape(p))]]; }, ears, pose, paint, lumps: pips, faceUnder: dishes, face,
    print: { pad: [[0, 1, 10, 7.5], [0, 7, 7, 8.5], [6, 6, 5.5, 5.5]], toes: [[0, -21, 4, 7.5], [11.5, -17.5, 4, 7.5, 22], [20.5, -4, 4, 7, 62]] },
    coats: {
      mouse: { label: 'Mouse', colour: 'Grey', fur: '#8F8E92', rim: '#66656B', eye: '#FFFFFF', lid: '#26262A', pupil: '#141416', spin: [W, [108, 107, 113]], light: '#ECE9E6', tail: '#DB8A92', pink: '#F4AFAF', nose: '#D9707A', mouth: RED },
      'mouse-white': { label: 'Mouse, white', colour: 'White', fur: '#F7F4F0', rim: '#B9B1A8', eye: '#CFC6BC', lid: '#4A443D', pupil: '#14171B', spin: [[92, 86, 80], [214, 208, 200]], light: '#FFFFFF', tail: '#DD8389', pink: '#F2A3A3', nose: '#DB6E78', outline: PALE, mouth: RED },
      'mouse-brown': { label: 'Mouse, brown', colour: 'Brown', fur: '#94694A', rim: '#643F27', eye: '#FFF3E0', lid: '#22120A', pupil: '#160D07', spin: [W, [92, 58, 36]], light: '#F2E2CB', tail: '#D98578', pink: '#F0A79C', nose: '#D9695F', mouth: RED },
      'mouse-black': { label: 'Mouse, black', colour: 'Black', fur: '#302D30', rim: '#625D62', eye: '#FFFFFF', lid: '#E9DFD8', pupil: '#100E10', spin: [W, [98, 92, 98]], light: '#A09AA0', tail: '#C9737C', pink: '#E99A9E', nose: '#E07C86', mouth: '#A32A38' },
      'mouse-champagne': { label: 'Mouse, champagne', colour: 'Champagne', fur: '#E4C9B5', rim: '#AD8772', eye: '#FFFDF8', lid: '#4A2A20', pupil: '#4A1620', spin: [[92, 58, 42], [196, 164, 144]], light: '#FFF6EC', tail: '#CF6E74', pink: '#EB8F90', nose: '#CF5F68', mouth: RED },
      'mouse-fawn': { label: 'Mouse, fawn', colour: 'Fawn', fur: '#DB9550', rim: '#9C5F24', eye: '#FFF3DC', lid: '#43200A', pupil: '#1D0D04', spin: [[88, 46, 8], [190, 126, 62]], light: '#FFEBCF', tail: '#E48F82', pink: '#F6B5A8', nose: '#C9564F', mouth: RED },
    },
  });

  // ---------------------------------------------------------------- movement: the cat's clips where a mouse would do it differently, in the cat's measures
  const base = (n) => { const was = Clips.animal; Clips.animal = 'cat'; const p = Clips.clips[n].pose(0); Clips.animal = was; return p; };
  const plus = (p, d, k) => { if (k) for (const j in d) for (const c in d[j]) p[j][c] += d[j][c] * k; return p; };
  const less = (a, b) => { const o = {}; for (const j in a) { o[j] = {}; for (const c in a[j]) o[j][c] = a[j][c] - b[j][c]; } return o; };
  const sniff = (p, t, a, b, n) => { const k = win(t, a, b, (b - a) * 0.25), q = T.sin(n * (t - a) / (b - a)); p.tail.phase += 1.5 * k * q; p.head.pitch -= (6 + 1.5 * q) * DEG * k; p.head.y += 2.5 * k; return p; };

  // on all fours: bouts of sniffing, between them it freezes and darts a look to either side; the nose is never quite still. The tail stays low behind it, clear of the ears
  const idle = (t, h, b) => { const p = b(t), look = win(t, 0.4, 0.51, 0.02) - win(t, 0.54, 0.64, 0.02); p.tail.side *= 0.3; p.tail.curlSide *= 0.4; p.tail.phase += 0.5 * T.sin(13 * t);
    p.head.yaw += 0.2 * look; p.head.roll += 0.06 * look; p.earL.splay += 0.2 * look; p.earR.splay -= 0.2 * look; sniff(p, t, 0.08, 0.36, 9); return sniff(p, t, 0.66, 0.9, 8); };
  // upright on its haunches, paws under the chin
  const upright = (p) => { add(p, { pelvis: { y: 2 }, chest: { y: 4 }, head: { y: 6, roll: -0.05 } }); Object.assign(p.legFL, { x: 5, y: 17, z: 17, curl: 0.4 }); Object.assign(p.legFR, { x: -5, y: 17, z: 17, curl: 0.4 }); return p; };
  // Washing goes in the order mice keep: quick small strokes round the nose with both paws, longer ones with one paw each, then both from the ears down.
  // k = how far up the face a paw is: 0 nose, 1 ear
  const wash = (p, on, kl, kr) => {
    if (on <= 0) return p;
    const both = (kl + kr) / 2; p.head.pitch += (30 - 10 * both) * DEG * on; p.head.z -= 9 * on; p.head.yaw *= 1 - 0.4 * on; p.head.roll += 12 * DEG * (kr - kl) * on;
    p.earL.pitch += 0.9 * ss(0.5, 1, kl) * on; p.earR.pitch += 0.9 * ss(0.5, 1, kr) * on;
    const H = shape(clone(p)).head, c = cos(H.yaw), s = sin(H.yaw), cp = cos(H.pitch), sp = sin(H.pitch);
    for (const [L, sd, k] of [[p.legFL, 1, kl], [p.legFR, -1, kr]]) {
      const x = sd * (mix(5, 15, k) + 4 * sin(PI * k)), y = mix(-9, 8, k), z = mix(21, 8, k) + 4 * sin(PI * k), y1 = y * cp - z * sp, z1 = y * sp + z * cp;
      L.x = mix(L.x, H.x + x * c + z1 * s, on); L.y = mix(L.y, H.y + y1 - 5, on); L.z = mix(L.z, H.z - x * s + z1 * c, on);
    }
    return p;
  };
  const strokes = (t) => { // t: 0..1 through the washing
    const a = win(t, 0, 0.4, 0.05), w = (c, r) => bump(t, c, r);
    const quick = 0.13 * a * (1 - T.cos(6 * t / 0.4)) , all = w(0.75, 0.11) + 0.95 * w(0.93, 0.1);
    return [quick + 0.62 * w(0.47, 0.08) + all, quick + 0.62 * w(0.6, 0.08) + all];
  };
  const sit = (t, h, b) => { const p = sniff(upright(b(t)), t, 0.02, 0.26, 8), on = win(t, 0.29, 0.98, 0.06), [l, r] = strokes(clamp((t - 0.33) / 0.58)); p.eyes.open *= 1 - win(t, 0.54, 0.93, 0.04); return wash(p, on, l, r); };
  const loading = (t, h, b) => { const p = upright(b(t)), n = T.sin(4 * t); p.legFL.y += 0.8 * n; p.legFR.y += 0.8 * n; p.tail.phase += T.sin(8 * t); return p; };

  // asleep: rolled up, nose to the tail, ears laid back
  const curl = (p) => {
    Object.assign(p.pelvis, { x: 0, y: 20, z: -16 }); Object.assign(p.chest, { x: -4, y: 19, z: 1 }); Object.assign(p.head, { x: -4, y: 6, z: 4, yaw: 52 * DEG, pitch: 12 * DEG, roll: 6 * DEG });
    Object.assign(p.legFL, { x: 12, z: 6, curl: 0 }); Object.assign(p.legFR, { x: -5, z: 9, curl: 0 }); Object.assign(p.legBL, { x: 11, z: 2 }); Object.assign(p.legBR, { x: -9, z: -6 }); p.earL.pitch = p.earR.pitch = 1.5; p.tail.lift = -0.7; p.tail.side = 80 * DEG; p.tail.curlSide = 140 * DEG; return p;
  };
  const sleep = (t, h, b) => { const p = curl(b(t)), br = 0.5 - 0.5 * T.cos(t); p.pelvis.y += 3.5 * br; p.chest.y += 3 * br; p.head.y += 1.2 * br; return p; };
  const toSleep = less(curl(base('sleep')), base('sleep')), toSit = less(upright(base('sit')), base('sit'));
  const lieDown = (t, h, b) => plus(plus(plus(b(t), START, 1 - ss(0.1, 0.5, t)), toSit, ss(0.05, 0.24, t) * (1 - ss(0.36, 0.56, t))), toSleep, ss(0.56, 0.9, t));
  const wake = (t, h, b) => plus(plus(b(t), START, ss(0.5, 0.95, t)), toSleep, 1 - ss(0.06, 0.32, t));

  // scurrying: the body level, the rump swaying over the standing leg, the tail swinging out against it and running out in a wave
  const swing = (p, t, side, wave, lift) => Object.assign(p.tail, { side: -side * T.cos(t - 0.31), curlSide: 0, wave, phase: TAU * t, lift, curlUp: 0.5 });
  const walk = (t, h, b) => { const p = b(t); p.pelvis.x += 1.3 * T.cos(t - 0.31); p.pelvis.y += 1.5 * T.cos(2 * t); p.chest.y += 1.5 * T.cos(2 * t - 0.3); p.head.y -= 2; swing(p, t, 0.28, 0.35, 1.6); return p; };
  const run = (t, h, b) => { const p = b(t); swing(p, t, 0.1, 0.22, 2); p.tail.curlUp = 0.3; p.earL.pitch += 0.3; p.earR.pitch += 0.3; return p; };

  // START: the cat's clips start a breath away from this idle. Striking: short arms go up beside the head, not out wide. A foot on the floor stays where the cat has it
  const START = less(idle(0, 0, () => base('idle')), base('meow')), strike = (t, h, b) => { const p = plus(b(t, h), START, 1); for (const n of ['legFL', 'legFR']) { const L = p[n], k = ss(4, 20, L.y); L.x *= 1 - 0.36 * k; L.y *= 1 - 0.3 * k; } return p; };
  const near = (t, h, b) => plus(b(t, h), START, 1), meow = near;

  // the numbers were searched for the roundest outline from all sides that still shows the eyes
  const BALL = over(base('roll'), { root: { pivotY: 23, pitch: 0, y: 0 }, pelvis: { y: 32.4, z: -7.8 }, chest: { y: 32.6, z: -0.9 }, head: { y: 50.4, z: 4, pitch: 1.75 }, earL: { pitch: 2.4, splay: 0 }, earR: { pitch: 2.4, splay: 0 }, shadow: { scale: 1 },
    tail: { lift: -1.94, curlUp: -3.9 }, legFL: { x: 7.5, y: 4.9, z: -8 }, legFR: { x: -7.5, y: 4.9, z: -8 }, legBL: { x: 10.4, y: 17.3, z: -11.2 }, legBR: { x: -10.4, y: 17.3, z: -11.2 } });
  const roll = (t) => { const p = clone(BALL); p.root.pitch = TAU * t; return p; };

  Clips.own.mouse = { idle, walk, run, sit, loading, lieDown, sleep, wake, roll, meow, purr360: near, spinFall: near, pawLeft: strike, pawRight: strike, pawBoth: strike };
  if (typeof module !== 'undefined') module.exports = g.CatRig;
})(typeof globalThis !== 'undefined' ? globalThis : window);
