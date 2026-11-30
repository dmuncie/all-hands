// Canvas drawing shared by the TV and the phone screens.

const STARS = (() => {
  let seed = 7;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: 260 }, () => ({ x: r() * 2400, y: r() * 2400, s: r() * 1.6 + 0.3, b: r() * 0.6 + 0.2 }));
})();

export function fitCanvas(c, maxDpr = 2) {
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, W: c.clientWidth, H: c.clientHeight };
}

function stars(ctx, W, H, cx, cy, scale, par = 0.3) {
  const T = 2400;
  ctx.fillStyle = '#cfe3ff';
  for (const st of STARS) {
    let x = ((st.x - cx * par) % T + T) % T, y = ((st.y - cy * par) % T + T) % T;
    for (let ox = 0; ox < W + T; ox += T) for (let oy = 0; oy < H + T; oy += T) {
      const px = x + ox - T / 2, py = y + oy - T / 2;
      if (px < 0 || py < 0 || px > W || py > H) continue;
      ctx.globalAlpha = st.b; ctx.fillRect(px, py, st.s, st.s);
    }
  }
  ctx.globalAlpha = 1;
}

function shipShape(ctx, x, y, h, size, color, glow) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(h);
  if (glow && !LITE) { ctx.shadowColor = color; ctx.shadowBlur = 14; }
  ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(size, 0); ctx.lineTo(-size * 0.7, size * 0.6); ctx.lineTo(-size * 0.35, 0); ctx.lineTo(-size * 0.7, -size * 0.6); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function enemyShape(ctx, x, y, e, sc) {
  const col = e.passive ? '#c9d4e3' : '#ff6b6b';
  if (e.type === 'platform') {
    ctx.save(); ctx.translate(x, y); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath();
    for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; ctx.lineTo(Math.cos(a) * 12, Math.sin(a) * 12); }
    ctx.closePath(); ctx.stroke(); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill(); ctx.restore(); ctx.lineWidth = 1;
    return;
  }
  const size = e.type === 'cruiser' ? 26 : e.type === 'interceptor' ? 10 : 13;
  shipShape(ctx, x, y, e.h, size, col, !e.passive);
}

