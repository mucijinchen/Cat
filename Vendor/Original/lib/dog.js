/* The dog: a floppy-eared brown puppy on the cat's skeleton. Loaded after rig.js and clips.js; adds the coat `dog` to CatRig and its own movement to CatClips.
 *
 * What makes it a dog at 60 pixels: a round head without points, dark ears hanging beside it, a light muzzle with a black nose standing out from the face,
 * and a short thick tail that is always wagging.
 *   ears     two flat leaves on a chain. They hang along gravity (worked out from the head's and body's tilt), so they swing by themselves when the
 *            head tilts or the dog rolls over; earL / earR .splay lifts them outwards, .pitch blows them back
 *   muzzle   lofted lumps on the skull, so the outline carries it; the lower jaw hangs on a hinge driven by mouth.open
 *   patches  painted flat inside the outline, then whatever stands in front of them is painted over in fur
 * Everything is a pure function of the pose. */
(function (g) {
  'use strict';
  const node = typeof require !== 'undefined' && typeof module !== 'undefined';
  const Rig = g.CatRig || (node ? require('./rig.js') : null), Clips = g.CatClips || (node ? require('./clips.js') : null);
  const { sin: Sin, cos: Cos, sqrt, abs, min, max, atan2, asin, hypot, PI } = Math;

  // ================================================================ shared by all breeds
  const DOWN = [0, -1, 0], LEGS = ['legFL', 'legFR', 'legBL', 'legBR'];
  const LETTER = { F: [6.4, [[6.4, 0], [0.4, 0.2], [0.1, 10.3]], [[-0.2, 5.2], [5, 4.7]]],      // [width, stroke, stroke ...], like the others
    A: [8.6, [[-0.2, 10.2], [4.4, -0.3], [8.7, 9.9]], [[1.9, 6.7], [6.9, 6.3]]], R: [7, [[0.3, 10.3], [0.2, 0.1]], [[-0.3, 0.3], [4.4, -0.2], [6.4, 2.4], [4.2, 5.1], [0.4, 5.5]], [[2.9, 5.4], [7.1, 10.2]]] };
  // which way is down, seen from the skull
  function gravity(p) {
    let x = 0, y = -1, z = 0, t;
    const back = (r) => { let c = Cos(r.yaw), s = Sin(r.yaw); t = x * c - z * s; z = x * s + z * c; x = t; c = Cos(r.pitch); s = Sin(r.pitch); t = y * c + z * s; z = -y * s + z * c; y = t; c = Cos(r.roll); s = Sin(r.roll); t = x * c + y * s; y = -x * s + y * c; x = t; };
    back(p.root); back(p.head); return [x, y, z];
  }
  const S3 = (x, y, z, a, b, c) => ({ x, y, z, r: [a, b, c] });
  const jawOf = (pose) => Math.max(0, min(1.1, (pose.mouth && pose.mouth.open) || 0));
  const tongueOf = (pose, m) => { const t = max(0, min(1, (m - 0.12) / 0.3)), k = 1 - max(0, min(1, (pose.fx.meow || 0) * 10)); return t * t * (3 - 2 * t) * k; };     // out when panting, in when barking

  // ---------------------------------------------------------------- flat patches
  const ND = 24, DX = [], DY = []; for (let i = 0; i < ND; i++) { DX.push(Cos(i / ND * 2 * PI)); DY.push(Sin(i / ND * 2 * PI)); }
  // screen ellipse of an ellipsoid in skull space (a, b: its own tilt, as for the ears), and its reach in ND directions, `grow` further out
  function disc(sk, A, q, grow, k = 1) {
    const X = sk.headAxes.x, Y = sk.headAxes.y, Z = sk.headAxes.z, c = A.project(A.hp(sk, q.x, q.y, q.z)), r = q.r || [q.hw, q.hh, q.th];
    const ca = Cos(q.a || 0), sa = Sin(q.a || 0), cb = Cos(q.b || 0), sb = Sin(q.b || 0);
    let a = 0, b = 0, d = 0;
    for (const [x, y, z, R] of [[cb, sb, 0, r[0]], [-ca * sb, ca * cb, sa, r[1]], [sa * sb, -sa * cb, ca, r[2]]]) {
      const wx = X.x * x + Y.x * y + Z.x * z, wy = X.y * x + Y.y * y + Z.y * z, wz = X.z * x + Y.z * y + Z.z * z, u = wx * R * k, v = (wz * A.SE - wy * A.CE) * R * k;
      a += u * u; b += u * v; d += v * v;
    }
    const PX = [], PY = [], H = [];
    for (let i = 0; i < ND; i++) { const s = DX[i], t = DY[i], m = a * s + b * t, n = b * s + d * t, h = sqrt(m * s + n * t) || 1e-6; PX.push(c.x + m / h + grow * s); PY.push(c.y + n / h + grow * t); H.push(PX[i] * s + PY[i] * t); }
    return { PX, PY, H };
  }
  function ball(p, r, A) { const c = A.project(p), PX = [], PY = [], H = []; for (let i = 0; i < ND; i++) { PX.push(c.x + r * DX[i]); PY.push(c.y + r * DY[i]); H.push(PX[i] * DX[i] + PY[i] * DY[i]); } return { PX, PY, H }; }
  function loft(ctx, L) { // hulls of neighbours, added to the path
    for (let k = 0; k < max(1, L.length - 1); k++) {
      const a = L[k], b = L[k + 1] || a; let q = a.H[ND - 1] >= b.H[ND - 1] ? a : b, x = q.PX[ND - 1], y = q.PY[ND - 1];
      for (let i = 0; i <= ND; i++) { const j = i % ND, r = a.H[j] >= b.H[j] ? a : b, u = r.PX[j], v = r.PY[j]; i ? ctx.quadraticCurveTo(x, y, (x + u) / 2, (y + v) / 2) : ctx.moveTo((x + u) / 2, (y + v) / 2); x = u; y = v; }
      ctx.closePath();
    }
  }
  const fill = (ctx, col, ...lofts) => { ctx.fillStyle = col; ctx.beginPath(); for (const L of lofts) loft(ctx, L); ctx.fill(); };

  // a round patch lying on an ellipsoid (centre c, half axes X, Y, Z as vectors): everything within `ang` of the direction `dir`. The part that has gone round
  // the back is laid along the edge, so the patch slides out of sight instead of popping
  function cap(ctx, A, c, X, Y, Z, dir, ang) {
    const v = A.V(0, A.SE, A.CE), w = [X, Y, Z].map((q) => A.dot(q, v) / A.dot(q, q)), wl = hypot(...w), W = w.map((q) => q / wl), l = hypot(...dir), a = dir.map((q) => q / l);
    const o = abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], cr = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    let e = cr(a, o); { const m = hypot(...e); e = e.map((q) => q / m); } const g2 = cr(a, e), ca = Cos(ang), sa = Sin(ang), pts = []; let seen = a[0] * W[0] + a[1] * W[1] + a[2] * W[2] > 0;
    for (let i = 0; i < 28; i++) {
      const s = Sin(i / 28 * 2 * PI) * sa, t = Cos(i / 28 * 2 * PI) * sa; let u = [0, 1, 2].map((k) => a[k] * ca + e[k] * t + g2[k] * s); const z = u[0] * W[0] + u[1] * W[1] + u[2] * W[2];
      if (z > 0) seen = true; else { u = u.map((q, k) => q - z * W[k]); const m = hypot(...u) || 1; u = u.map((q) => q / m * 1.05); }
      pts.push(A.project(A.V(c.x + X.x * u[0] + Y.x * u[1] + Z.x * u[2], c.y + X.y * u[0] + Y.y * u[1] + Z.y * u[2], c.z + X.z * u[0] + Y.z * u[1] + Z.z * u[2])));
    }
    if (!seen) return pts.length = 0, pts;
    let q = pts[27]; ctx.moveTo((q.x + pts[0].x) / 2, (q.y + pts[0].y) / 2); pts.forEach((p, i) => { const n = pts[(i + 1) % 28]; ctx.quadraticCurveTo(p.x, p.y, (p.x + n.x) / 2, (p.y + n.y) / 2); }); ctx.closePath();
    return pts;
  }

  // ================================================================ one breed: its shape, and how that is painted
  function breed(key, L0) {
  const { HEAD, SK, BODY, EAR, UPPER, NOSE, CORNER, LIP, JAW, MARKS, SICKLE = 0, TIP = true, LOW = 0, LONG = 0, SWIRL, SOCKS, MASK } = L0, TURN = 0.12;
  // ---------------------------------------------------------------- ears, in skull space
  function ears(side, e, hi, A) {
    const n = hi ? 17 : 8, m = 20, G = e.g || DOWN, low = (e.floor == null ? 99 : e.floor) - 2.6, lift = 1.5 * (e.splay || 0), back = 1.1 * (e.pitch || 0);
    let gx = G[0] + side * (lift + EAR.flare), gy = G[1] - 0.25, gz = A.clamp(G[2], -0.8, 0.4) - back; { const l = hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l; }
    const P = [[side * EAR.x, EAR.y, EAR.z]]; let x = P[0][0], y = P[0][1], z = P[0][2];
    for (let i = 1; i <= m; i++) {
      const s = A.smooth(i / m, 0, 0.45); let dx = side * 0.5 * (1 - s) + gx * s, dy = -0.8 * (1 - s) + gy * s, dz = gz * s, over = x * G[0] + y * G[1] + z * G[2] - low;
      if (over > -3) { const k = A.smooth(over, -3, 0), d = max(0, dx * G[0] + dy * G[1] + dz * G[2]) * k; dx += side * 0.35 * k - d * G[0]; dy -= d * G[1]; dz -= d * G[2]; }       // reaches the floor: lies down on it
      const l = EAR.len / m / (hypot(dx, dy, dz) || 1); x += dx * l; y += dy * l; z += dz * l;
      over = x * G[0] + y * G[1] + z * G[2] - low; if (over > 0) { x -= over * G[0]; y -= over * G[1]; z -= over * G[2]; }
      const q = hypot(x / (SK[0] + 1.6), y / (SK[1] + 1.6), z / (SK[2] + 1.6)); if (q < 1) { x /= q; y /= q; z /= q; }      // lies on the skull, never in it
      P.push([x, y, z]);
    }
    for (let k = 0; k < 14; k++) for (let i = 1, a = P[0]; i < m; i++) { const b = P[i], c = P[i + 1]; P[i] = [(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4, (a[2] + 2 * b[2] + c[2]) / 4]; a = b; }      // no kinks
    const out = [];
    for (let i = 0; i < n; i++) { // from the tip up
      const u = 1 - i / (n - 1), k = min(m - 1, Math.floor(u * m)), f = u * m - k, a = P[k], b = P[k + 1], p = P[max(0, k - 1)], q = P[min(m, k + 2)];
      let dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2]; const l = hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      const w = u * 4, j = min(3, Math.floor(w)), at = (T) => A.mix(T[j], T[j + 1], A.smooth(w - j, 0, 1));
      out.push({ x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, z: a[2] + (b[2] - a[2]) * f, hw: at(EAR.thick), hh: 3.6, th: at(EAR.wide),
        a: asin(A.clamp(-dz, -0.96, 0.96)), b: atan2(dx, -dy) });
    }
    return out;
  }

  // ---------------------------------------------------------------- muzzle, in skull space
  // ---------------------------------------------------------------- muzzle, in skull space
  function jaw(m) { // tip of the lower jaw, swinging open round its hinge; the cheeks stretch down to it
    const a = 0.95 * m, c = Cos(a), s = Sin(a), { hy, hz, y, z, r } = JAW;
    return [UPPER[1], S3(0, hy + y * c - z * s, hz + y * s + z * c, r, 3.5, 5)];
  }
  function tongue(m, t) { const j = jaw(m)[1]; return [S3(0, j.y + 2.2, j.z - 3, 4.4, 2, 4), S3(0, j.y + 1.4 - 0.6 * t, j.z + 3.4, 4.5, 1.9, 2.6), S3(0, j.y - 1 - 5.6 * t, j.z + 3.6 + 1.5 * t, 4.1, 2.6, 1.7)]; }
  function gape(m) { const j = jaw(m)[1]; return [CORNER, LIP, S3(0, j.y + 2.7, j.z + 0.2, JAW.lip, 1.8, 3.8), CORNER]; }
  function skull(pose) {
    const m = jawOf(pose), L = [UPPER, [UPPER[2], NOSE]];
    if (m > 0.02) { const J = jaw(m), t = tongueOf(pose, m); L.push(J, gape(m)); if (t > 0.02) L.push(tongue(m, t).slice(1)); }
    return L;
  }

  // ---------------------------------------------------------------- flat patches
  function marks(ctx, sk, A, C, cover, LIMBS) { // on the skull: MARKS = [[azimuth, elevation, angle], ...], both sides
    const X = sk.headAxes.x, Y = sk.headAxes.y, Z = sk.headAxes.z, k = (v, s) => A.V(v.x * s, v.y * s, v.z * s), pts = [];
    ctx.fillStyle = C.tan; ctx.beginPath();
    for (const [az, el, ang] of MARKS) for (const s of az ? [1, -1] : [1]) pts.push(...cap(ctx, A, sk.head, k(X, SK[0]), k(Y, SK[1]), k(Z, SK[2]), [s * Sin(az) * Cos(el), Sin(el), Cos(az) * Cos(el)], ang).filter((q, i) => i % 4 === 0));
    ctx.fill(); pts.forEach((q) => { q.depth += 1.5; }); cover(pts, LIMBS);
  }
  function swirl(ctx, sk, A, C, cover, near) { // the line inside a curled tail
    const T = sk.tail, n = A.DIM.tailN, pts = [], m = A.nrm(A.cross(A.sub(T[1], T[0]), A.sub(T[4], T[3]))), w = 1.5 * A.smooth(abs(m.y * A.SE + m.z * A.CE), 0.2, 0.5); if (w < 0.1) return;      // not when seen edge on
    for (let i = SWIRL; i < n; i++) {
      const a = A.sub(T[i], T[i - 1]), b = A.sub(T[i + 1], T[i]), d = A.sub(b, a), l = hypot(d.x, d.y, d.z) || 1, r = A.mix(A.DIM.tailR0, A.DIM.tailR1, Math.pow(i / n, 0.9)) * A.mix(0.4, 0.95, i / n);
      pts.push(A.project(A.V(T[i].x + d.x / l * r, T[i].y + d.y / l * r, T[i].z + d.z / l * r)));
    }
    ctx.strokeStyle = C.rim; ctx.lineWidth = w; ctx.lineCap = ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2); ctx.stroke();
    pts.forEach((q) => { q.depth += 8; }); cover(pts, [A.BODY, 1, 2, 3, 4]); if (!near && pts.some((q) => A.depthAt(q.x, q.y, 1 << A.SKULL) > q.depth)) fill(ctx, C.fur, [disc(sk, A, S3(0, 0, 0, ...SK), 1.2)]);
  }
  function socks(ctx, sk, A, C, cover) { // feet of another colour, far ones first
    // a foot on the far side only peeps out in slivers: it draws in
    const turn = (a, b) => { const v = A.sub(a, b); return (v.y * A.SE + v.z * A.CE) / (hypot(v.x, v.y, v.z) || 1); }, f = turn(sk.chest, sk.pelvis), l = turn(sk.legFL.hip, sk.legFR.hip);
    const F = LEGS.map((k, i) => {
      const L = sk[k], away = max(0, i < 2 ? -f : f) + max(0, i % 2 ? l : -l), w = 1 - A.smooth(away, 0.68, 0.86), q = A.project(L.paw); q.depth += 12;
      const foot = (g) => [ball(A.lerpV(L.paw, L.knee, SOCKS), 6.6 * w + g, A), ball(L.paw, 7.2 * w + g, A), ball(L.foot, 7 * w + g, A)];
      return { i, q, w, foot };
    }).sort((a, b) => a.q.depth - b.q.depth);
    F.forEach(({ i, q, w, foot }) => { if (w < 0.05) return; fill(ctx, C.fur, foot(1.3 * w)); fill(ctx, C.tan, foot(0)); cover([q], [A.BODY, 1, 2, 3, 4].filter((p) => p !== i + 1)); });
  }
  const LEGS = ['legFL', 'legFR', 'legBL', 'legBR'];
  function paint(ctx, sk, pose, A, o) {
    const C = o.coat, m = jawOf(pose), view = A.V(0, A.SE, A.CE), up = A.up(sk), ALL = 0x1ff, only = (...p) => p.reduce((s, q) => s & ~(1 << q), ALL);
    const D = (q, grow = 0.5, k = 1) => disc(sk, A, q, grow, k);
    // repaint in fur whatever stands in front of the sample points [{x, y, depth}]
    const tubes = (part) => {
      if (part === A.TAIL) return sk.tail.map((p, i) => ball(p, A.mix(A.DIM.tailR0, A.DIM.tailR1, Math.pow(i / A.DIM.tailN, 0.9)), A));
      if (part === A.BODY) return [0, 0.25, 0.5, 0.75, 1].map((t) => { const a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t, r = (k) => A.mix(BODY[k][0], BODY[k][1], up); return ball(A.spine(sk, t), (a * r('pelvis') + b * r('mid') + c * r('chest')) * 0.96, A); });
      const L = sk[LEGS[part - 1]], top = A.lerpV(L.hip, L._front ? sk.chest : sk.pelvis, 0.22), f = (k) => L.knee[k] * 1.7 - (L.hip[k] + L.paw[k]) * 0.35, ctl = A.V(f('x'), f('y'), f('z')), B = Rig.ANIMALS[key].body;
      const r0 = L._front ? B.front[0] : A.mix(...B.back[0], up), r1 = L._front ? B.front[1] : A.mix(...B.back[1], up);
      return [0, 0.25, 0.5, 0.75, 1].map((t) => ball(A.bez(top, ctl, L.paw, t), (1 - t) * (1 - t) * r0 + 2 * t * (1 - t) * r1 + t * t * B.paw, A)).concat([ball(L.foot, 5, A)]);
    };
    const cover = (pts, parts) => {
      const mask = only(...parts); let left = parts.slice(), hit = [];
      for (const q of pts) if (left.length && A.depthAt(q.x, q.y, mask) > q.depth + 1) for (const p of left.slice()) if (A.depthAt(q.x, q.y, only(p)) > q.depth + 1) { hit.push(p); left = left.filter((z) => z !== p); }
      if (hit.length) fill(ctx, C.fur, ...hit.map(tubes));
    };
    const LIMBS = [A.BODY, 1, 2, 3, 4, A.TAIL];
    // the skull over a patch behind it. While the patch comes round the edge the cover grows from inside the head, so nothing pops
    const skullOver = (f) => { const k = A.mix(0.74, 1, A.smooth(-f, -TURN, 0.38 - TURN)); if (f < TURN) fill(ctx, C.fur, [D(S3(0, 0, 0, ...SK), 0, k)]); };

    const tail = () => {
      if (!TIP) return;
      const T = sk.tail, n = A.DIM.tailN, q = A.project(T[n]); if (A.depthAt(q.x, q.y, 1 << A.TAIL) > q.depth + 14) return;
      const at = [0.72, 0.8, 0.88, 0.94, 1].map((u) => { const j = min(n - 1, Math.floor(u * n)); return A.lerpV(T[j], T[j + 1], u * n - j); });
      fill(ctx, C.tan, at.map((p, i) => ball(p, 4.6 + 0.4 * (i + 1) / 5, A)));
      cover(at.map(A.project), [A.BODY, 1, 2, 3, 4]);
      if (at.some((q) => { const p = A.project(q); return A.depthAt(p.x, p.y, only(A.SKULL)) > p.depth; })) fill(ctx, C.fur, [D(S3(0, 0, 0, ...SK), 1.2)]);
    };
    const tailNear = sk.tail[A.DIM.tailN].z * A.CE + sk.tail[A.DIM.tailN].y * A.SE > sk.head.z * A.CE + sk.head.y * A.SE;
    if (!tailNear) tail();
    if (SWIRL && !tailNear) swirl(ctx, sk, A, C, cover, false);

    const E = [1, -1].map((side) => {
      const L = ears(side, side > 0 ? pose.earL : pose.earR, o.hi, A), H = sk.headAxes, half = (L.length >> 1) + 1; let x = 0, y = 0, z = 0;
      for (let i = 0; i < half; i++) { x += L[i].x / SK[0]; y += L[i].y / SK[1]; z += L[i].z / SK[2]; }      // on which side of the skull the loose half lies, seen from the camera
      const f = A.dot(A.V(H.x.x * x + H.y.x * y + H.z.x * z, H.x.y * x + H.y.y * y + H.z.y * z, H.x.z * x + H.y.z * y + H.z.z * z), view) / HEAD / (hypot(x, y, z) || 1);
      return { L, f };
    }).sort((a, b) => a.f - b.f);
    const ear = (e) => C.ear && fill(ctx, C.ear, e.L.map((q) => D(q, 0.6)));
    const earCover = (e) => {
      if (!C.ear) return;
      const pts = [], Z = sk.headAxes.z; e.L.forEach((q, i) => { if (i % 2 === 0) for (const k of [-0.75, 0, 0.75]) { const c = A.project(A.add(A.hp(sk, q.x, q.y, q.z), Z, q.th * k)); c.depth += 2; pts.push(c); } });
      cover(pts, LIMBS);
    };

    const f = A.dot(sk.headAxes.z, view) / HEAD, J = m > 0.02 ? jaw(m) : null, t = J ? tongueOf(pose, m) : 0;
    const muzzle = () => {
      const parts = [];
      if (J) { parts.push([C.tan, J], [C.mouth, gape(m)]); if (t > 0.02) parts.push([C.tongue, tongue(m, t)]); }
      parts.push([C.tan, UPPER.slice(1)], [C.nose, [NOSE]]);
      if (f < -0.1) { const n = parts.pop(), t = parts[2] && parts[2][0] === C.tongue ? parts.splice(2, 1) : []; parts.unshift(n, ...t); }      // from behind the cheeks hide the inside
      if (SOCKS) fill(ctx, C.fur, UPPER.slice(1).map((q) => D(q, 2.2)), ...(J ? [J.map((q) => D(q, 2.2))] : []));      // keeps it apart from feet of the same colour
      for (const [c, L] of parts) fill(ctx, c, L.map((q) => D(q, c === C.tan ? 0.7 : 0.2)));
    };
    const muzzleCover = () => cover(UPPER.slice(1).concat(NOSE).map((q) => { const c = A.project(A.hp(sk, q.x, q.y, q.z)); c.depth += q.r[2] * 0.6; return c; }), LIMBS);

    const wide = () => { if (MASK && f < 0.3) fill(ctx, C.fur, [D(S3(0, 0, 0, ...SK), 0, A.mix(0.05, 1, A.smooth(-f, -0.3, 0.12)))]); };      // a mask this wide goes round the edge bit by bit
    if (f < 0) { muzzle(); MASK ? wide() : skullOver(f); }
    for (const e of E) if (e.f < TURN) { ear(e); earCover(e); skullOver(e.f); }
    if (SOCKS) socks(ctx, sk, A, C, cover);
    if (MARKS) marks(ctx, sk, A, C, cover, LIMBS);
    if (f >= 0) { muzzle(); wide(); }
    muzzleCover();
    for (const e of E) if (e.f >= TURN) { if (C.ear === C.tan) fill(ctx, C.fur, e.L.map((q) => D(q, 2.4))); ear(e); earCover(e); }
    if (tailNear) tail();
    if (SWIRL && tailNear) swirl(ctx, sk, A, C, cover, true);
  }

  // ---------------------------------------------------------------- every pose, just before it is drawn
  function lower(P) { // shorter legs, longer back; sitting and lying stay on the floor
    const k = max(0, min(1, (P.pelvis.y - 12) / 10)), e = k * k * (3 - 2 * k), d = (q, z) => Object.assign({}, q, { y: q.y - LOW * e, z: q.z + z * e });
    return Object.assign({}, P, { pelvis: d(P.pelvis, -LONG), chest: d(P.chest, LONG), head: d(P.head, LONG) });
  }
  // ---------------------------------------------------------------- every pose, just before it is drawn
  function pose(P, A) {
    for (const k in LETTER) if (!A.LETTERS[k]) A.LETTERS[k] = LETTER[k];
    if (LOW) P = lower(P);
    const p = Object.assign({}, P), G = gravity(P), T = P.tail, s = max(0, min(1, (T.lift - 0.2) / 0.5));
    // height of the skull over the floor (what solve() will make of it), in skull units: the ears must not hang through the floor
    const R = P.root, sq = R.squash || 1, pv = R.pivotY || 0, k = 1 / sqrt(sq), hgt = (x, y, z) => ((x * k) * Sin(R.roll) + (y * sq - pv) * Cos(R.roll)) * Cos(R.pitch) - z * k * Sin(R.pitch) + pv;
    const a = P.pelvis, b = P.chest, c = P.head, h = Rig.ANIMALS[key].headPull, sink = max(0, 8 - min(hgt(a.x, a.y, a.z), hgt(b.x, b.y, b.z)));
    const floor = max(hgt(A.mix(b.x, c.x, h), A.mix(b.y, c.y, h), A.mix(b.z, c.z, h)) + sink, hypot(G[0] * SK[0], G[1] * SK[1], G[2] * SK[2]) * HEAD) / HEAD;
    p.earL = Object.assign({}, P.earL, { g: G, floor }); p.earR = Object.assign({}, P.earR, { g: G, floor });
    p.tail = Object.assign({}, T, { curlUp: T.curlUp + SICKLE * s });                 // carried in a curve over the back
    return p;
  }
  return { kind: 'dog', head: HEAD, mouth: false, ears, skull, paint, pose, body: BODY, dim: Object.assign({ skull: SK }, L0.dim), earLoose: true, earMelt: 3 };
  }

  // ================================================================ the breeds
  const FACE = { eye: '#FFE9C6', lid: '#2B1509', pupil: '#1D0D04', mouth: '#701B27', tongue: '#F08C91', nose: '#17100D' };
  Rig.addAnimal('dog', Object.assign(breed('dog', {
    HEAD: 0.88, SK: [25.2, 21.3, 21], BODY: { pelvis: [14.2, 18.4], mid: [13.6, 18.4], chest: [15.6, 17.4], neck: [11.6, 13.4] }, SICKLE: 0.45,
    EAR: { x: 18.6, y: 12.6, z: -3, len: 27.5, flare: 0.16, thick: [2.6, 3.5, 4.1, 3.9, 3], wide: [6.6, 8.4, 9, 8.5, 5.4] },
    UPPER: [S3(0, -6.8, 11, 13, 8.4, 9), S3(0, -7.2, 20.5, 10.6, 7.6, 8), S3(0, -7.4, 27.8, 8.8, 6.4, 6.4)], NOSE: S3(0, -3.6, 32.2, 4.4, 3.4, 3.1),
    CORNER: S3(0, -9.2, 18, 5.4, 1.6, 2.6), LIP: S3(0, -9.6, 27, 6.9, 2.8, 5), JAW: { hy: -8.5, hz: 11, y: -2, z: 14, r: 7.4, lip: 5.6 },
    dim: { tailLen: 36, tailR0: 5.3, tailR1: 3.3, eyeAz: 0.44, eyeEl: 0.24, eyeR: 5.3, spinEl: 1.14, spinR: 7 },
  }), { scale: 1, badge: [25, 55.5, 0.66], word: 'WOOF',
    coats: { dog: Object.assign({}, FACE, { label: 'Brown dog', fur: '#93603C', rim: '#56331E', ear: '#56331E', tan: '#EFCB99', spin: [[255, 255, 255], [84, 48, 25]] }) } }));

  Rig.addAnimal('pug', Object.assign(breed('pug', {
    HEAD: 0.95, SK: [27, 20.8, 19.6], BODY: { pelvis: [14, 19], mid: [14.8, 19.4], chest: [17, 18.8], neck: [13.6, 15.4] }, TIP: 0, LOW: 3, SWIRL: 2, MASK: true,
    EAR: { x: 20, y: 14.6, z: -1, len: 14, flare: 0.45, thick: [2.4, 3, 3.2, 3, 2.4], wide: [6, 7, 6.6, 5.4, 3.2] },
    UPPER: [S3(0, -5.8, 9, 13.6, 9, 8.5), S3(0, -6.8, 11.8, 15.4, 9.4, 8.6), S3(0, -7, 19.6, 11.4, 8, 6.2)], NOSE: S3(0, -1.6, 24.8, 4.4, 3, 2.4),
    CORNER: S3(0, -9.6, 13, 6, 1.6, 2.6), LIP: S3(0, -9.8, 18.8, 8.4, 2.6, 5), JAW: { hy: -9, hz: 6, y: -2, z: 12.4, r: 8.8, lip: 6.8 },
    dim: { tailLen: 45, tailR0: 5.5, tailR1: 5, eyeAz: 0.55, eyeEl: 0.17, eyeR: 5.8, spinEl: 1.12, spinR: 7 },
  }), { scale: 0.95, badge: [25, 55.5, 0.66], word: 'ARF',
    coats: { pug: Object.assign({}, FACE, { label: 'Pug', fur: '#D8C2A0', rim: '#46362F', tan: '#46362F', ear: '#46362F', mouth: '#B4384A', nose: '#120C0B', spin: [[255, 255, 255], [128, 102, 68]] }) } }));
  Rig.addAnimal('dachshund', Object.assign(breed('dachshund', {
    HEAD: 0.8, SK: [22.2, 19.4, 21.6], BODY: { pelvis: [12, 16.4], mid: [11.6, 16.4], chest: [13.4, 15.6], neck: [10, 12] }, TIP: 0, LOW: 10, LONG: 8, MARKS: [[0.34, 0.64, 0.18]], SOCKS: 0.2,
    EAR: { x: 17, y: 11.4, z: -4, len: 31, flare: 0.12, thick: [2.6, 3.4, 4, 3.8, 3], wide: [6, 7.6, 9, 9, 6] },
    UPPER: [S3(0, -5.8, 11, 11, 8, 9), S3(0, -6.8, 25, 8.4, 6.6, 9), S3(0, -7.4, 38, 6.6, 5.2, 6)], NOSE: S3(0, -4.4, 42.4, 3.9, 3.1, 2.8),
    CORNER: S3(0, -8.6, 21, 4.4, 1.6, 2.6), LIP: S3(0, -9, 36, 5.4, 2.4, 5), JAW: { hy: -8, hz: 12, y: -2, z: 22, r: 5.8, lip: 4.3 },
    dim: { tailLen: 40, tailR0: 4.2, tailR1: 1.9, eyeAz: 0.44, eyeEl: 0.26, eyeR: 4.9, spinEl: 1.14, spinR: 6.6 },
  }), { scale: 1, badge: [25, 55.5, 0.66], word: 'WOOF',
    coats: { dachshund: Object.assign({}, FACE, { label: 'Dachshund', lid: '#F0CB98', fur: '#2D221E', rim: '#584336', ear: '#584336', tan: '#CB8742', spin: [[255, 255, 255], [90, 76, 70]] }) } }));


  // ================================================================ movement
  if (!Clips) return;
  const { sin, cos, clamp, mix, ss, frac, bump, win, clone, over, seq, DEG, TAU } = Clips.tools, BASE = Clips.clips;
  const catIdle = (() => { const was = Clips.animal; Clips.animal = 'cat'; const p = [BASE.idle.pose(0), BASE.sit.pose(0)]; Clips.animal = was; return p; })();
  const IDLE0 = catIdle[0], SIT0 = catIdle[1];
  // the tail sweeps from side to side, the tip a little later. n sweeps in the clip, so it starts and ends in the middle
  const wag = (p, t, n, a) => { p.tail.side += a * sin(n * t); p.tail.curlSide += a * 1.1 * (sin(n * t - 0.16) + sin(0.16)); };
  // tongue out: the jaw works a little with every breath
  const pant = (p, e, t, n) => { p.mouth.open = max(p.mouth.open, e * (0.5 + 0.1 * sin(n * t))); };
  const flop = (p, l, r, back = 0) => { p.earL.splay += l; p.earR.splay += r; p.earL.pitch += back; p.earR.pitch += back; };
  // a paw on the floor stays where it is while the body turns: driven by the yaw itself (as in clips.js)
  const TROT = { legFL: 0, legBR: 0.04, legFR: 0.5, legBL: 0.54 };
  function turnFeet(p, yaw, per, duty, lift, amp) {
    for (const k in TROT) {
      const ph = frac(yaw / per - TROT[k]), L = p[k]; let a, y = 0, c = 0;
      if (ph < duty) a = per * (duty / 2 - ph); else { const u = (ph - duty) / (1 - duty); a = per * duty * (ss(0, 1, u) - 0.5); y = Sin(PI * u); c = y * y; }
      a *= amp; const x = L.x, z = L.z; L.x = x * Cos(a) + z * Sin(a); L.z = z * Cos(a) - x * Sin(a); L.y += lift * amp * y; L.curl = max(L.curl, 0.9 * amp * c);
    }
  }
  // shaking itself dry: the ears fly
  function shake(p, t, a, b, n) {
    if (t <= a || t >= b) return;
    const u = (t - a) / (b - a), e = Math.pow(Sin(PI * u), 1.2), w = sin(n * u), late = sin(n * u - 0.17);
    p.head.roll += 17 * DEG * e * w; p.head.yaw += 14 * DEG * e * w; p.chest.roll += 6 * DEG * e * sin(n * u - 0.1); p.pelvis.roll += 5 * DEG * e * sin(n * u - 0.22);
    flop(p, e * (0.55 - 0.5 * late), e * (0.55 + 0.5 * late)); p.tail.side -= 0.3 * e * sin(n * u - 0.3);
    p.eyes.open *= 1 - 0.95 * ss(0, 0.2, u) * (1 - ss(0.8, 1, u));
  }

  // flat out, chin on the floor between the paws
  const SLEEP = over(IDLE0, {
    pelvis: { x: 0, y: 11.5, z: -15, roll: 0 }, chest: { x: 0, y: 12, z: 6, roll: 0 }, head: { x: 3, y: 21.8, z: 21, yaw: 20 * DEG, pitch: 9 * DEG, roll: 7 * DEG },
    earL: { pitch: 0, splay: 0 }, earR: { pitch: 0, splay: 0 },
    legFL: { x: 13, y: 0, z: 45, curl: 0 }, legFR: { x: -9, y: 0, z: 43, curl: 0 }, legBL: { x: 21, y: 0, z: -9, curl: 0 }, legBR: { x: -20, y: 0, z: -10, curl: 0 },
    tail: { lift: -8 * DEG, side: 66 * DEG, curlUp: 0, curlSide: 62 * DEG }, eyes: { open: 0 }, shadow: { scale: 1.05 } });
  function sleep(t) {
    const p = clone(SLEEP), br = 0.5 - 0.5 * cos(t);
    p.root.squash = 1 + 0.035 * br; p.chest.y += 1.4 * br; p.pelvis.y += br; p.head.y += 0.6 * (0.5 - 0.5 * cos(t - 0.08));
    const dream = bump(t, 0.7, 0.03) + 0.7 * bump(t, 0.77, 0.03); p.earL.splay += 0.25 * dream; p.tail.curlSide += 16 * DEG * dream;
    p.fx.zzz = 1; p.fx.phase = t; return p;
  }
  const SLEEP0 = sleep(0);

  // sits, gets up again, turns once round its bed with the nose down, then drops
  const LIE = (() => {
    const sit = over(SIT0, { head: { pitch: 3 * DEG } });
    const sniff = over(IDLE0, { pelvis: { y: 21, z: -14 }, chest: { y: 21, z: 11 }, head: { y: 38, z: 21, yaw: 16 * DEG, pitch: 17 * DEG }, tail: { lift: 34 * DEG, curlUp: 40 * DEG } });
    const down = over(SLEEP0, { pelvis: { y: 13 }, chest: { y: 13.5, z: 6 }, head: { x: 1, y: 33, z: 23, yaw: 12 * DEG, pitch: 4 * DEG, roll: 2 * DEG }, eyes: { open: 0.6 }, fx: { zzz: 0 } });
    const settle = over(SLEEP0, { root: { squash: 0.95 }, head: { y: 20.5 }, fx: { zzz: 0 } });
    return seq([[0, IDLE0], [0.15, sit], [0.19, sit], [0.29, sniff], [0.6, sniff], [0.75, down], [0.81, over(down, { head: { y: 32 } })], [0.92, settle], [1, SLEEP0]], { tail: 0.03, earL: 0.02, earR: 0.02, head: 0.015 });
  })();
  function lieDown(t) {
    const p = LIE(t), u = ss(0.22, 0.68, t) * 0.45 + clamp((t - 0.22) / 0.46) * 0.55, y = TAU * u, e = win(t, 0.21, 0.69, 0.08);
    p.root.yaw = y; turnFeet(p, y, TAU / 4, 0.56, 8, e);
    const st = y / TAU * 4; p.chest.y += 1.2 * e * cos(2 * st); p.pelvis.y += 1.1 * e * cos(2 * st - 0.2); p.head.y += 1.5 * e * cos(2 * st - 0.15); p.pelvis.roll += 4 * DEG * e * sin(st);
    flop(p, 0.12 * e * (1 + cos(2 * st - 0.3)), 0.12 * e * (1 + cos(2 * st - 0.3))); flop(p, 0.35 * bump(t, 0.91, 0.06), 0.35 * bump(t, 0.91, 0.06));
    p.tail.side += 0.3 * win(t, 0.02, 0.26, 0.06) * sin(t * 14);
    p.fx.zzz = ss(0.93, 1, t); p.fx.phase = 0; return p;
  }

  // wakes with a bow, then shakes itself
  const WAKE = (() => {
    const peek = over(SLEEP0, { head: { y: 30, z: 25, yaw: 10 * DEG, pitch: 2 * DEG, roll: 8 * DEG }, eyes: { open: 0.6 }, fx: { zzz: 0 } });
    const rise = over(IDLE0, { pelvis: { y: 22, z: -15 }, chest: { y: 17, z: 7 }, head: { y: 37, z: 20, pitch: 4 * DEG }, legFL: { z: 24 }, legFR: { z: 24 }, eyes: { open: 0.7 } });
    const bow = over(IDLE0, { pelvis: { y: 32, z: -18 }, chest: { y: 13, z: 7 }, head: { y: 30, z: 20, pitch: -8 * DEG }, legFL: { x: 11, z: 38 }, legFR: { x: -11, z: 38 }, legBL: { x: 11, z: -18 }, legBR: { x: -11, z: -18 }, tail: { lift: 70 * DEG }, eyes: { open: 0 } });
    const bow2 = over(bow, { pelvis: { y: 33.5, z: -19 }, chest: { y: 11.5 }, head: { y: 28.5, pitch: -15 * DEG }, legFL: { z: 40 }, legFR: { z: 40 }, mouth: { open: 0.75 } });
    const up = over(IDLE0, { chest: { y: 30.5, z: 15 }, head: { y: 54, z: 24 }, eyes: { open: 0.8 } });
    return seq([[0, SLEEP0], [0.13, peek], [0.2, over(peek, { head: { y: 31, roll: -4 * DEG } })], [0.34, rise], [0.46, bow], [0.59, bow2], [0.72, up], [0.92, IDLE0], [1, IDLE0]], { tail: 0.03, earL: 0.02, earR: 0.02 });
  })();
  function wake(t) {
    const p = WAKE(t); p.fx.zzz = 1 - ss(0, 0.09, t); p.fx.phase = 0;
    p.legFL.y += 4 * bump(t, 0.27, 0.05) + 3 * bump(t, 0.4, 0.05) + 5 * bump(t, 0.66, 0.05); p.legFR.y += 4 * bump(t, 0.31, 0.05) + 3 * bump(t, 0.43, 0.05) + 5 * bump(t, 0.7, 0.05);
    p.eyes.open *= 1 - bump(t, 0.17, 0.03); shake(p, t, 0.71, 0.9, 4); p.tail.side += 0.45 * win(t, 0.46, 0.7, 0.06) * sin(t * 20) + 0.4 * win(t, 0.88, 1, 0.05) * sin(t * 20);
    return p;
  }

  // play bow over whatever it holds; h = height of the thing
  function bowAt(t, h, base) {
    const p = base(t, h), u = clamp(h / 34);
    p.head.y += 3.5 - 2 * u; p.head.pitch -= 9 * DEG; p.head.roll += 5 * DEG * sin(t); p.pelvis.y += 1.2 * (0.5 - 0.5 * cos(4 * t));
    p.earL.pitch = p.earR.pitch = 0.04; p.earL.splay = p.earR.splay = 0.08 + 0.06 * cos(4 * t - 0.2);
    p.tail.side = 0; p.tail.curlSide = 0; wag(p, t, 8, 34 * DEG); p.pelvis.x += 1.5 * sin(8 * t - 0.1); pant(p, 1, t, 8); return p;
  }

  // two woofs in one breath. The controller lays this over any clip, the clip `meow` over standing
  function bark(p, e, loud, clock, base) {
    const c = clock / 0.36, w = Math.pow(0.5 - 0.5 * cos(c - 0.02), 0.7), k = clamp(e), had = p.mouth.open, eye = p.eyes.happy; p.mouth.open = 0;
    base(p, e * (0.3 + 0.7 * w), loud, clock); p.mouth.open = mix(had, k * (0.3 + 0.75 * w) * (0.7 + 0.3 * loud), ss(0, 0.3, k));
    p.fx.meow = max(p.fx.meow, k); p.eyes.happy = max(eye, ss(0.3, 0.7, k));
    const q = k * (0.55 + 0.45 * loud); p.head.pitch -= 5 * DEG * q * w; p.head.z += 2.5 * q * w; p.chest.y += 1.5 * q * w; p.pelvis.y -= q * w;
    p.earL.pitch = p.earR.pitch = mix((p.earL.pitch + p.earR.pitch) / 2, 0.15, k); p.earL.splay = p.earR.splay = mix((p.earL.splay + p.earR.splay) / 2, 0.1 + 0.6 * Math.pow(0.5 - 0.5 * cos(c - 0.2), 0.7), k);
    return p;
  }
  const catScream = Clips.scream, catStretch = Clips.stretchAt;
  const isDog = () => (Rig.ANIMALS[Clips.animal] || {}).kind === 'dog';      // all breeds
  Clips.scream = (p, e, loud, clock) => isDog() ? bark(p, e, loud, clock, catScream) : catScream(p, e, loud, clock);
  Clips.stretchAt = (t, h) => isDog() ? dress(bowAt(t, h, catStretch), 'stretch', t) : catStretch(t, h);

  Clips.own.dog = {
    idle(t, h, base) { const p = base(t); wag(p, t, 9, 24 * DEG); p.head.roll += 12 * DEG * win(t, 0.4, 0.8, 0.09); p.head.y -= win(t, 0.4, 0.8, 0.09); p.pelvis.x += 0.8 * sin(9 * t); return p; },
    walk(t, h, base) { const p = base(t); wag(p, t, 2, 26 * DEG); const b = 0.5 + 0.5 * cos(2 * t - 0.55); p.earL.pitch = p.earR.pitch = 0.05; flop(p, 0.05 + 0.2 * b, 0.05 + 0.2 * b); p.pelvis.roll += 2 * DEG * sin(2 * t); return p; },
    run(t, h, base) {
      const p = base(t), b = 0.5 + 0.5 * cos(t - 0.72); p.earL.pitch = p.earR.pitch = 0.75 - 0.35 * b; p.earL.splay = p.earR.splay = 0.15 + 0.75 * b;
      p.tail.lift += 12 * DEG; p.tail.curlUp += 10 * DEG; pant(p, 1, t, 1); return p;
    },
    sit(t, h, base) {
      const p = base(t), e = win(t, 0.05, 0.93, 0.05); p.earR.splay = p.earR.pitch = 0; p.tail.curlSide = -100 * DEG; p.tail.side = 128 * DEG; p.tail.curlUp = 0; wag(p, t, 10, 17 * DEG);
      p.chest.y += 0.5 * e * (0.5 - 0.5 * cos(16 * t)); pant(p, e, t, 16); p.head.pitch -= 4 * DEG * e; return p;
    },
    loading(t, h, base) {
      const p = base(t), a = win(t, 0.1, 0.48, 0.08), b = win(t, 0.56, 0.94, 0.08); p.head.roll += 3 * DEG * a - 17 * DEG * b; p.head.pitch += 7 * DEG; p.head.x += 1.5 * a - 2 * b; p.head.yaw -= 8 * DEG * b;
      p.earL.splay = p.earR.splay = 0; flop(p, 0.14 * (bump(t, 0.19, 0.07) + bump(t, 0.65, 0.07)), 0.14 * (bump(t, 0.19, 0.07) + bump(t, 0.65, 0.07)));
      p.tail.curlSide = -100 * DEG; p.tail.side = 128 * DEG; wag(p, t, 5, 13 * DEG); return p;
    },
    lieDown, sleep, wake,
    purr360(t, h, base) {
      const p = base(t), e = win(t, 0.05, 0.97, 0.09), b = 0.5 + 0.5 * cos(12 * t - 0.2);
      p.fx.purr = 0; p.tail.wave = 0; p.tail.curlSide = 0; p.tail.lift = mix(p.tail.lift, 62 * DEG, e); p.tail.curlUp = mix(p.tail.curlUp, 45 * DEG, e); p.tail.side = 0;
      const w = e * sin(12 * t); p.tail.side += 42 * DEG * w; p.tail.curlSide += 50 * DEG * e * sin(12 * t - 0.15) + IDLE0.tail.curlSide * (1 - e);
      p.pelvis.x += 2.6 * w; p.pelvis.roll -= 6 * DEG * w; p.chest.x -= 1.2 * w; flop(p, 0.1 * e + 0.4 * e * b, 0.1 * e + 0.4 * e * b); pant(p, win(t, 0.1, 0.92, 0.07), t, 9); return p;
    },
    spinFall(t, h, base) {
      const p = base(t), e = win(t, 0.07, 0.46, 0.06); flop(p, 0.75 * e, 0.75 * e); p.earL.pitch *= 1 - e; p.earR.pitch *= 1 - e; pant(p, win(t, 0.6, 0.87, 0.04), t, 14); return p;
    },
    stretch: (t) => Clips.stretchAt(t, 0),
    meow: (t) => Clips.scream(clone(IDLE0), Clips.meowAt(t), 1, t * 1.1),
    roll(t, h, base) { const p = base(t), under = Math.pow(0.5 + 0.5 * Cos(TAU * t - 130 * DEG), 1.5); p.root.y = 2 * under; p.shadow.scale = 1 - 0.06 * under; p.earL.pitch = p.earR.pitch = 2; p.earL.splay = p.earR.splay = -0.1; return p; },
  };

  // ---------------------------------------------------------------- the other breeds: the same moves, their own tail and ears
  const CURL = {};
  const BREED = { dog: {} };
  // sweeps per clip and how far, and when in the clips that play once
  const WAG = { idle: [9, 0.34], walk: [2, 0.3], run: [2, 0.2], sit: [10, 0.36], loading: [5, 0.26], stretch: [8, 0.5], purr360: [12, 0.6, 0.05, 0.97], wake: [20, 0.4, 0.46, 1], lieDown: [14, 0.3, 0.02, 0.26] };
  function dress(p, n, t) {
    const B = BREED[Clips.animal]; if (!B) return p; if (!B.curl) return B.trait ? B.trait(p, n, t) || p : p;
    const w = WAG[n], a = w ? w[1] * (w[2] == null ? 1 : win(t, w[2], w[3], 0.06)) : 0, q = w ? sin(w[0] * t) * a : 0, late = w ? (sin(w[0] * t - 0.12) - (w[2] == null ? sin(-0.12) : 0)) * a : 0;
    Object.assign(p.tail, { lift: B.curl.lift, curlUp: B.curl.up, side: B.curl.side + q, curlSide: B.curl.out + 0.5 * late, wave: 0, phase: 0, ground: 0 });
    return B.trait ? B.trait(p, n, t) || p : p;
  }
  function moves(key, B) {
    BREED[key] = B; const D = Clips.own.dog, o = Clips.own[key] = {};
    for (const n of Clips.names) o[n] = n === 'stretch' ? D.stretch : n === 'meow' ? (t) => Clips.scream(o.idle(0, 0, () => clone(IDLE0)), Clips.meowAt(t), 1, t * 1.1) : (t, h, base) => dress(D[n] ? D[n](t, h, base) : base(t, h), n, t);
  }
  // the pug holds its tail in a tight curl and puts its head on one side; it rolls from foot to foot as it goes
  moves('pug', { curl: { lift: 0.05, up: 5.5, side: 0, out: 0.12 }, trait(p, n, t) {
    if (n === 'sit' || n === 'loading') { p.tail.lift = 0; p.tail.curlUp = 4.4; }
    if (n === 'roll') { p.tail.lift = 1.4; p.tail.curlUp = 6; }
    if (n === 'sit') p.head.roll += 17 * DEG * win(t, 0.2, 0.44, 0.05) - 15 * DEG * win(t, 0.58, 0.8, 0.05);
    if (n === 'walk' || n === 'run') { const w = sin(t - 0.1) * (n === 'walk' ? 1 : 0.5); p.pelvis.roll += 6 * DEG * w; p.pelvis.x += 1.6 * w; p.chest.roll += 4 * DEG * w; }
  } });
  // the dachshund goes nose first: it stops to sniff along the floor
  moves('dachshund', { trait(p, n, t) {
    if (n === 'idle') { const e = win(t, 0.28, 0.92, 0.25); p.head.roll -= 12 * DEG * e; p.head.y -= 7 * e; p.head.z += 2 * e; p.head.pitch += DEG * e * (17 + 4 * sin(9 * t)); p.head.yaw += 14 * DEG * e * sin(4 * t); }
    if (n === 'roll') { for (const k of ['pelvis', 'chest', 'head']) { p[k].y += 10; p[k].z += k === 'pelvis' ? 8 : -8; } p.head.z -= 4; p.head.pitch += 0.25; }      // as tall as the others while it is a ball
  } });
})(typeof globalThis !== 'undefined' ? globalThis : window);
