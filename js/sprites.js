import { SHAPES } from './shapes.js';

// Ship, station, asteroid and explosion art, drawn in code.
// Every shape is built once as a Path2D in unit space (ship length about 2, nose
// pointing +x) and drawn with a transform, so it costs little even on old phones.
// `lite` skips glow effects, which are slow on older phones.

const P = (pts) => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); return p; };
const mirror = (pts) => [...pts, ...pts.slice(1, -1).reverse().map(([x, y]) => [x, -y])];
const ellipse = (cx, cy, rx, ry) => { const p = new Path2D(); p.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); return p; };
const circle = (cx, cy, r) => ellipse(cx, cy, r, r);

// ----------------------------------------------------- ships and stations
// Outlines are traced from the same 3D models the main screen uses (see shapes.js).
const multi = (polys) => { const p = new Path2D(); for (const a of polys) { p.moveTo(a[0], a[1]); for (let i = 2; i < a.length; i += 2) p.lineTo(a[i], a[i + 1]); p.closePath(); } return p; };
const SH = Object.fromEntries(Object.entries(SHAPES).map(([k, v]) => [k, { hull: multi(v.hull), top: multi(v.top) }]));
// Engine nozzles (x, y) in the same space, measured from the models' rear views.
const NOZZLES = {
  shuttle_iw: [[-0.92, 0.22], [-0.92, -0.22]],
  shuttle_ac: [[-0.95, 0.22], [-0.95, -0.22]],
  player: [[-0.96, 0.21], [-0.96, -0.21], [-0.96, 0], [-0.74, 0.54], [-0.74, -0.54]],
  destroyer: [[-0.94, 0.17], [-0.94, -0.17], [-0.94, 0.29], [-0.94, -0.29], [-0.94, 0.16], [-0.94, -0.16]],
  frigate: [0.368, 0.18, 0.376, 0.256].flatMap((y) => [[-0.94, y], [-0.94, -y]]),
  dreadnought: [0, 0.2, -0.2, 0, 0.2, -0.2, 0].map((y) => [-0.98, y]),
};
function flames(ctx, list, len, w, color, glow, lite) {
  if (!lite) { ctx.shadowColor = glow; ctx.shadowBlur = 14; }
  ctx.fillStyle = color;
  for (const [nx, ny] of list) { ctx.beginPath(); ctx.moveTo(nx, ny - w); ctx.lineTo(nx - len, ny); ctx.lineTo(nx, ny + w); ctx.fill(); }
  ctx.shadowBlur = 0;
}
function hullDraw(ctx, sh, base, top, edge) {
  ctx.fillStyle = base; ctx.fill(sh.hull);
  ctx.fillStyle = top; ctx.fill(sh.top);
  if (edge) { ctx.strokeStyle = edge; ctx.stroke(sh.hull); }
}

