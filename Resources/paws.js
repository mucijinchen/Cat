/* Paw prints, one for each animal: the dot in the middle of the main pad is where the pointer is. Needs CatRig (for the colours of the coats).
 *   PawPrints.draw(ctx, animal, coat, { x, y, size, press = 0, ink = null })     x, y: that point, canvas px; size: height in px; press 0..1: pushed down.
 *   ink: the colour of the print, any hex; null: from the coat. A light one gets a dark edge and dot instead of the off-white ones.
 *   PawPrints.match(coat): the colour that goes with a coat.
 *   A print stays within `size` of the point on every side. */
const PawPrints = (() => {
  const PALE = '#F4F4F1', DARK = '#26231F';
  // Ellipses [x, y, rx, ry, degrees], the point at 0, 0, y down. pad: the main pad; toes; both again on the other side where x > 0. claw: [length, width]
  const PRINTS = {
    cat: { pad: [[0, -5, 17, 13], [0, 4, 20, 9], [0, 10, 8, 9.5], [15, 9, 9.5, 9]], toes: [[10.5, -34, 8.6, 12, 6], [28.5, -20, 7.8, 11, 26]] },
    dog: { pad: [[0, 2, 19, 15.5]], toes: [[10.5, -30, 9.2, 11.5, 5], [29, -15, 8.8, 11, 24]], claw: [6, 5] },
    pug: { pad: [[0, 3, 23, 14.5]], toes: [[11.5, -27, 10, 10.2, 4], [33, -13, 9.6, 10.2, 26]], claw: [5, 5] },
    dachshund: { pad: [[0, 2, 17.5, 16.5]], toes: [[8.8, -30, 7.8, 10.5, 3], [25.5, -18, 7.4, 10.5, 18]], claw: [13, 5.4] },
    hamster: { pad: [[0, -1, 13, 11], [0, 5, 13, 9], [7.5, 8, 7, 6.5, 20]], toes: [[6.5, -17, 3.6, 12, 16], [9.6, -27.5, 4.2, 5, 16], [15, -7, 3.6, 12, 60], [24.5, -12.5, 4.2, 5, 60]] },
    rabbit: { pad: [[0, 2, 16, 29], [0, -8, 18, 17], [13, 2, 4, 9, 24], [12, 14, 4, 9, 22], [8.5, 25, 4, 8, 18]], toes: [[6.8, -40, 5.8, 9, 4], [20, -32, 5.4, 8.6, 18]] },
  };
  for (const [a, sp] of Object.entries(CatRig.ANIMALS)) if (sp.print) PRINTS[a] = sp.print;     // those of animals/*.js
  const DEG = Math.PI / 180, shapes = {};
  for (const [animal, { pad, toes, claw }] of Object.entries(PRINTS)) {
    const path = new Path2D(); let top = 0, bottom = 0;
    const put = (x, y, rx, ry, a, isToe) => {
      const c = Math.cos(a * DEG), s = Math.sin(a * DEG), at = (u, v) => [x + u * c - v * s, y + u * s + v * c], h = Math.hypot(rx * s, ry * c);
      path.moveTo(...at(rx, 0)); path.ellipse(x, y, rx, ry, a * DEG, 0, 7); top = Math.min(top, y - h); bottom = Math.max(bottom, y + h);
      if (!isToe || !claw) return;
      const [l, w] = claw, r = -ry - 4 - l / 2, m = at(0, r);      // a gap, then the claw, small and round, straight on from the toe
      path.moveTo(...at(w / 2, r)); path.ellipse(...m, w / 2, l / 2, a * DEG, 0, 7);
      top = Math.min(top, m[1] - l / 2);
    };
    for (const L of [pad, toes]) for (const [x, y, rx, ry, a = 0] of L) { put(x, y, rx, ry, a, L === toes); if (x) put(-x, y, rx, ry, -a, L === toes); }
    shapes[animal] = { path, tall: bottom - top };
  }
  // the fur, or on a pale coat its darker line colour, dark enough to stand out from the white edge
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), light = ([r, g, b]) => (0.3 * r + 0.59 * g + 0.11 * b) / 255;
  const match = (coat) => {
    const { fur, rim } = CatRig.COATS[coat];
    let c = rgb(fur); if (light(c) > 0.5) c = rgb(rim);
    const k = Math.min(1, 0.48 / light(c)); return '#' + c.map((v) => Math.round(v * k).toString(16).padStart(2, '0')).join('');
  };
  function draw(ctx, animal, coat, { x, y, size, press = 0, ink = null }) {
    const { path, tall } = shapes[animal], edge = Math.max(1.4, size * 0.05), k = (size - 2 * edge) / tall, rim = ink && light(rgb(ink)) > 0.58 ? DARK : PALE;
    ctx.save(); ctx.translate(x, y); ctx.scale(k * (1 + 0.08 * press), k * (1 - 0.16 * press));
    ctx.lineJoin = 'round'; ctx.lineWidth = 2 * edge / k; ctx.strokeStyle = rim; ctx.stroke(path);
    ctx.fillStyle = ink || match(coat); ctx.fill(path); ctx.restore();
    ctx.save(); ctx.fillStyle = rim; ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, size * 0.065), 0, 7); ctx.fill(); ctx.restore();
  }
  return { draw, match };
})();
