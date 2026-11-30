// Ship, station, debris and explosion art, drawn in code (original designs).
// Every shape is built once as a Path2D in unit space (ship length about 2, nose
// pointing +x) and drawn with a transform, so it costs little even on old phones.
// `lite` skips glow effects, which are slow on older phones.

const P = (pts) => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); return p; };
const mirror = (pts) => [...pts, ...pts.slice(1, -1).reverse().map(([x, y]) => [x, -y])];
const ellipse = (cx, cy, rx, ry) => { const p = new Path2D(); p.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); return p; };
const circle = (cx, cy, r) => ellipse(cx, cy, r, r);

// ------------------------------------------------------------ player ship
const PLAYER = {
  hull: P(mirror([[1, 0], [0.45, 0.14], [-0.1, 0.2], [-0.55, 0.17], [-0.62, 0]])),
  belly: P([[0.45, 0.14], [-0.1, 0.2], [-0.55, 0.17], [-0.62, 0], [1, 0]]),
  wingL: P([[0.12, 0.17], [-0.42, 0.62], [-0.62, 0.6], [-0.4, 0.18]]),
  wingR: P([[0.12, -0.17], [-0.42, -0.62], [-0.62, -0.6], [-0.4, -0.18]]),
  podL: P([[-0.28, 0.54], [-0.7, 0.54], [-0.7, 0.68], [-0.28, 0.66]]),
  podR: P([[-0.28, -0.54], [-0.7, -0.54], [-0.7, -0.68], [-0.28, -0.66]]),
  canopy: ellipse(0.42, 0, 0.16, 0.07),
};

export function drawPlayer(ctx, x, y, h, size, o = {}) {
  const t = o.t || 0, thrust = Math.max(0.15, Math.min(1, o.thrust || 0));
  ctx.save(); ctx.translate(x, y); ctx.rotate(h); ctx.scale(size / 2, size / 2); ctx.lineWidth = 2 / size;
  // engine flames, flickering and longer with throttle
  const fl = (0.25 + 0.45 * thrust) * (0.85 + 0.15 * Math.sin(t * 40 + x));
  if (!o.lite) { ctx.shadowColor = '#5cc8ff'; ctx.shadowBlur = 16; }
  ctx.fillStyle = 'rgba(120, 210, 255, 0.9)';
  for (const py of [0.61, -0.61]) { ctx.beginPath(); ctx.moveTo(-0.7, py - 0.06); ctx.lineTo(-0.7 - fl, py); ctx.lineTo(-0.7, py + 0.06); ctx.fill(); }
  ctx.beginPath(); ctx.moveTo(-0.62, -0.08); ctx.lineTo(-0.62 - fl * 0.8, 0); ctx.lineTo(-0.62, 0.08); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#8fa4bb'; ctx.fill(PLAYER.wingL); ctx.fill(PLAYER.wingR);
  ctx.fillStyle = '#5d7088'; ctx.fill(PLAYER.podL); ctx.fill(PLAYER.podR);
  ctx.fillStyle = '#dbe7f3'; ctx.fill(PLAYER.hull);
  ctx.fillStyle = 'rgba(70, 95, 125, 0.35)'; ctx.fill(PLAYER.belly); // shaded side
  ctx.strokeStyle = '#5cc8ff'; ctx.beginPath(); ctx.moveTo(0.72, 0); ctx.lineTo(-0.5, 0); ctx.stroke(); // accent stripe
  ctx.fillStyle = '#2f8fd0'; ctx.fill(PLAYER.canopy);
  ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fill(ellipse(0.46, -0.025, 0.06, 0.025));
  ctx.restore();
}

// Shield shimmer on the side that took a hit (front = toward the nose).
export function drawShieldHit(ctx, x, y, h, size, side, frac) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(h + (side === 'aft' ? Math.PI : 0));
  ctx.strokeStyle = `rgba(120, 210, 255, ${0.9 * frac})`; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(0, 0, size * 0.9, -1.1, 1.1); ctx.stroke();
  ctx.lineWidth = 1.5; ctx.strokeStyle = `rgba(200, 240, 255, ${0.6 * frac})`;
  ctx.beginPath(); ctx.arc(0, 0, size * 1.02, -0.8, 0.8); ctx.stroke();
  ctx.restore();
}