// view: snapshot-like object with ship, enemies, torps, fx (world coordinates)
// opt: { scale, labels, torpRange, ranges:[{r,color,label}], arc, blipsOnly, grid }
let LITE = false; // phones: skip glow effects, which are very slow on older devices
export function drawTactical(ctx, W, H, v, opt) {
  LITE = !!opt.lite;
  const sc = opt.scale, cx = W / 2, cy = H / 2, ship = v.ship;
  const P = (o) => [cx + (o.x - ship.x) * sc, cy + (o.y - ship.y) * sc];
  ctx.clearRect(0, 0, W, H);
  stars(ctx, W, H, ship.x * sc, ship.y * sc, sc, 1);
  // Place text labels so they don't sit on top of each other: slide down until there's room.
  const placed = [];
  const label = (text, x, y, color, font = '13px Chakra Petch, sans-serif') => {
    ctx.font = font; const w = ctx.measureText(text).width, h = 14;
    let yy = y;
    for (let i = 0; i < 6 && placed.some((r) => x < r.x + r.w && x + w > r.x && yy - h < r.y && yy > r.y - r.h); i++) yy += h + 1;
    placed.push({ x, y: yy, w, h }); ctx.fillStyle = color; ctx.fillText(text, x, yy);
  };

  if (opt.grid) {
    ctx.strokeStyle = 'rgba(92,200,255,0.07)'; ctx.lineWidth = 1;
    for (let r = 200; r < 3000; r += 200) { ctx.beginPath(); ctx.arc(cx, cy, r * sc, 0, Math.PI * 2); ctx.stroke(); }
  }
  for (const rg of opt.ranges || []) {
    ctx.strokeStyle = rg.color; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.arc(cx, cy, rg.r * sc, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    if (rg.label) { ctx.fillStyle = rg.color; ctx.font = '12px Chakra Petch, sans-serif'; ctx.fillText(rg.label, cx + 6, cy - rg.r * sc - 4); }
  }
  if (opt.arc) {
    ctx.fillStyle = 'rgba(255,107,107,0.08)'; ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, opt.arc * sc, ship.h - Math.PI / 4, ship.h + Math.PI / 4); ctx.closePath(); ctx.fill();
  }
  for (const f of v.fx || []) {
    if (f.k === 'beam') {
      ctx.strokeStyle = '#ff8f8f'; ctx.lineWidth = 3; if (!LITE) { ctx.shadowColor = '#ff6b6b'; ctx.shadowBlur = 12; }
      ctx.beginPath(); ctx.moveTo(...P({ x: f.x1, y: f.y1 })); ctx.lineTo(...P({ x: f.x2, y: f.y2 })); ctx.stroke(); ctx.shadowBlur = 0; ctx.lineWidth = 1;
    } else if (f.k === 'ebeam') {
      ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 3; if (!LITE) { ctx.shadowColor = '#ffb347'; ctx.shadowBlur = 12; }
      ctx.beginPath(); ctx.moveTo(...P({ x: f.x1, y: f.y1 })); ctx.lineTo(...P({ x: f.x2, y: f.y2 })); ctx.stroke(); ctx.shadowBlur = 0; ctx.lineWidth = 1;
    } else if (f.k === 'boom') {
      const [x, y] = P(f); ctx.fillStyle = 'rgba(255,179,71,0.55)'; ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2); ctx.fill();
    }
  }
  for (const p of v.torps || []) {
    if (opt.torpRange != null && p.o === 'e' && Math.hypot(p.x - ship.x, p.y - ship.y) > opt.torpRange) continue;
    const [x, y] = P(p); ctx.fillStyle = p.o === 'e' ? '#ffb347' : '#5cc8ff';
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    if (opt.labels && p.o === 'e') {
      const eta = Math.hypot(p.x - ship.x, p.y - ship.y) / ((v.k && v.k.torpSpeed) || 75);
      ctx.font = '12px Chakra Petch, sans-serif'; ctx.fillText(eta.toFixed(0) + 's', x + 7, y - 6);
    }
  }
  // debris and the relay: everyone sees these, Helm needs them most
  ctx.fillStyle = '#3a4558'; ctx.strokeStyle = '#56637a';
  for (const d of v.debris || []) {
    const [x, y] = P(d), r = Math.max(3, d.r * sc);
    if (x < -r || y < -r || x > W + r || y > H + r) continue;
    ctx.beginPath();
    for (let k = 0; k < 7; k++) { const a = (k / 7) * Math.PI * 2, rr = r * (0.75 + 0.25 * Math.sin(k * 2.3 + d.r)); ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  if (v.relay) {
    const [x, y] = P(v.relay), r = Math.max(8, v.relay.r * sc);
    ctx.strokeStyle = '#9fd8ff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - r * 1.6, y); ctx.lineTo(x + r * 1.6, y); ctx.moveTo(x, y - r * 1.6); ctx.lineTo(x, y + r * 1.6); ctx.stroke(); ctx.lineWidth = 1;
    if (v.dock && v.dock.allowed) { ctx.strokeStyle = 'rgba(61,220,151,0.6)'; ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.arc(x, y, (v.relay.r + 55) * sc, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    label(v.relay.name + (v.relay.lifeSigns ? ` · ${v.relay.lifeSigns} aboard` : ''), x + r + 8, y - r - 4, '#cfe8ff');
  }
  for (const e of v.enemies || []) {
    const [x, y] = P(e);
    if (opt.blipsOnly) { ctx.fillStyle = '#c9d4e3'; ctx.beginPath(); ctx.arc(x, y, e.type === 'cruiser' ? 10 : 6, 0, Math.PI * 2); ctx.fill(); continue; }
    enemyShape(ctx, x, y, e, sc);
    if (e.arming && opt.labels) { ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 2; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1; }
    if (opt.labels) {
      label(e.passive ? `${e.scanned ? e.name : 'Contact'} (surrendering)` : e.scanned ? `${e.name} [${e.freq}]` : 'Unknown', x + 16, y - 10, '#e6edf7');
      if (!opt.compact) { ctx.fillStyle = '#8797ad'; ctx.fillText(`S${e.shield} H${e.hull}`, x + 16, y + 6); }
    }
  }
  shipShape(ctx, cx, cy, ship.h, 16, '#5cc8ff', true);
  if (ship.evading) { ctx.strokeStyle = '#5cc8ff'; ctx.beginPath(); ctx.arc(cx, cy, 26, 0, Math.PI * 2); ctx.stroke(); }
}

// A first-person style "out the window" view for the TV.
export function drawForward(ctx, W, H, v, t) {
  ctx.clearRect(0, 0, W, H);
  const ship = v.ship, fov = Math.PI / 2.4;
  // streaking stars give a sense of speed
  ctx.fillStyle = '#cfe3ff';
  for (let i = 0; i < STARS.length; i++) {
    const st = STARS[i];
    const z = ((st.y / 2400) - (t * (0.04 + ship.v / 900)) % 1 + 1) % 1;
    const px = W / 2 + ((st.x / 2400) - 0.5) * W / (z + 0.08) * 0.35 - ship.turn * 40 * (1 - z);
    const py = H / 2 + ((st.b - 0.5) * 2) * H / (z + 0.08) * 0.2;
    if (px < 0 || px > W || py < 0 || py > H) continue;
    ctx.globalAlpha = 1 - z; ctx.fillRect(px, py, (1 - z) * 2.5, (1 - z) * 2.5);
  }
  ctx.globalAlpha = 1;
  for (const e of v.enemies || []) {
    let d = Math.atan2(e.y - ship.y, e.x - ship.x) - ship.h;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) > fov / 2) continue;
    const r = Math.hypot(e.x - ship.x, e.y - ship.y), size = Math.max(10, 9000 / Math.max(r, 60));
    const x = W / 2 + (d / (fov / 2)) * W / 2, y = H / 2 + Math.sin(t * 1.3 + r) * 12;
    ctx.save(); ctx.translate(x, y); ctx.shadowColor = '#ff6b6b'; ctx.shadowBlur = 20; ctx.fillStyle = '#ff6b6b';
    ctx.beginPath(); ctx.moveTo(0, -size * 0.3); ctx.lineTo(size, 0); ctx.lineTo(0, size * 0.3); ctx.lineTo(-size, 0); ctx.closePath(); ctx.fill(); ctx.restore();
  }
  for (const f of v.fx || []) if (f.k === 'beam') {
    ctx.strokeStyle = '#ff8f8f'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(W * 0.3, H); ctx.lineTo(W / 2, H / 2); ctx.moveTo(W * 0.7, H); ctx.lineTo(W / 2, H / 2); ctx.stroke(); ctx.lineWidth = 1;
  }
  ctx.strokeStyle = 'rgba(92,200,255,0.35)'; ctx.beginPath(); ctx.moveTo(W / 2 - 20, H / 2); ctx.lineTo(W / 2 + 20, H / 2); ctx.moveTo(W / 2, H / 2 - 20); ctx.lineTo(W / 2, H / 2 + 20); ctx.stroke();
}

// Smooth 10Hz snapshots into 60fps by blending positions of things that exist in both.
export function blend(prev, next, a) {
  if (!prev) return next;
  const lerp = (x, y) => x + (y - x) * a;
  const lerpA = (x, y) => { let d = y - x; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return x + d * a; };
  const byId = (arr) => new Map((arr || []).map((o) => [o.id, o]));
  const pe = byId(prev.enemies), pt = byId(prev.torps);
  return {
    ...next,
    ship: { ...next.ship, x: lerp(prev.ship.x, next.ship.x), y: lerp(prev.ship.y, next.ship.y), h: lerpA(prev.ship.h, next.ship.h) },
    enemies: next.enemies.map((e) => { const p = pe.get(e.id); return p ? { ...e, x: lerp(p.x, e.x), y: lerp(p.y, e.y), h: lerpA(p.h, e.h) } : e; }),
    torps: next.torps.map((o) => { const p = pt.get(o.id); return p ? { ...o, x: lerp(p.x, o.x), y: lerp(p.y, o.y) } : o; }),
  };
}