// Player: Accord light cruiser, white with blue engines.
export function drawPlayer(ctx, x, y, h, size, o = {}) {
  const t = o.t || 0, thrust = Math.max(0.15, Math.min(1, o.thrust || 0));
  ctx.save(); ctx.translate(x, y); ctx.rotate(h); ctx.scale(size / 2, size / 2); ctx.lineWidth = 1.5 / size;
  const fl = (0.2 + 0.4 * thrust) * (0.85 + 0.15 * Math.sin(t * 40 + x));
  flames(ctx, NOZZLES.player, fl, 0.05, 'rgba(120, 210, 255, 0.9)', '#5cc8ff', o.lite);
  hullDraw(ctx, SH.player, '#a9b9cc', '#eef4fa', '#5cc8ff');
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
// Ironwake: rust-red hulls. Passive (surrendering) ships turn grey.
export function drawEnemy(ctx, x, y, h, type, size, o = {}) {
  const t = o.t || 0, passive = o.passive;
  ctx.save(); ctx.translate(x, y); ctx.rotate(h); ctx.scale(size / 2, size / 2); ctx.lineWidth = 1.5 / size;
  if (type === 'platform') {
    // Sentry: a turret ball between two launcher pods; the whole thing turns to aim.
    ctx.fillStyle = passive ? '#6b778a' : '#5a3128'; ctx.fill(SH.sentry.hull); ctx.strokeStyle = '#e6b422'; ctx.stroke(SH.sentry.hull);
    ctx.fillStyle = passive ? '#9aa6b8' : '#a0533c'; ctx.fill(SH.sentry.top);
    const on = Math.sin(t * 6) > 0 && !passive;
    if (!o.lite && on) { ctx.shadowColor = '#ff3b3b'; ctx.shadowBlur = 18; }
    ctx.fillStyle = on ? '#ff3b3b' : '#5a1a1a'; ctx.beginPath(); ctx.arc(0, 0, 0.12, 0, Math.PI * 2); ctx.fill();
    ctx.restore(); return;
  }
  const key = type === 'cruiser' ? 'dreadnought' : type === 'pod' ? 'shuttle_iw' : SH[type] ? type : 'frigate';
  const fl = 0.22 + 0.08 * Math.sin(t * 35 + x);
  if (!passive) flames(ctx, NOZZLES[key], fl, key === 'dreadnought' ? 0.02 : 0.045, 'rgba(255, 140, 70, 0.85)', '#ff6b4a', o.lite);
  if (key === 'dreadnought') {
    hullDraw(ctx, SH[key], passive ? '#6b778a' : '#4a2b31', passive ? '#8d98aa' : '#7a3b40', passive ? '#9aa6b8' : '#b8433a');
    const blink = Math.sin(t * 3) > 0.3; // running lights
    ctx.fillStyle = blink ? '#ff4d4d' : '#5a1a1a';
    for (const [lx, ly] of [[0.9, 0], [-0.9, 0.17], [-0.9, -0.17]]) { ctx.beginPath(); ctx.arc(lx, ly, 0.03, 0, Math.PI * 2); ctx.fill(); }
  } else {
    hullDraw(ctx, SH[key], passive ? '#8797ad' : '#7a3329', passive ? '#c9d4e3' : '#b8533f', passive ? '#e6edf7' : '#ff8a3d');
  }
  ctx.restore();
  if (passive) { // white flag ring
    ctx.strokeStyle = 'rgba(230,237,247,0.6)'; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.arc(x, y, size * 0.75, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
}

// ----------------------------------------------------------------- friendlies
// Accord ships in white and blue; fringe (civilian) ships in worn tan. Damaged ships darken.
export function drawFriendly(ctx, x, y, h, type, size, o = {}) {
  const sh = SH[type]; if (!sh) return;
  const fringe = o.side === 'fringe', t = o.t || 0;
  ctx.save(); ctx.translate(x, y); ctx.rotate(h); ctx.scale(size / 2, size / 2); ctx.lineWidth = 1.5 / size;
  if (o.moving) flames(ctx, [[-0.98, 0.08], [-0.98, -0.08]], 0.16 + 0.05 * Math.sin(t * 30 + x), 0.04, fringe ? 'rgba(255, 190, 120, 0.8)' : 'rgba(120, 210, 255, 0.85)', fringe ? '#ffb070' : '#5cc8ff', o.lite);
  hullDraw(ctx, sh, fringe ? '#8a7a62' : '#9fb0c4', fringe ? '#c9b48e' : '#e6eef7', fringe ? '#e0b070' : '#5cc8ff');
  ctx.restore();
}

// A shuttle crossing over: Kesh's in Ironwake rust, Ven's in Accord white.
export function drawShuttle(ctx, x, y, h, kind, size, o = {}) {
  const ac = kind === 'ac', key = ac ? 'shuttle_ac' : 'shuttle_iw', sh = SH[key]; if (!sh) return;
  ctx.save(); ctx.translate(x, y); ctx.rotate(h); ctx.scale(size / 2, size / 2); ctx.lineWidth = 1.5 / size;
  flames(ctx, NOZZLES[key], 0.2 + 0.06 * Math.sin((o.t || 0) * 30 + x), 0.05, ac ? 'rgba(120, 210, 255, 0.85)' : 'rgba(255, 140, 70, 0.85)', ac ? '#5cc8ff' : '#ff6b4a', o.lite);
  if (ac) hullDraw(ctx, sh, '#9fb0c4', '#e6eef7', '#5cc8ff'); else hullDraw(ctx, sh, '#7a3329', '#b8533f', '#ff8a3d');
  ctx.restore();
}

// ------------------------------------------------------------------- relay
// Accord relay: a ring on four spokes around a central hub (evenodd keeps the gaps in the ring open).
export function drawRelay(ctx, x, y, r, o = {}) {
  const t = o.t || 0, k = o.model === 'bastion' ? r * 1.07 : r * 1.7; // Bastion's arm tips sit at the docking edge
  ctx.save(); ctx.translate(x, y); ctx.rotate(-Math.PI / 2); ctx.scale(k, k); ctx.lineWidth = 1.5 / k;
  const sh = SH[o.model === 'bastion' ? 'bastion' : 'relay']; // Bastion Station: a starbase with four docking arms
  ctx.fillStyle = '#8a97a8'; ctx.fill(sh.hull, 'evenodd');
  ctx.fillStyle = '#dfe8f2'; ctx.fill(sh.top);
  ctx.restore();
  // status light on the core: green when docking is open
  const lights = Math.sin(t * 2.5) > 0;
  ctx.fillStyle = o.dockOpen ? '#3ddc97' : lights ? '#ff5a5f' : '#4a1a1c';
  ctx.beginPath(); ctx.arc(x, y, Math.max(2, r * 0.12), 0, Math.PI * 2); ctx.fill();
}

// ------------------------------------------------------------------ debris
// Shapes are generated once per rock id and cached: tumbling asteroids.
const ROCKS = new Map();
function rockShape(d) {
  let k = ROCKS.get(d.id);
  if (k) return k;
  let seed = 0; for (const ch of String(d.id)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const wreck = false; // asteroids only (the wreckage pieces were retired)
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

// ---- explosions and jumps (2D: phones, and the main screen when it has no 3D layer)
const ease3 = (t) => 1 - (1 - t) ** 3;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
function rnd(seed, i) { const v = Math.sin(seed * 91.7 + i * 12.9898) * 43758.5453; return v - Math.floor(v); }

// A ship blowing apart. R: the ship's radius in pixels. age: 0 (now) to 1 (gone). o.small: a torpedo hit or a
// secondary blast (no debris, short smoke). o.lite: phones, no gradients.
export function drawExplosion(ctx, x, y, R, age, seed = 1, o = {}) {
  if (age < 0 || age > 1) return;
  const lite = !!o.lite, small = !!o.small;
  ctx.save(); ctx.translate(x, y);
  // smoke: dark puffs that swell and linger after the fire is gone
  if (!small) for (let i = 0; i < 6; i++) {
    const a = rnd(seed, i) * Math.PI * 2, d = R * (0.2 + 0.6 * rnd(seed, i + 10)) * (0.4 + age);
    const r = R * (0.4 + 1.1 * age) * (0.7 + 0.5 * rnd(seed, i + 20)), al = 0.5 * Math.sin(Math.PI * clamp01(age * 1.1)) * (0.6 + 0.4 * rnd(seed, i + 30));
    const px = Math.cos(a) * d, py = Math.sin(a) * d;
    if (lite) { ctx.fillStyle = `rgba(55,52,58,${al * 0.7})`; }
    else { const g = ctx.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, `rgba(70,64,70,${al})`); g.addColorStop(1, 'rgba(40,38,44,0)'); ctx.fillStyle = g; }
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalCompositeOperation = 'lighter';
  // shockwave: a thin bright ring racing outward
  const sw = clamp01(age / (small ? 0.35 : 0.55));
  if (sw < 1) {
    ctx.strokeStyle = `rgba(255,214,160,${0.75 * (1 - sw)})`; ctx.lineWidth = Math.max(1, R * (small ? 0.08 : 0.14) * (1 - sw));
    ctx.beginPath(); ctx.arc(0, 0, R * (0.3 + (small ? 1.6 : 3.4) * ease3(sw)), 0, Math.PI * 2); ctx.stroke();
  }
  // fireballs: overlapping blooms that go white-hot to orange to deep red, then fade
  const n = small ? 3 : 7;
  for (let i = 0; i < n; i++) {
    const life = clamp01(1 - age / (0.45 + 0.35 * rnd(seed, i + 50)));
    if (life <= 0) continue;
    const a = rnd(seed, i) * Math.PI * 2 + 1.3, off = (i ? R * 0.5 * rnd(seed, i + 30) * (0.3 + age) : 0);
    const r = R * (0.3 + 0.5 * rnd(seed, i + 40)) * (0.6 + 1.3 * Math.sqrt(age)) * (small ? 0.8 : 1);
    const px = Math.cos(a) * off, py = Math.sin(a) * off, hot = clamp01(1 - age * 2.2);
    if (lite) { ctx.fillStyle = `rgba(255,${Math.round(110 + 120 * hot)},${Math.round(40 + 120 * hot)},${0.8 * life})`; }
    else {
      const g = ctx.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(255,${Math.round(200 + 50 * hot)},${Math.round(120 + 110 * hot)},${life})`);
      g.addColorStop(0.45, `rgba(255,${Math.round(110 + 60 * hot)},40,${0.8 * life})`);
      g.addColorStop(1, 'rgba(140,25,10,0)');
      ctx.fillStyle = g;
    }
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
  }
  // sparks: thin streaks thrown out fast
  const sp = clamp01(age / 0.55);
  if (sp < 1) for (let i = 0; i < (small ? 6 : 14); i++) {
    const a = rnd(seed, i + 60) * Math.PI * 2, d = R * (0.4 + (small ? 1.6 : 3.2) * rnd(seed, i + 70)) * ease3(sp), L = R * 0.35 * (1 - sp);
    ctx.strokeStyle = `rgba(255,225,150,${1 - sp})`; ctx.lineWidth = lite ? 1 : 1.5;
    ctx.beginPath(); ctx.moveTo(Math.cos(a) * d, Math.sin(a) * d); ctx.lineTo(Math.cos(a) * (d - L), Math.sin(a) * (d - L)); ctx.stroke();
  }
  // the flash: a white-hot core in the first instant
  const fl = clamp01(age / 0.14);
  if (fl < 1) { ctx.fillStyle = `rgba(255,250,235,${1 - fl})`; ctx.beginPath(); ctx.arc(0, 0, R * (0.5 + (small ? 0.8 : 1.6) * fl), 0, Math.PI * 2); ctx.fill(); }
  ctx.globalCompositeOperation = 'source-over';
  // debris: hull chunks tumbling outward, glowing hot at first
  if (!small) for (let i = 0; i < 9; i++) {
    const a = rnd(seed, i + 80) * Math.PI * 2, d = R * (0.3 + 2.4 * rnd(seed, i + 90)) * ease3(age), sz = R * (0.08 + 0.12 * rnd(seed, i + 100));
    const fade = clamp01(1.25 - age * 1.25), heat = clamp01(1 - age * 2.5);
    ctx.save(); ctx.translate(Math.cos(a) * d, Math.sin(a) * d); ctx.rotate(age * 9 * (rnd(seed, i + 110) - 0.5));
    ctx.fillStyle = `rgba(${Math.round(70 + 185 * heat)},${Math.round(62 + 90 * heat)},${Math.round(60 + 20 * heat)},${fade})`;
    ctx.fillRect(-sz, -sz * 0.6, sz * 2, sz * 1.2); ctx.restore();
  }
  ctx.restore();
}

// Jump drive. out: a streak of light flung ahead of the ship as it leaves. in (out=false): a streak that
// collapses into the arrival point. R: ship radius in pixels, h: heading, age 0..1.
export function drawJump(ctx, x, y, h, R, age, out = true, lite = false) {
  if (age < 0 || age > 1) return;
  ctx.save(); ctx.translate(x, y); ctx.rotate(h); ctx.globalCompositeOperation = 'lighter';
  const L = R * 16;
  // the streak: a long thin line of light along the heading
  const st = out ? clamp01(age / 0.5) : clamp01(age / 0.4);
  if (st < 1) {
    const a = 1 - st, x0 = out ? 0 : -L * (1 - ease3(st)), x1 = out ? L * ease3(Math.min(1, st * 2.5)) : 0;
    const w = R * 0.35 * a + 1;
    if (lite) ctx.strokeStyle = `rgba(170,215,255,${a})`;
    else { const g = ctx.createLinearGradient(x0, 0, x1, 0); g.addColorStop(out ? 0 : 1, `rgba(255,255,255,${a})`); g.addColorStop(out ? 1 : 0, 'rgba(90,170,255,0)'); ctx.strokeStyle = g; }
    ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x1, 0); ctx.stroke(); ctx.lineCap = 'butt';
  }
  // the flash where the ship was (or arrives) and a ring of blue light
  const peak = out ? 0.05 : 0.38, fl = clamp01(1 - Math.abs(age - peak) / 0.3);
  if (fl > 0) {
    if (lite) ctx.fillStyle = `rgba(200,230,255,${fl})`;
    else { const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 1.8); g.addColorStop(0, `rgba(255,255,255,${fl})`); g.addColorStop(0.35, `rgba(150,205,255,${0.8 * fl})`); g.addColorStop(1, 'rgba(60,130,255,0)'); ctx.fillStyle = g; }
    ctx.beginPath(); ctx.arc(0, 0, R * 1.8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `rgba(200,230,255,${0.7 * fl})`; ctx.lineWidth = 1.5; // a thin flare line across the flash
    ctx.beginPath(); ctx.moveTo(0, -R * 3 * fl); ctx.lineTo(0, R * 3 * fl); ctx.stroke();
  }
  const rg = clamp01((age - (out ? 0 : 0.35)) / 0.6);
  if (rg > 0 && rg < 1) { ctx.strokeStyle = `rgba(120,190,255,${0.7 * (1 - rg)})`; ctx.lineWidth = Math.max(1, R * 0.12 * (1 - rg)); ctx.beginPath(); ctx.arc(0, 0, R * (0.6 + 2.8 * ease3(rg)), 0, Math.PI * 2); ctx.stroke(); }
  ctx.restore();
}