// ----------------------------------------------------------------- enemies
const RAIDER = {
  body: P([[0.95, 0], [0.4, 0.1], [-0.45, 0.16], [-0.62, 0.05], [-0.62, -0.05], [-0.45, -0.16], [0.4, -0.1]]),
  // lopsided blades: the Corsairs bolt on whatever they salvage
  bladeL: P([[0.25, 0.1], [0.05, 0.72], [-0.15, 0.66], [-0.3, 0.15]]),
  bladeR: P([[0.15, -0.1], [-0.25, -0.55], [-0.05, -0.85], [-0.4, -0.62], [-0.38, -0.14]]),
  spike: P([[0.4, 0.1], [0.75, 0.32], [0.3, 0.16]]),
  eye: ellipse(0.5, 0, 0.1, 0.05),
};
const INTERCEPTOR = {
  body: P([[1, 0], [-0.55, 0.32], [-0.3, 0], [-0.55, -0.32]]),
  finL: P([[-0.1, 0.16], [-0.65, 0.62], [-0.48, 0.2]]),
  finR: P([[-0.1, -0.16], [-0.65, -0.62], [-0.48, -0.2]]),
  eye: ellipse(0.35, 0, 0.12, 0.05),
};
const DREAD = {
  hull: P([[1, 0], [0.62, 0.3], [-0.55, 0.42], [-0.85, 0.3], [-0.92, 0], [-0.85, -0.3], [-0.55, -0.42], [0.62, -0.3]]),
  deck: P([[0.6, 0], [0.35, 0.16], [-0.6, 0.22], [-0.6, -0.22], [0.35, -0.16]]),
  turrets: [[0.25, 0.22], [0.25, -0.22], [-0.25, 0.3], [-0.25, -0.3], [-0.05, 0]],
};
const PLATFORM = {
  body: P(Array.from({ length: 6 }, (_, k) => [Math.cos(k * Math.PI / 3) * 0.62, Math.sin(k * Math.PI / 3) * 0.62])),
  core: circle(0, 0, 0.28),
};

