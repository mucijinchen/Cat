/* Two more cats on the Shorthair's skeleton (see source/SPEC.md, "Other animals"). Loaded after rig.js and clips.js.
 *   mainecoon  long, low and heavy: ruff, tufted cheeks and ears, square light muzzle, thick breeches, a plume of a tail. Falls into its steps.
 *   siamese    slender and high on its legs: wedge of a head, huge ears on the same lines, whip of a tail, dark points. Hardly bobs at all.
 * Both share one painter: the parts are laid down from the back to the front, each in the colour of the fur with its patch on top, so nothing shows
 * through what stands in front of it. Ruff and tail end trail behind: the ruff hangs straight down and swings by how far the head is off its place. */
(function (g) {
  'use strict';
  const node = typeof require !== 'undefined' && typeof module !== 'undefined', SRC = '../../../source/src/';
  const Rig = g.CatRig || (node ? require(SRC + 'rig.js') : null), Clips = g.CatClips || (node ? require(SRC + 'clips.js') : null);
  const { sin, cos, max, min, abs, PI, hypot, atan2, acos } = Math, TAU = PI * 2;
  const T = Clips.tools, { clamp, mix, ss, bump, clone, DEG } = T, LEGS = ['legFL', 'legFR', 'legBL', 'legBR'];

  // ---------------------------------------------------------------- drawing
  const taper = (ctx, a, ra, b, rb) => { // two discs and what lies between them
    const d = hypot(b.x - a.x, b.y - a.y), t = atan2(b.y - a.y, b.x - a.x), k = acos(max(-1, min(1, (ra - rb) / max(d, 1e-3))));
    if (d <= abs(ra - rb)) { const [c, r] = ra > rb ? [a, ra] : [b, rb]; ctx.moveTo(c.x + r, c.y); ctx.arc(c.x, c.y, r, 0, TAU); return; }
    ctx.moveTo(a.x + ra * cos(t + k), a.y + ra * sin(t + k)); ctx.arc(a.x, a.y, ra, t + k, t - k + TAU); ctx.arc(b.x, b.y, rb, t - k, t + k); ctx.closePath();
  };
  const strip = (ctx, API, L, grow = 0) => { let a = API.project(L[0].p); for (let i = 1; i < L.length; i++) { const b = API.project(L[i].p); taper(ctx, a, L[i - 1].r + grow, b, L[i].r + grow); a = b; } };
  const tube = (ctx, API, L, col, grow = 0) => { // balls [{p, r}] and what lies between them, `grow` further out
    ctx.fillStyle = col; ctx.beginPath(); strip(ctx, API, L, grow); ctx.fill();
  };
  const ND = 20, DX = Array.from({ length: ND }, (_, i) => cos(i / ND * TAU)), DY = DX.map((_, i) => sin(i / ND * TAU));
  const slab = (API, c, M, r) => { // screen outline of an ellipsoid (centre c, axes M, radii r) in ND directions
    const o = API.project(c), P = M.map(API.project);
    return DX.map((u, i) => { const v = DY[i], w = P.map((q, k) => (q.x * u + q.y * v) * r[k]), h = hypot(...w) || 1; let x = o.x, y = o.y; P.forEach((q, k) => { x += q.x * r[k] * w[k] / h; y += q.y * r[k] * w[k] / h; }); return { x, y, h: x * u + y * v }; });
  };
  const loft = (ctx, L) => { for (let k = 0; k < L.length - 1; k++) { DX.forEach((_, i) => { const q = L[k][i].h > L[k + 1][i].h ? L[k][i] : L[k + 1][i]; i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); } };      // hulls of neighbours
  // A cap on the skull (half axes S): every point u of the unit ball with u . a > c. In sight is an arc of its edge, closed along the edge of the skull
  function cap(ctx, API, sk, S, dir, ang) {
    const { V, dot, cross, nrm } = API, A = sk.headAxes, M = [A.x, A.y, A.z], view = V(0, API.SE, API.CE), q = nrm(V(...M.map((m, i) => dot(m, view) / S[i] / dot(m, m)))), a = nrm(dir), c = cos(ang), s = sin(ang), aq = dot(a, q);
    const at = (u) => API.project(API.hp(sk, u.x * S[0], u.y * S[1], u.z * S[2])), sum = (k, u, m, v, n, w) => V(k * u.x + m * v.x + n * w.x, k * u.y + m * v.y + n * w.y, k * u.z + m * v.z + n * w.z);
    const t = API.sub(q, V(a.x * aq, a.y * aq, a.z * aq)), tl = API.len(t), b1 = nrm(t, V(1, 0, 0)), b2 = cross(a, b1), k = tl < 1e-5 ? (aq > 0 ? -2 : 2) : -c * aq / (s * tl); if (k >= 1) return;      // round the back
    const f = k <= -1 ? PI : acos(k), on = (r) => sum(c, a, s * cos(r), b1, s * sin(r), b2), n = max(6, Math.ceil(24 * f / PI)), L = []; for (let i = 0; i <= n; i++) L.push(at(on(f * (2 * i / n - 1))));
    if (f < PI) { const e1 = nrm(API.sub(a, V(q.x * aq, q.y * aq, q.z * aq))), e2 = cross(q, e1), u = on(f), r = atan2(dot(u, e2), dot(u, e1)); for (let i = 1; i < 12; i++) L.push(at(sum(cos(r * (1 - i / 6)), e1, sin(r * (1 - i / 6)), e2, 0, q))); }
    L.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
  }

  // ---------------------------------------------------------------- shape
  // An ear like the Shorthair's leaf with its own measures: tip [x, y, z], length h, spread outwards / inwards, slant of its axis, pivot px py, tuft
  const leafEar = (Q) => (side, e, hi) => {
    const n = hi ? 12 : 7, L = [], leaf = (d, a, p) => a * Math.pow(1 - Math.pow(1 - min(d / Q.h / 1.36, 1), p), 0.86);
    const at = (d) => {
      const u = max(d, 0), o = 1 + leaf(u, Q.out, 1.9), i = 1 + leaf(u, Q.in, 1.6), w = 1 - ss(0.4, 1, u / Q.h), a = -(e.pitch || 0) * w, b = -(e.splay || 0) * w;     // the root stays on the head
      let x = Q.tip[0] - Q.slant * d + (o - i) / 2 - Q.px, y = Q.tip[1] - d - Q.py, z = Q.tip[2] + 0.06 * d + 2, t;
      t = y * cos(a) - z * sin(a); z = y * sin(a) + z * cos(a); y = t; t = x * cos(b) - y * sin(b); y = x * sin(b) + y * cos(b); x = t;
      return { x: side * (Q.px + x), y: Q.py + y, z: z - 2, hw: d < 0 ? 1.1 : (o + i) / 2, hh: d < 0 ? 1.1 : 1 + 0.03 * d, th: d < 0 ? 1.1 : 1 + leaf(u, 9, 1.5), a, b: side * b };
    };
    if (Q.tuft) L.push(at(-Q.tuft));
    for (let i = 0; i < n; i++) { const t = i / (n - 1); L.push(at(Q.h * (0.4 * t + 0.6 * t * t))); }
    return L;
  };
  const tilt = (A, q) => { // axes of an ear slice in the world
    const ca = cos(q.a), sa = sin(q.a), cb = cos(q.b), sb = sin(q.b), m = (x, y, z) => { const y1 = y * ca - z * sa, z1 = y * sa + z * ca, X = x * cb - y1 * sb, Y = x * sb + y1 * cb; return { x: A.x.x * X + A.y.x * Y + A.z.x * z1, y: A.x.y * X + A.y.y * Y + A.z.y * z1, z: A.x.z * X + A.y.z * Y + A.z.z * z1 }; };
    return [m(1, 0, 0), m(0, 1, 0), m(0, 0, 1)];
  };
  function limb(sk, API, name, B, up, from = 0, m = 6) { // a leg as rig.js lofts it
    const L = sk[name], top = API.lerpV(L.hip, L._front ? sk.chest : sk.pelvis, 0.22), f = (k) => L.knee[k] * 1.7 - (L.hip[k] + L.paw[k]) * 0.35, ctl = API.V(f('x'), f('y'), f('z')), out = [];
    const r0 = L._front ? B.front[0] : mix(...B.back[0], up), r1 = L._front ? B.front[1] : mix(...B.back[1], up);
    for (let i = 0; i <= m; i++) { const t = mix(from, 1, i / m); out.push({ p: API.bez(top, ctl, L.paw, t), r: (1 - t) * (1 - t) * r0 + 2 * t * (1 - t) * r1 + t * t * B.paw }); }
    return out;
  }

  const ahead = (sk, API) => { const d = API.sub(sk.head, sk.pelvis), n = 1 / max(hypot(d.x, d.z), 0.3 * API.len(d), 1e-3); return API.V(d.x * n, 0, d.z * n); };      // level, from rump to head; short when it stands on its head, so that it never flips round
  const lying = (p) => (1 - ss(13, 18, p.pelvis.y)) * (1 - ss(13, 19, p.chest.y)) * (1 - ss(0.2, 0.6, abs(p.root.roll))) * (p.root.pivotY ? 0 : 1);
  // Legs do not stretch: where a paw lies beyond the leg's reach a raised one is held closer, and for one on the floor the body leans after it
  function fit(p, thigh, shin, upper, fore) {
    const up = ss(0.05, 0.85, (p.chest.y - p.pelvis.y) / (hypot(p.chest.x - p.pelvis.x, p.chest.y - p.pelvis.y, p.chest.z - p.pelvis.z) || 1)), rolled = ss(0.2, 0.5, abs(p.root.roll));
    for (const [j, a, b, R, x, y, z] of [['chest', 'legFL', 'legFR', (upper + fore) * 0.975, 8.6, -5 - up, 1 + 9.5 * up], ['pelvis', 'legBL', 'legBR', (thigh + shin) * 0.975, 9.2 + 2 * up, -5 + 4 * up, 2.5 * up]]) for (let i = 0; i < 2; i++) for (const n of [a, b]) {
      const J = p[j], L = p[n], s = n === a ? 1 : -1, c = cos(J.roll || 0), q = sin(J.roll || 0), hx = J.x + s * x * c - y * q, hy = J.y + s * x * q + y * c, hz = J.z + z, dx = L.x - hx, dy = L.y + 4.6 - hy, dz = L.z - hz, d = hypot(dx, dy, dz), k = max(0, 1 - R / d), w = max(ss(1, 8, abs(L.y)), rolled);
      L.x -= dx * k * w; L.y -= dy * k * w; L.z -= dz * k * w; const m = k * (1 - w) * min(1, 12 / (d * k + 1e-6));
      J.x += dx * m; J.y += dy * m; J.z += dz * m; if (j === 'chest') { p.head.x += dx * m; p.head.y += dy * m; p.head.z += dz * m; }
    }
    return p;
  }
  // One breed. S: muzzle [lumps on the skull], mask [[direction, angle], ...], fluff [[ball, ...] on either cheek], ruff and plume(sk, pose, API) -> balls,
  // mane(sk, API) -> [[ball, ...], ...], bands and rings(...): the tabby's. A patch has a thin seam of fur round it: unseen on fur, a line where it lies on another patch
  function breed(name, S, spec) {
    const B = spec.body, K = spec.dim.skull, snoutOn = (sk) => ss(-0.34, 0.02, sk.headAxes.z.y * 0.375 + sk.headAxes.z.z * 0.927), SEAM = 1;
    const paint = (ctx, sk, pose, API, { hi, coat }) => {
      let trunk; const up = API.up(sk), D = API.DIM, dep = (p) => API.project(p).depth, dark = coat.point, torso = () => trunk ||= (hi ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1]).map((t) => { const u = 1 - t, r = (k) => mix(...B[k], up); return { p: API.spine(sk, t), r: u * u * r('pelvis') + 2 * t * u * r('mid') + t * t * r('chest') }; }).concat([{ p: sk.neck, r: mix(...B.neck, up) }]);
      let done = false, lit = false; const parts = [[dep(API.spine(sk, 0.5)), () => {
        done = true; if (!lit) return;       // fur on fur
        ctx.fillStyle = coat.fur; ctx.beginPath(); for (const L of [torso(), ...(S.mane ? S.mane(sk, API) : [])]) strip(ctx, API, L); ctx.fill();
      }]];
      // What passes from the front of the body to its back does so bit by bit, never in one frame: it lies behind, and what is still in front of it shrinks away (s) or is cut where it goes round
      const mid = parts[0][0], fw = ahead(sk, API), rs = S.ruff ? ss(0.08, 0.45, fw.z) * (1 - pose.lie) : 0, rk = rs ? mid + 2 + 21 * max(0, fw.z - 0.08) : -1e9, under = (L, d) => d > rk && rs && L.foot.y < sk.chest.y - 9 ? rk - 1 + d * 1e-3 : d;      // the ruff hangs over a standing leg, a raised one is in front of it
      const paws = (n, s) => {
        const L = sk[n], q = API.project(L.foot); if (!dark && q.depth < mid) for (const o of LEGS) { const f = API.project(sk[o].foot), k = ss(4, 10, f.depth - q.depth) * ss(0, 6, mid - q.depth); if (k) s *= 1 - k * (1 - ss(9, 14, hypot(f.x - q.x, f.y - q.y))); }
        if (s < 0.05) return;      // what looks out from behind a nearer foot is a leg, not a crumb of toe
        const foot = [{ p: L.foot, r: B.foot[0] + 0.8 }, { p: API.add(L.foot, L.dir, 3), r: B.foot[0] + 0.4 }].map((q) => ({ p: q.p, r: q.r * s })), from = dark ? mix(L._front ? 0.56 : mix(0.62, 0.8, up), 0.9, pose.lie) : 1, grow = dark ? 1.3 : 0.4;
        if (lit && s === 1) { const a = S.ruff && L._front ? 0.6 : 0, m = hi ? 6 : 3; tube(ctx, API, limb(sk, API, n, B, up, a, m).map((q) => ({ p: q.p, r: q.r * s })).concat(foot).map((q, i) => ({ p: q.p, r: q.r + (grow + SEAM) * (i > m ? 1 : ss(from - 0.2, from, mix(a, 1, i / m))) })), coat.fur); }
        tube(ctx, API, dark ? limb(sk, API, n, B, up, from, hi ? 4 : 2).map((q) => ({ p: q.p, r: q.r * s })).concat(foot) : foot, dark || coat.light, grow); lit = true;
      };
      for (const n of LEGS) { // curled up: the legs lie under it
        const d = under(sk[n], dep(API.lerpV(sk[n].hip, sk[n].paw, 0.5)) + 3 * sk[n]._side * API.nrm(API.dir(sk, API.V(1, 0, 0))).z - 40 * pose.lie), w = 4 + 16 * min(1, 8 * pose.lie + 2 * abs(sin(pose.root.pitch / 2))), s = d > mid + w ? 1 : d > mid ? ss(0, w, d - mid) : 0;
        if (s) parts.push([d, () => paws(n, s)]); if (s < 1) parts.push([s ? mid - 1 : d, () => paws(n, 1)]);
      }
      const hk = max(dep(sk.head) + 6, rk + 1), T = S.plume ? S.plume(sk, pose, API) : sk.tail.map((p, i) => ({ p, r: mix(D.tailR0, D.tailR1, Math.pow(i / D.tailN, 0.9)) + 1.6 * min(1, i / 3) })), td = T.map((q) => dep(q.p)), he = hk < mid ? min(hk + 8, mid) : hk + 8, edge = [min(mid, he), max(mid, he)], slot = [min(mid, hk), max(mid, hk)], level = (d) => (d > edge[0]) + (d > edge[1]);
      const tail = (L) => {
        if (dark ? lit : done) { ctx.save(); if (!dark) { ctx.beginPath(); strip(ctx, API, torso(), -2); ctx.clip(); } tube(ctx, API, L.map((q) => ({ p: q.p, r: q.r + min(SEAM, q.i / 3, ...L.filter((c) => c.cut).map((c) => 3 * abs(c.i - q.i) - 1)) })), dark ? coat.fur : coat.rim); ctx.restore(); }      // fur on fur: a line, but only across the body
        if (dark || lit) tube(ctx, API, L, dark || coat.fur); if (coat.band) S.rings(ctx, sk, T, API, coat, hi, L); lit ||= !!(dark || coat.band);
      };
      for (let i = 0, L = [], sum = 0; i < T.length; i++) { // cut where it passes the middle of the body or of the head
        const l = level(td[i]), end = i === T.length - 1, q = { p: T[i].p, r: T[i].r, i }; L.push(q); sum += td[i];
        let next = null; if (!end && level(td[i + 1]) !== l) { const e = td[i + 1] > td[i] ? edge[l] : edge[l - 1], k = clamp((e - td[i]) / (td[i + 1] - td[i]), 0, 1), c = { p: API.lerpV(T[i].p, T[i + 1].p, k), r: mix(T[i].r, T[i + 1].r, k), i: i + k, cut: true }; L.push(c); next = c; }
        if (end || next) { const R = L, d = sum / R.length; parts.push([l === 0 ? min(d, slot[0] - 0.5) : l === 1 ? clamp(d, slot[0] + 0.5, max(slot[0], slot[1] - 0.5)) : max(d, slot[1] + 0.5), () => tail(R)]); if (next) { L = [next]; sum = td[i]; } }
      }
      if (S.ruff && pose.lie < 0.95) {
        const bib = (s) => { const k = 1 - pose.lie; tube(ctx, API, S.ruff(sk, pose, API).map((q) => ({ p: API.add(q.p, fw, (1 - s) * q.r), r: q.r * k * s })), coat.light, 0.4 * k * s); lit = true; };
        if (rs) parts.push([rk, () => bib(rs)]); if (rs < 1) parts.push([mid + 30 * (min(fw.z, 0.26) - 0.3), () => bib(1)]);
      }
      parts.push([hk, () => {      // the chin hangs over the ruff, never under it
        const col = dark || coat.light, ears = [1, -1].map((s) => { const L = spec.ears(s, s > 0 ? pose.earL : pose.earR, hi), t = L[0], b = L[L.length - 1], T = API.hp(sk, t.x, t.y, t.z), R = API.hp(sk, b.x, b.y, b.z); return { L, tip: T, d: dep(T), on: ss(0.35, 0.7, (dep(T) - dep(R)) / API.len(API.sub(T, R))) }; }).sort((a, b) => a.d - b.d), slabs = (L, g) => L.map((q, i) => slab(API, API.hp(sk, q.x, q.y, q.z), tilt(sk.headAxes, q), [q.hw, q.hh, q.th].map((r) => r + (i < L.length - 2 || g === 1 ? g : 0)))),
          on = snoutOn(sk), snout = (c, k, s = 1) => { ctx.fillStyle = c; ctx.beginPath(); for (const q of S.muzzle) API.lump(ctx, sk, q.x * s, q.y, q.z + (1 - s) * q.r[2], ...q.r.map((v) => (v + k) * s)); ctx.fill(); };      // turning away the muzzle slips over the edge of the skull bit by bit
        if (S.ruff && on) snout(coat.rim, mix(0.6, 1.9, on));       // the line under the chin, or muzzle and ruff run into one
        if (dark) { ctx.fillStyle = dark; ctx.beginPath(); for (const e of ears) loft(ctx, slabs(e.L, 1).concat([slab(API, sk.head, [sk.headAxes.x, sk.headAxes.y, sk.headAxes.z], K.map((v) => v * 0.9))])); ctx.fill(); }   // the skull covers their roots
        const tuft = (e, k) => { // the dark tip of an ear; first the ear's own fur, if a dark thing behind it would show through
          const m = API.project(API.hp(sk, e.L[2].x, e.L[2].y * 0.8, e.L[2].z)), near = (p, r) => { const q = API.project(p); return hypot(q.x - m.x, q.y - m.y) < 13 + r; };
          if (e !== ears[0] && near(ears[0].tip, 3) || T.some((q, i) => i > 2 && td[i] < e.d && near(q.p, q.r))) { ctx.fillStyle = coat.fur; ctx.beginPath(); loft(ctx, slabs(e.L, 0.8)); ctx.fill(); }
          ctx.fillStyle = coat.band || coat.rim; ctx.beginPath(); strip(ctx, API, e.L.slice(0, hi ? 6 : 4).map((q) => ({ p: API.hp(sk, q.x, q.y, q.z), r: (q.hw * spec.head + 0.6) * k }))); ctx.fill();
        };
        if (S.tuft) for (const e of ears) if (e.d < dep(sk.head) + 5) tuft(e, 1);
        if (on < 1) snout(col, 0.6);
        ctx.fillStyle = coat.fur; ctx.beginPath(); API.lump(ctx, sk, 0, 0, 0, ...K); for (const L of S.fluff || []) for (const s of [1, -1]) for (const q of L) API.lump(ctx, sk, s * q.x, q.y, q.z, ...q.r); ctx.fill();
        if (S.mask.length) { ctx.fillStyle = col; ctx.beginPath(); for (const [d, a] of S.mask) for (const s of d[0] ? [1, -1] : [1]) cap(ctx, API, sk, K, API.V(s * d[0], d[1], d[2]), a); ctx.fill(); }
        if (on > 0) snout(col, 0.6, on);
        if (dark) for (const e of ears) if (e.on) { // an ear that leans towards the viewer stands in front of the skull: from its tip down to where it comes out of it
          const L = e.L.filter((q, i) => i < 2 || hypot(q.x / K[0], q.y / K[1], q.z / K[2]) > mix(1.6, 1.08, e.on)); for (const g of [1 + SEAM * e.on, 1]) { ctx.fillStyle = g > 1 ? coat.fur : dark; ctx.beginPath(); loft(ctx, slabs(L, g)); ctx.fill(); }
        }
        if (S.tuft) for (const e of ears) { const k = ss(-5, 5, e.d - dep(sk.head)); if (k) tuft(e, k); }
      }]);
      parts.sort((a, b) => a[0] - b[0]).forEach((p) => p[1]());
      if (coat.band) S.bands(ctx, sk, pose, API, coat, hi);
    };
    const skull = () => [S.muzzle].concat(...(S.fluff || []).map((L) => [L, L.map((q) => ({ ...q, x: -q.x }))]));
    Rig.addAnimal(name, { kind: 'cat', skull, paint, ...spec });
  }

  // ================================================================ Maine Coon
  const mcEars = leafEar({ tip: [16, 44, -2], h: 29, out: 9.5, in: 12, slant: 0, px: 15, py: 13, tuft: 6 });
  // The ruff: a mane from the cheeks right round the neck into the chest, and a bib running down to a point. The bib hangs straight down however the chest
  // leans, and swings by how far the head is off its place
  const mcRuff = (sk, pose, API) => {
    const f = ahead(sk, API), up = API.up(sk), dx = sk.head.x - sk.chest.x, dz = sk.head.z - sk.chest.z, on = (1 - pose.lie) * (pose.root.pivotY ? 0 : 1), lag = clamp((sk.head.y - sk.chest.y - 22) * 0.35, -5, 5), fwd = clamp((dx * f.x + dz * f.z - 8.4) * 1.1, -4, 4) * on, side = clamp((dx * f.z - dz * f.x) * 0.9, -4, 4) * on, o = API.add(sk.chest, f, mix(10, 6, up)), y = max(pose.root.y + 13, o.y - 10 - lag);
    return [{ p: API.V(sk.neck.x + f.x * 9, sk.neck.y, sk.neck.z + f.z * 9), r: 8.5 }, { p: API.V(o.x, o.y + 1, o.z), r: 11.5 }, { p: API.V(o.x + f.x * (4 - lag * 0.3 + fwd * 0.5) + f.z * side * 0.5, y, o.z + f.z * (4 - lag * 0.3 + fwd * 0.5) - f.x * side * 0.5), r: 5.5 }, { p: API.V(o.x + f.x * (4.5 - lag * 0.6 + fwd) + f.z * side, y - 5, o.z + f.z * (4.5 - lag * 0.6 + fwd) - f.x * side), r: 2 }];
  };
  const mcMane = (sk, API) => { // the collar: widest of all, hanging out over the shoulders on either side
    const c = API.lerpV(sk.head, sk.chest, 0.52), x = API.nrm(API.dir(sk, API.V(1, 0, 0))), side = (k, y, r) => { const q = API.add(c, x, k); return { p: API.V(q.x, q.y + y, q.z), r }; };
    return [[side(-11, -17, 7), side(-15, -2, 10.5), side(15, -2, 10.5), side(11, -17, 7)]];
  };
  // The tail: a plume, thin at the root, widest at 0.6 of its length, running out into a soft point; it lies ON the floor, not half in it
  const plumeR = (k) => k < 0.6 ? mix(4, 9.2, ss(0, 0.6, k)) : mix(9.2, 1.9, Math.pow((k - 0.6) / 0.4, 1.35));
  const mcPlume = (sk, pose) => sk.tail.map((q, i) => { const r = plumeR(i / (sk.tail.length - 1)); return { p: { x: q.x, y: max(pose.root.y + r, q.y), z: q.z }, r }; });
  const mcLumps = (sk, pose, API) => [...mcMane(sk, API), mcRuff(sk, pose, API).slice(1, 3), mcPlume(sk, pose).filter((q, i) => i && i % 2 === 0).map((q) => ({ ...q, free: true }))];
  const ringOf = (API) => (c, t, mid, r, span) => { // round a tube: centre c, axis t, radius r; from `mid` (a direction) `span` radians to either side
    const { V, add, nrm, dot, cross } = API, e1 = nrm(add(mid, t, -dot(mid, t)), V(0, 1, 0)), e2 = cross(t, e1);
    return (k) => { const a = k * span, d = add(V(e1.x * cos(a), e1.y * cos(a), e1.z * cos(a)), e2, sin(a)); return { p: add(c, d, r), n: d, t }; };
  };
  const mcRings = (ctx, sk, T, API, coat, hi, L) => { // two rings and the dark end of the plume, laid down with the tail
    const view = API.V(0, API.SE, API.CE), ring = ringOf(API); ctx.fillStyle = coat.band; ctx.beginPath(); const tip = L.filter((q) => q.i >= T.length - 2); if (tip[0]) strip(ctx, API, tip, 0.9);
    const end = L[L.length - 1]; if (end.cut && end.i > T.length - 3 && end.i < T.length - 2) { ctx.save(); strip(ctx, API, L.slice(-2)); ctx.clip(); ctx.beginPath(); strip(ctx, API, T.slice(-2), 0.9); ctx.fill(); ctx.restore(); ctx.beginPath(); }      // the round end of this stretch reaches into the dark tip
    for (const i of [3.4, 5]) if (i >= L[0].i && i < L[L.length - 1].i) { const j = Math.floor(i), k = i - j, a = T[j], b = T[j + 1]; API.band(ctx, ring(API.lerpV(a.p, b.p, k), API.nrm(API.sub(b.p, a.p), API.V(0, 1, 0)), view, mix(a.r, b.r, k), 1.75), 1.5, hi ? 10 : 6, 2.5, 0); } ctx.fill();
  };
  const mcBands = (ctx, sk, pose, API, coat, hi) => { // the tabby: saddle, nape and brow. Fewer and bolder than the Shorthair's, to be read at 64 px
    const { V, add, nrm, sub, cross } = API, ring = ringOf(API), n = hi ? 14 : 8, up = API.up(sk), S = API.DIM.skull, A = sk.headAxes, ax = [nrm(A.x), nrm(A.y), nrm(A.z)];
    ctx.fillStyle = coat.band; ctx.beginPath();
    const r = (k) => mix(...MC[k], up) - 0.4; const v = API.nrm(API.sub(sk.chest, sk.pelvis)), end = 1 - API.smooth(abs(API.project(v).depth), 0.75, 0.93);      // seen from the end they would only be scribbles
    if (end > 0.05) for (const [t, span] of [[0.02, 1.4], [0.3, 1.8], [0.58, 1.5]]) API.band(ctx, ring(API.spine(sk, t), nrm(sub(API.spine(sk, t + 0.05), API.spine(sk, t - 0.05))), API.back(sk), (1 - t) * (1 - t) * r('pelvis') + 2 * t * (1 - t) * r('mid') + t * t * r('chest'), (span + 0.3 * up) * end), 2.2, n, 4);
    const skull = (l, e) => { const x = sin(l), y = cos(l) * sin(e), z = cos(l) * cos(e), nx = x / S[0], ny = y / S[1], nz = z / S[2]; return { p: API.hp(sk, x * S[0], y * S[1], z * S[2]), n: nrm(add(add(V(ax[0].x * nx, ax[0].y * nx, ax[0].z * nx), ax[1], ny), ax[2], nz)) }; };
    const line = (l0, e0, l1, e1, w) => API.band(ctx, (k) => { const u = (k + 1) / 2, a = skull(mix(l0, l1, u), mix(e0, e1, u)), b = skull(mix(l0, l1, u + 0.03), mix(e0, e1, u + 0.03)); return { p: a.p, n: a.n, t: nrm(cross(sub(b.p, a.p), a.n)) }; }, w, hi ? 12 : 6, 1.5);
    for (const s of [1, -1]) line(s * 0.36, 1.85, s * 0.42, 2.75, 1.6);
    const brow = 1 - clamp(pose.spinner.alpha || 0, 0, 1), al = ctx.globalAlpha; if (brow < 1) { ctx.fill(); ctx.globalAlpha = al * brow; ctx.beginPath(); }      // the forehead makes room for the spinner
    if (brow > 0.01) { line(0, 0.62, 0, 1.6, 1.8); for (const s of [1, -1]) line(s * 0.28, 0.68, s * 0.31, 1.5, 1.6); } ctx.fill(); ctx.globalAlpha = al;
  };
  const CHEEK = [{ x: 16, y: -11.5, z: -1, r: [10, 11, 10] }];
  const mcNose = (ctx, sk, pose, API, { coat }) => { // small and blunt, on the front of the muzzle
    const z = sk.headAxes.z, f = API.smooth(API.project(API.V(z.x, z.y, z.z)).depth / 0.8, 0.12, 0.4); if (f <= 0) return;
    const P = [[-2.9, -4], [2.9, -4], [0, -7.6]].map(([x, y]) => API.project(API.hp(sk, x, y, 22.4))); ctx.globalAlpha *= f; ctx.fillStyle = ctx.strokeStyle = coat.nose; ctx.lineWidth = 1.6; ctx.lineJoin = 'round';
    ctx.beginPath(); P.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.fill(); ctx.stroke();
  };
  const MC = { pelvis: [15, 19], mid: [14.6, 18.6], chest: [14.6, 16.5], neck: [15, 15.5], front: [8.2, 6.8], back: [[11.4, 13.4], [9, 10.8]], paw: 5.8, foot: [5.2, 8, 6.4] };
  breed('mainecoon', {
    muzzle: [{ x: 5, y: -8.5, z: 15, r: [8, 7.5, 8] }, { x: -5, y: -8.5, z: 15, r: [8, 7.5, 8] }], mask: [], fluff: [CHEEK], ruff: mcRuff, mane: mcMane, plume: mcPlume, bands: mcBands, rings: mcRings, tuft: true,
  }, {
    label: 'Maine Coon', word: 'MRROW', scale: 1.1, head: 0.8, headPull: 0.88, badge: [23.5, 53, 0.52], ears: mcEars, lumps: mcLumps, face: mcNose,
    dim: { skull: [22, 19.5, 21.5], thigh: 12, shin: 11.5, upper: 14, fore: 14, tailN: 8, tailLen: 57, tailR0: 4, tailR1: 1.9, eyeAz: 0.47, eyeEl: 0.16 },
    body: MC,
    pose(p, API) {
      if (!API.LETTERS.R) API.LETTERS.R = [7, [[0.3, 10.3], [0.2, 0.1]], [[-0.3, 0.3], [4.4, -0.2], [6.4, 2.4], [4.2, 5.1], [0.4, 5.5]], [[2.9, 5.4], [7.1, 10.2]]];
      p = clone(p); const k = 1 - ss(6, 16, p.chest.y - p.pelvis.y); p.pelvis.z -= 5 * k; p.chest.z += 4 * k; p.head.z += 4 * k; p.head.y += 1; p.lie = lying(p); return fit(p, 12, 11.5, 14, 14);      // longer
    },
    coats: {
      mainecoon: { label: 'Maine Coon', colour: 'Brown tabby', fur: '#9A6E45', rim: '#51331D', eye: '#E4E58A', lid: '#24150B', pupil: '#160D07', spin: [[255, 255, 255], [84, 54, 32]], band: '#543420', light: '#EFDDBF', nose: '#B5604F', mouth: '#7A1E2A' },
      'mainecoon-silver': { label: 'Maine Coon, silver', colour: 'Silver tabby', fur: '#B9BEC5', rim: '#747C86', eye: '#3C9A63', lid: '#2B3037', pupil: '#08100C', spin: [[255, 255, 255], [92, 99, 108]], band: '#636B76', light: '#F3F4F4', nose: '#C4766E', mouth: '#7A1E2A' },
      'mainecoon-red': { label: 'Maine Coon, red', colour: 'Red', fur: '#D9793A', rim: '#97430F', eye: '#FFF0CF', lid: '#4A1F06', pupil: '#1D0D04', spin: [[255, 255, 255], [156, 74, 22]], band: '#A94C17', light: '#FCE6CB', nose: '#D9705F', mouth: '#6B1420' },
      'mainecoon-smoke': { label: 'Maine Coon, black smoke', colour: 'Black smoke', fur: '#2A292E', rim: '#626069', eye: '#EAB73C', lid: '#EAB73C', pupil: '#0B0A0D', spin: [[255, 255, 255], [92, 90, 98]], light: '#9A99A3', nose: '#1C1B20', mouth: '#A32A38' },
      'mainecoon-blue': { label: 'Maine Coon, blue', colour: 'Blue', fur: '#718197', rim: '#48546A', eye: '#F6D77E', lid: '#161B22', pupil: '#14171B', spin: [[255, 255, 255], [62, 72, 88]], light: '#DCE2E9', nose: '#55606F', mouth: '#7A1E2A' },
      'mainecoon-white': { label: 'Maine Coon, white', colour: 'White', fur: '#F7F4EE', rim: '#B5ADA2', eye: '#C9861C', lid: '#4A443D', pupil: '#1D1206', spin: [[92, 86, 78], [214, 208, 199]], light: '#E4DACB', nose: '#DB7F7C', outline: '#A79E92', mouth: '#7A1E2A' },
    },
    print: { pad: [[0, -4, 18, 12], [0, 5, 23, 10], [0, 11, 9, 9], [17, 10, 10, 9]], toes: [[10, -35, 8.4, 11.5, 4], [28.5, -26, 8, 11, 24], [40, -9, 6.6, 9.4, 46]] },
  });

  // ================================================================ Siamese
  const siEars = leafEar({ tip: [31, 36, -3], h: 27, out: 7, in: 17, slant: 0.42, px: 16, py: 11 });
  breed('siamese', {
    muzzle: [{ x: 0, y: -5.5, z: 9, r: [13, 10.5, 12] }, { x: 0, y: -8, z: 17, r: [7.4, 6.6, 7.5] }], mask: [[[0, -0.18, 1], 0.92]],
  }, {
    label: 'Siamese', word: 'MEOW', scale: 1, head: 0.78, headPull: 0.92, badge: [24, 66, 0.64], ears: siEars, earMelt: 3, bubble: 4,
    dim: { skull: [22, 18, 20], thigh: 14, shin: 13.5, upper: 13.5, fore: 13, tailLen: 64, tailR0: 3.1, tailR1: 1.1, eyeAz: 0.5, eyeEl: 0.1, eyeR: 5.4, spinEl: 1.2, spinR: 7.4, spokeL: 5.6, spokeW: 3.7 },
    body: { pelvis: [11.6, 15.5], mid: [10.8, 14.6], chest: [11.8, 13], neck: [7.8, 9], front: [5.8, 4.8], back: [[7.4, 10.5], [5.8, 8]], paw: 4.1, foot: [3.7, 6.4, 4.4] },
    pose(p) { // up on long legs, the neck longer still; none of it when it lies down
      p = clone(p); const P = p.pelvis, C = p.chest, D = p.head, up = ss(6, 16, C.y - P.y), c = ss(17, 28, C.y), b = ss(17, 26, P.y);
      P.y += 5 * b; C.y += mix(4 * c, 3, up); D.y += mix(8.5 * c, 6.5, up); D.z -= 1.5 * c * (1 - up); p.lie = lying(p); p.tail.curlSide += 40 * DEG * p.lie; return fit(p, 14, 13.5, 13.5, 13);
    },
    coats: {
      siamese: { label: 'Siamese', colour: 'Seal point', fur: '#E7D3B1', rim: '#4A332A', eye: '#7CC4F4', lid: '#F0E2CB', pupil: '#0E1620', spin: [[46, 28, 20], [202, 180, 148]], point: '#4A332A', swatch: 'linear-gradient(135deg, #E7D3B1 50%, #4A332A 50%)', mouth: '#B4384A' },
      'siamese-blue': { label: 'Siamese, blue point', colour: 'Blue point', fur: '#C9D3DF', rim: '#667B96', eye: '#C4E6FF', lid: '#10161F', pupil: '#0E1620', spin: [[38, 50, 72], [178, 190, 206]], point: '#667B96', swatch: 'linear-gradient(135deg, #C9D3DF 50%, #667B96 50%)', mouth: '#7A1E2A' },
      'siamese-chocolate': { label: 'Siamese, chocolate point', colour: 'Chocolate point', fur: '#E6D0B8', rim: '#8F5C3E', eye: '#B5E0FF', lid: '#1E0E05', pupil: '#0E1620', spin: [[78, 42, 24], [204, 182, 158]], point: '#8F5C3E', swatch: 'linear-gradient(135deg, #E6D0B8 50%, #8F5C3E 50%)', mouth: '#6B1420' },
      'siamese-lilac': { label: 'Siamese, lilac point', colour: 'Lilac point', fur: '#DCCFCD', rim: '#B7A2A8', eye: '#A9DCFF', lid: '#33262B', pupil: '#0E1620', spin: [[72, 54, 62], [196, 184, 184]], point: '#B7A2A8', swatch: 'linear-gradient(135deg, #DCCFCD 50%, #B7A2A8 50%)', mouth: '#7A1E2A' },
      'siamese-red': { label: 'Siamese, red point', colour: 'Red point', fur: '#F2D3A6', rim: '#DE8646', eye: '#A9DCFF', lid: '#4A1F06', pupil: '#0E1620', spin: [[136, 58, 12], [222, 188, 142]], point: '#DE8646', swatch: 'linear-gradient(135deg, #F2D3A6 50%, #DE8646 50%)', mouth: '#6B1420' },
    },
    print: { pad: [[0, -3, 12, 12], [0, 6, 13.5, 8], [9, 9, 6.5, 7.5]], toes: [[7.6, -34, 6, 13, 4], [21.5, -22, 5.6, 12.5, 14]] },
  });

  // ================================================================ movement: the Shorthair's clips with another weight. All that is added is 0 where a clip starts and ends
  const { sin: S, cos: C } = T, wave = (t, k, n = 1) => S(n * t - k) + S(k);      // a lagging sway that starts and ends at 0
  const low = (t, h, b) => { const p = b(t, h), k = ss(0.02, 0.2, t) * (1 - ss(0.34, 0.5, t)); p.tail.lift -= 58 * DEG * k; p.tail.curlUp -= 40 * DEG * k; return p; };      // tail down while a paw is up, or the two run into one
  // A swat with the paw nearer to the viewer: it rears and opens towards the viewer (o = how much further than the Shorthair), so the short-legged paw stands clear of the back
  const swat = (side, o) => (t, h, b) => {
    const p = low(t, h, b), near = ss(-0.1, 0.6, -side * Math.sin(h)), k = near * ss(0.02, 0.22, t) * (1 - ss(0.27, 0.4, t)), k0 = near * ss(0.02, 0.2, t) * (1 - ss(0.38, 0.6, t)), a = side * o.yaw * DEG * k, L = p[side > 0 ? 'legFL' : 'legFR'];
    p.root.yaw += a; for (const n of LEGS) if (p[n] !== L) { const q = p[n], x = q.x, z = q.z; q.x = x * cos(a) - z * sin(a); q.z = z * cos(a) + x * sin(a); }      // the standing feet stay put
    p.chest.y += o.up * k; p.chest.z -= o.back * k; p.head.y += o.up * k; p.head.z -= o.back * k; L.y += 10 * k; p.tail.lift -= o.tail * DEG * k0; p.tail.side -= side * 20 * DEG * k0; return p;
  };
  const roll = (lift, curl, ear, y) => (t, h, b) => { // the tail lies along the back, clear of face, belly and paws; the long ears fold right back while the head passes underneath, or they stab the floor
    const p = b(t), under = 0.5 + 0.5 * C(t - 0.44); Object.assign(p.tail, { lift: lift * DEG, curlUp: curl * DEG }); p.earL.pitch = p.earR.pitch += ear * DEG * under; p.root.y += y * under; return p;
  };
  const meow = (t) => Clips.scream(Clips.clips.idle.pose(0), Clips.meowAt(t) * ss(0, 0.04, t), 1, t * 1.1);      // starts on idle itself
  const swats = (o) => ({ pawLeft: swat(1, o), pawRight: swat(-1, o), pawBoth: low, meow });
  Clips.own.mainecoon = {
    ...swats({ yaw: 24, up: 7, back: 6, tail: 20 }), roll: roll(125, 95, 45, 5),
    idle(t, h, b) { const p = b(t), br = 0.5 - 0.5 * C(2 * t); p.chest.y += 0.7 * br; p.pelvis.y += 0.4 * br; p.head.y += 0.5 * wave(t, 0.08, 2); p.tail.curlSide += 9 * DEG * wave(t, 0.22); return p; },
    walk(t, h, b) { // heavy: each end sinks further as its foot takes the load, and the head nods against it
      const p = b(t), a = C(2 * t - 0.62), c = C(2 * t - 0.62 - 0.5); p.pelvis.y += 1.1 * a - 0.9; p.chest.y += 1.2 * c - 0.9; p.head.y += 0.9 * C(2 * t - 1.36) - 1.8;
      p.pelvis.x = 2.2 * C(t - 0.4); p.chest.x = 2.2 * C(t - 0.47); p.pelvis.roll = 6 * DEG * C(t - 0.4); p.chest.roll = 6 * DEG * C(t - 0.47);      // the whole trunk rolls as one: with the Shorthair's delay between the ends the long coat is wavy at the waist
      p.tail.lift -= 10 * DEG; p.tail.curlUp -= 6 * DEG * C(2 * t - 1.05); p.tail.curlSide += 16 * DEG * C(t - 1.05); return p;      // too heavy to nod at every step: it sways once a stride, late
    },
    run(t, h, b) { const p = b(t), a = 0.5 + 0.5 * C(2 * t - 0.74); for (const j of ['pelvis', 'chest', 'head']) p[j].y -= 1.6 * a + 0.5; p.tail.lift -= 5 * DEG; p.tail.curlUp += 8 * DEG * C(t - 0.55); return p; },
  };
  Clips.own.siamese = {
    ...swats({ yaw: 24, up: 6, back: 6, tail: 20 }), roll: roll(70, 150, 45, 5),
    idle(t, h, b) { const p = b(t); p.tail.curlUp += 26 * DEG * bump(t, 0.4, 0.09) + 18 * DEG * bump(t, 0.86, 0.08); p.tail.curlSide += 14 * DEG * wave(t, 0.2); return p; },
    walk(t, h, b) { // light: the head keeps level, the whip runs through to its end
      const p = b(t); p.head.y -= 0.8 * C(2 * t - 1.28); p.pelvis.y -= 0.4 * C(2 * t - 0.62); p.chest.y -= 0.5 * C(2 * t - 1.12); p.chest.x *= 0.7; p.tail.lift += 10 * DEG; p.tail.curlUp -= 14 * DEG; p.tail.curlSide += 16 * DEG * C(t - 0.76); return p;
    },
    run(t, h, b) { // springs higher off the floor, the whip runs through behind
      const p = b(t), a = 0.5 + 0.5 * C(2 * t - 0.74); for (const j of ['pelvis', 'chest', 'head']) p[j].y += 2.6 * a - 0.6; p.tail.lift += 6 * DEG; p.tail.curlUp += 14 * DEG * C(t - 0.62); p.tail.curlSide += 10 * DEG * S(t - 0.4); return p;
    },
    sit(t, h, b) { const p = b(t); p.tail.curlUp += 16 * DEG * bump(t, 0.2, 0.08); return p; },
  };
  if (typeof module !== 'undefined') module.exports = g.CatRig;
})(typeof globalThis !== 'undefined' ? globalThis : window);