export function drawEnemy(ctx, x, y, h, type, size, o = {}) {
  const t = o.t || 0, passive = o.passive;
  const red = passive ? '#c9d4e3' : '#b8433a', dark = passive ? '#8797ad' : '#6e2621', glow = passive ? '#c9d4e3' : '#ff6b4a';
  ctx.save(); ctx.translate(x, y); ctx.rotate(h); ctx.scale(size / 2, size / 2); ctx.lineWidth = 2 / size;
  if (type === 'platform') {
    ctx.rotate(t * 0.3 - h);
    for (let k = 0; k < 6; k++) { // spiked mines on the arms
      const a = k * Math.PI / 3 + Math.PI / 6, mx = Math.cos(a) * 0.9, my = Math.sin(a) * 0.9;
      ctx.strokeStyle = '#6b6f78'; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 0.5, Math.sin(a) * 0.5); ctx.lineTo(mx, my); ctx.stroke();
      ctx.fillStyle = '#3d4048'; ctx.beginPath(); ctx.arc(mx, my, 0.16, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffb347'; ctx.beginPath(); ctx.arc(mx, my, 0.06, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#2b2d33'; ctx.fill(PLATFORM.body);
    ctx.save(); ctx.clip(PLATFORM.body); ctx.strokeStyle = '#e6b422'; ctx.lineWidth = 0.09; // hazard stripes
    for (let k = -1; k <= 1; k += 0.25) { ctx.beginPath(); ctx.moveTo(k - 0.7, -0.7); ctx.lineTo(k + 0.7, 0.7); ctx.stroke(); }
    ctx.restore();
    ctx.fillStyle = '#1b1c20'; ctx.fill(PLATFORM.core);
    const on = Math.sin(t * 6) > 0 && !passive;
    if (!o.lite && on) { ctx.shadowColor = '#ff3b3b'; ctx.shadowBlur = 18; }
    ctx.fillStyle = on ? '#ff3b3b' : '#5a1a1a'; ctx.beginPath(); ctx.arc(0, 0, 0.14, 0, Math.PI * 2); ctx.fill();
    ctx.restore(); return;
  }
  // engine glow
  if (!o.lite && !passive) { ctx.shadowColor = glow; ctx.shadowBlur = 14; }
  ctx.fillStyle = passive ? 'rgba(200,210,225,0.5)' : 'rgba(255, 140, 70, 0.85)';
  const fl = 0.25 + 0.08 * Math.sin(t * 35 + x);
  if (type === 'cruiser') for (const py of [-0.18, 0, 0.18]) { ctx.beginPath(); ctx.moveTo(-0.9, py - 0.06); ctx.lineTo(-0.9 - fl, py); ctx.lineTo(-0.9, py + 0.06); ctx.fill(); }
  else { ctx.beginPath(); ctx.moveTo(-0.6, -0.07); ctx.lineTo(-0.6 - fl, 0); ctx.lineTo(-0.6, 0.07); ctx.fill(); }
  ctx.shadowBlur = 0;
  if (type === 'interceptor') {
    ctx.fillStyle = dark; ctx.fill(INTERCEPTOR.finL); ctx.fill(INTERCEPTOR.finR);
    ctx.fillStyle = red; ctx.fill(INTERCEPTOR.body);
    ctx.fillStyle = passive ? '#e6edf7' : '#ffd166'; ctx.fill(INTERCEPTOR.eye);
  } else if (type === 'cruiser') {
    ctx.fillStyle = passive ? '#6b778a' : '#4a2b31'; ctx.fill(DREAD.hull);
    ctx.strokeStyle = passive ? '#9aa6b8' : '#7a3b40'; ctx.stroke(DREAD.hull);
    ctx.fillStyle = passive ? '#5b6678' : '#3a2126'; ctx.fill(DREAD.deck);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'; // armor plating
    for (let k = -0.5; k <= 0.5; k += 0.25) { ctx.beginPath(); ctx.moveTo(k, -0.36); ctx.lineTo(k, 0.36); ctx.stroke(); }
    for (const [tx, ty] of DREAD.turrets) {
      ctx.fillStyle = '#2a171b'; ctx.beginPath(); ctx.arc(tx, ty, 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#b8433a'; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx + 0.16, ty); ctx.stroke();
    }
    const blink = Math.sin(t * 3) > 0.3; // running lights
    ctx.fillStyle = blink ? '#ff4d4d' : '#5a1a1a';
    for (const [lx, ly] of [[0.62, 0.3], [0.62, -0.3], [-0.85, 0.3], [-0.85, -0.3]]) { ctx.beginPath(); ctx.arc(lx, ly, 0.035, 0, Math.PI * 2); ctx.fill(); }
  } else { // raider
    ctx.fillStyle = dark; ctx.fill(RAIDER.bladeL); ctx.fill(RAIDER.bladeR); ctx.fill(RAIDER.spike);
    ctx.fillStyle = red; ctx.fill(RAIDER.body);
    ctx.strokeStyle = passive ? '#e6edf7' : '#ff8a3d'; ctx.beginPath(); ctx.moveTo(0.6, 0); ctx.lineTo(-0.4, 0); ctx.stroke();
    ctx.fillStyle = passive ? '#e6edf7' : '#ffd166'; ctx.fill(RAIDER.eye);
  }
  ctx.restore();
  if (passive) { // white flag ring
    ctx.strokeStyle = 'rgba(230,237,247,0.6)'; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.arc(x, y, size * 0.75, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
}

// ------------------------------------------------------------------- relay
export function drawRelay(ctx, x, y, r, o = {}) {
  const t = o.t || 0;
  ctx.save(); ctx.translate(x, y); ctx.scale(r, r); ctx.lineWidth = 1.5 / r;
  ctx.rotate(t * 0.05);
  // solar arms
  for (let k = 0; k < 4; k++) {
    ctx.save(); ctx.rotate(k * Math.PI / 2 + Math.PI / 4);
    ctx.fillStyle = '#7d8796'; ctx.fillRect(0.55, -0.05, 0.6, 0.1);
    ctx.fillStyle = '#c9a54a'; ctx.fillRect(1.15, -0.32, 0.55, 0.64);
    ctx.strokeStyle = 'rgba(40,30,10,0.6)';
    for (let g = 1.15; g <= 1.7; g += 0.137) { ctx.beginPath(); ctx.moveTo(g, -0.32); ctx.lineTo(g, 0.32); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(1.15, 0); ctx.lineTo(1.7, 0); ctx.stroke();
    ctx.restore();
  }
  // ring and hub
  ctx.strokeStyle = '#aab6c6'; ctx.lineWidth = 0.14; ctx.beginPath(); ctx.arc(0, 0, 0.82, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 1.5 / r;
  ctx.fillStyle = '#c7d2df'; ctx.beginPath(); ctx.arc(0, 0, 0.55, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(70,95,125,0.35)'; ctx.beginPath(); ctx.arc(0.08, 0.08, 0.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#8a97a8'; ctx.beginPath(); ctx.arc(0, 0, 0.24, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#dfe8f2'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -1.25); ctx.stroke(); // antenna
  ctx.restore();
  // docking port (doesn't spin), with a light that turns green when docking is open
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = '#5d6a7c'; ctx.fillRect(-r * 0.16, r * 0.5, r * 0.32, r * 0.42);
  const lights = Math.sin(t * 2.5) > 0;
  ctx.fillStyle = o.dockOpen ? '#3ddc97' : lights ? '#ff5a5f' : '#4a1a1c';
  ctx.beginPath(); ctx.arc(0, r * 0.98, Math.max(2, r * 0.07), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = lights ? '#9fd8ff' : '#2b3c4f';
  ctx.beginPath(); ctx.arc(0, -r * 1.25, Math.max(1.5, r * 0.06), 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// ------------------------------------------------------------------ debris
// Shapes are generated once per rock id and cached. About 1 in 4 pieces is
// twisted hull wreckage from the attack; the rest are tumbling rocks.
const ROCKS = new Map();
function rockShape(d) {
  let k = ROCKS.get(d.id);
  if (k) return k;
  let seed = 0; for (const ch of String(d.id)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const wreck = seed % 4 === 0;
  if (wreck) {
    const pts = [[-1, -0.35], [0.2, -0.55], [1, -0.2], [0.75, 0.45], [-0.3, 0.5], [-0.85, 0.15]].map(([x, y]) => [x + (rnd() - 0.5) * 0.25, y + (rnd() - 0.5) * 0.25]);
    k = { wreck: true, path: P(pts), ribs: [-0.5, -0.1, 0.3, 0.6].map((x) => [x, -0.45, x + 0.1, 0.45]), spin: (rnd() - 0.5) * 0.25, a0: rnd() * 6.3 };
  } else {
    const n = 8 + Math.floor(rnd() * 4);
    const pts = Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2, rr = 0.72 + rnd() * 0.3; return [Math.cos(a) * rr, Math.sin(a) * rr]; });
    k = { wreck: false, path: P(pts), lit: P(pts.map(([x, y]) => [x * 0.72 - 0.16, y * 0.72 - 0.16])), craters: [[rnd() - 0.5, rnd() - 0.5, 0.1 + rnd() * 0.12], [rnd() - 0.5, rnd() - 0.5, 0.08 + rnd() * 0.08]], spin: (rnd() - 0.5) * 0.15, a0: rnd() * 6.3 };
  }
  ROCKS.set(d.id, k);
  return k;
}

export function drawDebris(ctx, x, y, d, r, t) {
  const k = rockShape(d);
  ctx.save(); ctx.translate(x, y); ctx.rotate(k.a0 + t * k.spin); ctx.scale(r, r); ctx.lineWidth = 1.2 / r;
  if (k.wreck) {
    ctx.fillStyle = '#626d7c'; ctx.fill(k.path);
    ctx.strokeStyle = '#3d4552'; for (const [x1, y1, x2, y2] of k.ribs) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    ctx.fillStyle = 'rgba(184, 98, 50, 0.45)'; ctx.beginPath(); ctx.arc(0.3, 0.1, 0.28, 0, Math.PI * 2); ctx.fill(); // scorch
    ctx.strokeStyle = '#8b96a6'; ctx.stroke(k.path);
  } else {
    ctx.fillStyle = '#3f4756'; ctx.fill(k.path);
    ctx.fillStyle = '#5b6576'; ctx.fill(k.lit); // light from the upper left
    ctx.fillStyle = 'rgba(20, 24, 32, 0.5)';
    for (const [cx, cy, cr] of k.craters) { ctx.beginPath(); ctx.arc(cx, cy, cr, 0, Math.PI * 2); ctx.fill(); }
    ctx.strokeStyle = '#6c7688'; ctx.stroke(k.path);
  }
  ctx.restore();
}

// --------------------------------------------------------------- explosion
// frac runs 1 (just exploded) to 0 (gone).
export function drawBoom(ctx, x, y, size, frac, seed = 0, lite = false) {
  const age = 1 - frac;
  ctx.save(); ctx.translate(x, y);
  if (!lite) { ctx.shadowColor = '#ffb347'; ctx.shadowBlur = 24 * frac; }
  ctx.fillStyle = `rgba(255, 220, 150, ${0.9 * frac})`; ctx.beginPath(); ctx.arc(0, 0, size * (0.3 + 0.5 * age), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = `rgba(255, 120, 50, ${0.7 * frac})`; ctx.beginPath(); ctx.arc(0, 0, size * (0.5 + 0.8 * age), 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = `rgba(255, 200, 120, ${0.8 * frac})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, size * (0.6 + 1.4 * age), 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = `rgba(255, 230, 180, ${frac})`;
  for (let k = 0; k < 10; k++) { const a = k * 2.4 + seed, dd = size * (0.4 + 1.8 * age) * (0.6 + 0.4 * Math.sin(k * 7 + seed)); ctx.fillRect(Math.cos(a) * dd, Math.sin(a) * dd, 2, 2); }
  ctx.restore();
}
