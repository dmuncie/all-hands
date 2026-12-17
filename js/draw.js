// Canvas drawing shared by the main screen and the phone screens.
import { torpEta } from './sim.js';
import { drawPlayer, drawEnemy, drawFriendly, drawRelay, drawDebris, drawBoom, drawShieldHit, drawExplosion, drawJump, drawShuttle } from './sprites.js';

// Effects run on this screen's own clock from the moment it first sees them (by id), so they animate smoothly
// on phones too, whose snapshots don't carry the sim's timers. wait: a delayed start (chain explosions).
const fxSeen = new Map();
function fxAge(f, now) {
  if (f.id == null || !f.d) return null;
  let t0 = fxSeen.get(f.id);
  if (t0 == null) {
    t0 = now; fxSeen.set(f.id, t0);
    if (fxSeen.size > 300) for (const [k, v] of fxSeen) if (now - v > 20) fxSeen.delete(k);
  }
  const age = (now - t0 - (f.wait || 0)) / f.d;
  return age < 0 || age > 1 ? null : age;
}
// on-screen size of each ship type on the 2D views (matches the sprite sizes below)
const PX2D = { destroyer: 36, frigate: 28, cruiser: 70, platform: 30, corvette: 30, gunboat: 38, freighter: 32, flagship: 74, player: 48 };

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

// Background stars only, for when the 3D layer draws the objects (see view3d.js).
export function drawStars(ctx, W, H, ship, sc) { ctx.clearRect(0, 0, W, H); stars(ctx, W, H, ship.x * sc, ship.y * sc, sc, 1); }

// view: snapshot-like object with ship, enemies, torps, fx (world coordinates)
// opt.three: the 3D layer draws ships, relay and debris; this only draws the overlays
// opt: { scale, labels, torpRange, ranges:[{r,color,label}], arc, blipsOnly, grid }
let LITE = false; // phones: skip glow effects, which are very slow on older devices
export function drawTactical(ctx, W, H, v, opt) {
  LITE = !!opt.lite;
  const sc = opt.scale, cx = W / 2, cy = H / 2, ship = v.ship;
  const big = !LITE, now = performance.now() / 1000;                // animation clock (flicker, spin, blink)
  const simT = opt.simT != null ? opt.simT : null;                   // host passes the exact sim time for effects
  const fxFrac = (f) => (simT != null && f.until && f.d ? Math.max(0, Math.min(1, (f.until - simT) / f.d)) : 0.6);
  const P = (o) => [cx + (o.x - ship.x) * sc, cy + (o.y - ship.y) * sc];
  const D3 = !!opt.three;
  ctx.clearRect(0, 0, W, H);
  if (!D3) stars(ctx, W, H, ship.x * sc, ship.y * sc, sc, 1);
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
    }
  }
  if (v.shuttle) { // a shuttle crossing over (Kesh surrendering, Ven coming aboard)
    const [x, y] = P(v.shuttle), h = v.shuttle.h || 0;
    if (!D3) drawShuttle(ctx, x, y, h, v.shuttle.kind, big ? 30 : 24, { t: now, lite: LITE });
    if (opt.labels) { ctx.font = '13px Chakra Petch, sans-serif'; ctx.fillStyle = '#ffc9a0'; ctx.fillText(v.shuttle.label || "Kesh's shuttle", x + 10, y - 8); }
  }
  for (const p of v.torps || []) {
    if (opt.hideEnemyTorps && p.o === 'e') continue;
    if (opt.torpRange != null && p.o === 'e' && Math.hypot(p.x - ship.x, p.y - ship.y) > opt.torpRange) continue;
    const [x, y] = P(p); ctx.fillStyle = p.o === 'e' ? '#ffb347' : '#5cc8ff';
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    if (opt.labels && p.o === 'e') {
      // Same count as Science's strip: 3, 2, then 1 when Helm should hit Evade. "miss" when it can't reach us.
      const k = v.k || {}, eta = torpEta(ship, p, k.torpSpeed || 75, k.hitR || 28), left = eta == null ? null : eta - (k.evade || 1.2);
      ctx.font = '12px Chakra Petch, sans-serif'; ctx.fillText(left == null ? 'miss' : left <= 0 ? 'NOW' : String(Math.ceil(left) + 1), x + 7, y - 6);
    }
  }
  // debris and the relay: everyone sees these, Helm needs them most
  if (!D3) for (const d of v.debris || []) {
    const [x, y] = P(d), r = Math.max(3, d.r * sc);
    if (x < -r * 1.3 || y < -r * 1.3 || x > W + r * 1.3 || y > H + r * 1.3) continue;
    drawDebris(ctx, x, y, d, r, now);
  }
  if (v.relay) {
    const [x, y] = P(v.relay), r = Math.max(big ? 18 : 10, v.relay.r * sc);
    if (!D3) drawRelay(ctx, x, y, r, { t: now, model: v.relay.model, dockOpen: v.dock && v.dock.allowed });
    if (v.dock && v.dock.allowed) { ctx.strokeStyle = 'rgba(61,220,151,0.6)'; ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.arc(x, y, (v.relay.r + 55) * sc, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    label(v.relay.name + (v.relay.lifeSigns ? ` · ${v.relay.lifeSigns} aboard` : ''), x + r + 8, y - r - 4, '#cfe8ff');
  }
  // search sites: a pulsing ring until Science scans them, then a small tick
  for (const st of v.sites || []) {
    const [x, y] = P(st), r = Math.max(big ? 14 : 9, 30 * sc);
    if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue;
    ctx.strokeStyle = st.scanned ? 'rgba(61,220,151,0.55)' : `rgba(159,220,255,${0.45 + 0.3 * Math.sin(now * 3)})`;
    ctx.setLineDash(st.scanned ? [] : [3, 4]); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    if (!st.scanned && st.scanProg > 0) { ctx.strokeStyle = '#9fdcff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, r + 3, -Math.PI / 2, -Math.PI / 2 + st.scanProg * Math.PI * 2); ctx.stroke(); }
    label(st.name + (st.scanned ? ' ✓' : ''), x + r + 6, y - r, st.scanned ? '#7fe0b4' : '#9fdcff');
  }
  // friendly ships: drawn on every screen with their names (they aren't secret)
  for (const fr of v.friendlies || []) {
    if (fr.dead) continue;
    const [x, y] = P(fr), size = { corvette: 30, gunboat: 38, freighter: 32, flagship: 74 }[fr.type] * (big ? 1.3 : 0.8) * (D3 ? 0.88 : 1);
    if (opt.blipsOnly) { ctx.fillStyle = fr.side === 'fringe' ? '#e0c08a' : '#7fcfff'; ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill(); }
    else if (!D3) drawFriendly(ctx, x, y, fr.h, fr.type, size, { t: now, lite: LITE, side: fr.side, moving: fr.v > 2 });
    if (opt.labels || opt.friendLabels) {
      label(fr.name, x + size * 0.6 + 4, y - 8, fr.side === 'fringe' ? '#f0d2a0' : '#9fdcff');
      if (!opt.compact) { ctx.fillStyle = '#8797ad'; ctx.fillText(`Hull ${Math.round((fr.hull / fr.maxHull) * 100)}%${fr.scanned && fr.cargo ? ' · scanned' : ''}`, x + size * 0.6 + 4, y + 8); }
    }
  }
  for (const e of v.enemies || []) {
    const [x, y] = P(e);
    if (e.type === 'pod') { // boarding shuttle: small, fast, red-orange; Tactical can lock and beam it
      if (!D3) drawEnemy(ctx, x, y, e.h || 0, 'pod', big ? 26 : 20, { t: now, lite: LITE });
      if (opt.labels && !opt.blipsOnly) label('Boarding shuttle', x + 12, y - 8, '#ffb08a');
      continue;
    }
    if (opt.blipsOnly) { // Helm: an unknown contact is a '?' ring until Science scans it, then a small red hull with its class
      const known = e.scanned || e.rescan;
      if (known) {
        drawEnemy(ctx, x, y, e.h || 0, e.type, e.type === 'cruiser' ? 48 : e.type === 'destroyer' ? 32 : 26, { t: now, lite: true });
        const nm = SHORT[e.type] || 'Contact', right = x < W * 0.62; // keep the name on screen
        ctx.font = '13px Chakra Petch, sans-serif';
        label(nm, right ? x + 16 : x - 16 - ctx.measureText(nm).width, y - 12, e.passive ? '#c9d4e3' : '#ff8a78');
      } else {
        ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, e.type === 'cruiser' ? 12 : 8, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#ffd27a'; ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', x, y + 0.5);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      }
      continue;
    }
    const size = { destroyer: 36, frigate: 28, cruiser: 70, platform: 30 }[e.type] * (big ? 1.3 : 0.8) * (D3 ? 0.88 : 1); // the traced hulls are slim, so phones draw them a bit larger; rings and labels match the 3D models
    if (!D3) {
      // jump drive: stretched along its heading and glowing blue as it spools up (leaving) or snaps in (arriving)
      const jp = e.jumping || 0, ap = e.arrive == null ? 1 : e.arrive;
      if (jp > 0 || ap < 1) {
        const k = jp > 0 ? jp * jp : (1 - ap) ** 2;
        ctx.save(); ctx.translate(x, y);
        if (!LITE) { const g = ctx.createRadialGradient(0, 0, 0, 0, 0, size * (0.6 + k)); g.addColorStop(0, `rgba(160,210,255,${0.6 * Math.max(jp, 1 - ap)})`); g.addColorStop(1, 'rgba(60,130,255,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, size * (0.6 + k), 0, Math.PI * 2); ctx.fill(); }
        ctx.rotate(e.h); ctx.scale(1 + 0.8 * k, 1 - 0.1 * k); ctx.rotate(-e.h); ctx.globalAlpha = ap < 1 ? Math.max(0.15, ap) : 1;
        drawEnemy(ctx, 0, 0, e.h, e.type, size, { t: now, lite: LITE, passive: e.passive }); ctx.restore();
      } else drawEnemy(ctx, x, y, e.h, e.type, size, { t: now, lite: LITE, passive: e.passive });
    }
    if (e.arming && opt.labels) { ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 2; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.arc(x, y, size * 0.85, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1; }
    if (opt.labels) {
      label(e.status ? `${e.scanned || e.rescan ? e.name : 'Contact'} (${e.status})` : e.scanned ? `${e.name} [${e.freq}]` : e.rescan ? `${e.name} [?]` : 'Unknown', x + size * 0.6 + 4, y - 8, '#e6edf7');
      if (!opt.compact) { ctx.fillStyle = '#8797ad'; ctx.fillText(`S${e.shield} H${e.hull}`, x + size * 0.6 + 4, y + 8); }
    }
  }
  if (opt.edge) edgeArrows(ctx, W, H, cx, cy, P, v, Array.isArray(opt.edge) ? opt.edge : [], now, { phone: !Array.isArray(opt.edge), blips: opt.blipsOnly });
  const me = big ? 48 : 30;
  if (!D3 && !ship.gone) {
    const jp = ship.jumping || 0, ap = ship.arrive == null ? 1 : ship.arrive, k = jp > 0 ? jp * jp : (1 - ap) ** 2;
    if (k > 0.001) { // jump drive: stretched along the heading with a blue glow
      ctx.save(); ctx.translate(cx, cy);
      if (!LITE) { const g = ctx.createRadialGradient(0, 0, 0, 0, 0, me * (0.6 + k)); g.addColorStop(0, `rgba(160,210,255,${0.6 * Math.max(jp, 1 - ap)})`); g.addColorStop(1, 'rgba(60,130,255,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, me * (0.6 + k), 0, Math.PI * 2); ctx.fill(); }
      ctx.rotate(ship.h); ctx.scale(1 + 0.8 * k, 1 - 0.1 * k); ctx.rotate(-ship.h);
      drawPlayer(ctx, 0, 0, ship.h, me, { t: now, thrust: 1, lite: LITE }); ctx.restore();
    } else drawPlayer(ctx, cx, cy, ship.h, me, { t: now, thrust: ship.throttle != null ? ship.throttle : ship.v / 70, lite: LITE });
  }
  if (ship.evading) { ctx.strokeStyle = 'rgba(92,200,255,0.8)'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.arc(cx, cy, me * 0.9, now * 4, now * 4 + Math.PI * 1.6); ctx.stroke(); ctx.setLineDash([]); }
  // effects on top: explosions and shield hits
  for (const f of v.fx || []) {
    if (f.k === 'boom') { // ships blowing up and torpedo hits; with the 3D layer on, it draws these itself
      if (D3) continue;
      const age = fxAge(f, now); if (age == null) continue;
      const [x, y] = P(f), shipR = (PX2D[f.type] || 30) * (big ? 1.3 : 0.8) * 0.5;
      const R = f.small ? (f.r ? PX2D.cruiser * (big ? 1.3 : 0.8) * 0.22 : (big ? 11 : 8)) : shipR;
      drawExplosion(ctx, x, y, R, age, (f.id || 1) * 1.7, { small: !!f.small || !f.type, lite: LITE });
    }
    else if (f.k === 'shield') drawShieldHit(ctx, cx, cy, ship.h, me, f.side, fxFrac(f));
    else if (f.k === 'jumpout' || f.k === 'jumpin') { // jump drive: a streak of light leaving, or collapsing into an arrival
      if (D3) continue;
      const age = fxAge(f, now); if (age == null) continue;
      const [x, y] = P(f);
      drawJump(ctx, x, y, f.h || 0, (PX2D[f.type] || 30) * (big ? 1.3 : 0.8) * 0.5, age, f.k === 'jumpout', LITE);
    }
  }
}

// Arrows at the screen edge for ships and stations that are off screen: red for Ironwake, grey for
// surrendering ships, blue for the relay and friendlies. avoid: screen rects covered by panels, so the
// arrow slides inward until it's clear of them.
// Phones get shorter labels (class instead of full name). On Helm, a contact stays unknown until Science scans it.
const SHORT = { destroyer: 'Cruiser', frigate: 'Frigate', cruiser: 'Dreadnought', platform: 'Sentry' };
function edgeArrows(ctx, W, H, cx, cy, P, v, avoid, now, o = {}) {
  const items = [];
  if (v.relay) items.push({ o: v.relay, name: o.phone ? 'Relay' : v.relay.name, color: '#5cc8ff' });
  for (const f of v.friendlies || []) items.push({ o: f, name: f.name, color: '#5cc8ff' });
  for (const e of v.enemies || []) {
    const known = e.scanned || (o.blips && e.rescan);
    const nm = o.phone ? (known ? SHORT[e.type] || 'Contact' : 'Unknown') : e.scanned ? e.name : 'Unknown contact';
    items.push({ o: e, name: e.status ? `${nm} (${e.status})` : nm, color: o.blips && !known ? '#ffd27a' : e.passive ? '#c9d4e3' : '#ff6b5a', big: e.type === 'cruiser' && known });
  }
  const m = o.phone ? 14 : 26, top = o.phone ? 14 : 62, inRect = (x, y) => avoid.some((r) => x > r.x - 10 && x < r.x + r.w + 10 && y > r.y - 10 && y < r.y + r.h + 10);
  ctx.font = o.phone ? '11px Chakra Petch, sans-serif' : '13px Chakra Petch, sans-serif';
  const used = [];
  for (const it of items) {
    const [x, y] = P(it.o);
    if (x > 0 && x < W && y > 0 && y < H && !inRect(x, y)) continue; // visible, and not hidden behind a panel
    const dx = x - cx, dy = y - cy, a = Math.atan2(dy, dx);
    // where the line from the ship to the target crosses the inset screen edge
    const tx = dx > 0 ? (W - m - cx) / dx : dx < 0 ? (m - cx) / dx : Infinity;
    const ty = dy > 0 ? (H - m - cy) / dy : dy < 0 ? (top - cy) / dy : Infinity;
    const k = Math.min(tx, ty);
    let ax = cx + dx * k, ay = cy + dy * k;
    for (let i = 0; i < 120 && inRect(ax, ay); i++) { ax -= Math.cos(a) * 6; ay -= Math.sin(a) * 6; }
    const s = (it.big ? 15 : 11) * (o.phone ? 0.8 : 1), pulse = 0.75 + 0.25 * Math.sin(now * 4);
    ctx.save(); ctx.translate(ax, ay); ctx.rotate(a); ctx.globalAlpha = pulse;
    ctx.fillStyle = it.color; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(s, 0); ctx.lineTo(-s * 0.7, -s * 0.75); ctx.lineTo(-s * 0.3, 0); ctx.lineTo(-s * 0.7, s * 0.75); ctx.closePath(); ctx.stroke(); ctx.fill();
    ctx.restore();
    // name and distance, on the inner side of the arrow
    const d = Math.hypot(it.o.x - v.ship.x, it.o.y - v.ship.y), txt = `${it.name} ${d >= 1000 ? (d / 1000).toFixed(1) + 'k' : Math.round(d)} m`;
    const tw = ctx.measureText(txt).width;
    // Try spots around the arrow (inward first) and take the first that's on screen, clear of panels and other labels.
    const side = Math.abs(ax - m) < 1 || Math.abs(ax - (W - m)) < 1;
    const inward = side ? [ax < W / 2 ? ax + s + 6 : ax - s - 6 - tw, ay + 4] : [ax - tw / 2, ay < H / 2 ? ay + s + 14 : ay - s - 6];
    const spots = [inward, [ax + s + 6, ay + 4], [ax - s - 6 - tw, ay + 4], [ax - tw / 2, ay + s + 14], [ax - tw / 2, ay - s - 6]];
    const clear = ([x0, y0]) => x0 > 4 && x0 + tw < W - 4 && y0 - 13 > 0 && y0 + 5 < H
      && !avoid.some((r) => x0 - 4 < r.x + r.w && x0 + tw + 4 > r.x && y0 - 13 < r.y + r.h && y0 + 5 > r.y)
      && !used.some((u) => Math.abs(u.y - y0) < 19 && x0 < u.x + u.w + 6 && x0 + tw + 6 > u.x);
    let [lx, ly] = spots.find(clear) || inward;
    lx = Math.max(6, Math.min(W - tw - 6, lx));
    for (let i = 0; i < 6 && !clear([lx, ly]); i++) ly += ay > H / 2 ? -20 : 20;
    used.push({ x: lx, y: ly, w: tw });
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(lx - 4, ly - (o.phone ? 11 : 13), tw + 8, o.phone ? 15 : 18);
    ctx.fillStyle = it.color; ctx.fillText(txt, lx, ly);
  }
}

// A first-person style "out the window" view for the TV.
// part: 'stars' (background only) or 'overlay' (beams and crosshair only) when the 3D layer draws the objects.
// Forward stars: how far we've "travelled" through the starfield. Integrated each frame, so a speed change
// changes how fast the stars move, not where they are (t * speed jumped every star at once).
let starTravel = 0, starLastT = null, starTurn = 0;
export function drawForward(ctx, W, H, v, t, part) {
  ctx.clearRect(0, 0, W, H);
  const ship = v.ship, fov = Math.PI / 2.4;
  if (part !== 'overlay') {
  // streaking stars give a sense of speed
  const sdt = starLastT == null ? 0 : Math.min(0.1, Math.max(0, t - starLastT)); starLastT = t;
  starTravel = (starTravel + sdt * (0.04 + ship.v / 900)) % 1000;
  starTurn += ((ship.turn || 0) - starTurn) * (1 - Math.exp(-6 * sdt));
  ctx.fillStyle = '#cfe3ff';
  for (let i = 0; i < STARS.length; i++) {
    const st = STARS[i];
    const z = ((st.y / 2400) - starTravel % 1 + 1) % 1;
    const px = W / 2 + ((st.x / 2400) - 0.5) * W / (z + 0.08) * 0.35 - starTurn * 40 * (1 - z);
    const py = H / 2 + ((st.b - 0.5) * 2) * H / (z + 0.08) * 0.2;
    if (px < 0 || px > W || py < 0 || py > H) continue;
    ctx.globalAlpha = 1 - z; ctx.fillRect(px, py, (1 - z) * 2.5, (1 - z) * 2.5);
  }
  ctx.globalAlpha = 1;
  }
  if (part === 'stars') return;
  // Everything in front of the ship, farthest first, sized by distance.
  if (!part) {
  const things = [];
  const add = (o, kind) => {
    let d = Math.atan2(o.y - ship.y, o.x - ship.x) - ship.h;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const r = Math.hypot(o.x - ship.x, o.y - ship.y);
    if (Math.abs(d) <= fov / 2 + 0.2 && r > 30) things.push({ o, kind, d, r });
  };
  for (const e of v.enemies || []) if (e.type !== 'pod') add(e, 'enemy');
  for (const rock of v.debris || []) add(rock, 'rock');
  if (v.relay) add(v.relay, 'relay');
  things.sort((a, b) => b.r - a.r);
  for (const { o, kind, d, r } of things) {
    // Static objects sit still. Each rock gets a fixed height (from its position) so the field has depth,
    // and spreads away from the horizon as it gets closer. Only ships drift, slowly, on their own clock.
    const near = 9000 / Math.max(r, 60);
    const elev = kind === 'rock' ? ((Math.abs(Math.sin(o.x * 12.9898 + o.y * 78.233) * 43758.5453) % 1) * 2 - 1) : 0; // -1..1, fixed per rock
    const drift = 0; // ships hold their height: no bobbing
    const x = W / 2 + (d / (fov / 2)) * W / 2, y = Math.max(-H, Math.min(2 * H, H / 2 + elev * near * 6 + drift));
    if (kind === 'enemy') {
      const size = Math.max(14, near * ({ destroyer: 3.2, frigate: 2.4, cruiser: 6.5, platform: 3 }[o.type] || 3));
      drawEnemy(ctx, x, y, (o.h - ship.h) - Math.PI / 2, o.type, size, { t, passive: o.passive });
    } else if (kind === 'rock') drawDebris(ctx, x, y, o, Math.max(3, near * o.r / 14), t);
    else drawRelay(ctx, x, y, Math.max(10, near * 3), { t, model: v.relay.model, dockOpen: v.dock && v.dock.allowed });
  }
  }
  // Without the 3D layer, draw our beam as one line from the bow (bottom centre) to where the target sits on screen.
  // With it (part 'overlay'), the 3D scene draws the beam itself.
  if (part !== 'overlay') for (const f of v.fx || []) if (f.k === 'beam') {
    let d = Math.atan2(f.y2 - ship.y, f.x2 - ship.x) - ship.h;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const tx = W / 2 + (d / (fov / 2)) * W / 2, ty = H / 2;
    ctx.strokeStyle = 'rgba(255,90,90,0.35)'; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(W / 2, H); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.strokeStyle = '#ffd0d0'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(W / 2, H); ctx.lineTo(tx, ty); ctx.stroke(); ctx.lineWidth = 1;
  }
  ctx.strokeStyle = 'rgba(92,200,255,0.35)'; ctx.beginPath(); ctx.moveTo(W / 2 - 20, H / 2); ctx.lineTo(W / 2 + 20, H / 2); ctx.moveTo(W / 2, H / 2 - 20); ctx.lineTo(W / 2, H / 2 + 20); ctx.stroke();
  // our jump from the bridge: a blue-white glow that builds at the centre as the drive spools, a full flash as it
  // fires, then fading as we arrive
  const jp = ship.jumping || 0, ap = ship.arrive == null ? 1 : ship.arrive;
  const glow = ship.gone ? 1 : jp > 0 ? jp * jp * 0.6 : ap < 1 ? (1 - ap) ** 2 : 0;
  if (glow > 0.01) {
    const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, `rgba(235,245,255,${glow})`); g.addColorStop(0.5, `rgba(150,200,255,${glow * 0.7})`); g.addColorStop(1, `rgba(60,120,255,${glow * 0.35})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
}

// Smooth 10Hz snapshots into 60fps by blending positions of things that exist in both.
export function blend(prev, next, a) {
  if (!prev) return next;
  const lerp = (x, y) => x + (y - x) * a;
  const lerpA = (x, y) => { let d = y - x; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return x + d * a; };
  const byId = (arr) => new Map((arr || []).map((o) => [o.id, o]));
  const pe = byId(prev.enemies), pt = byId(prev.torps), pf = byId(prev.friendlies || []);
  return {
    ...next,
    ship: { ...next.ship, x: lerp(prev.ship.x, next.ship.x), y: lerp(prev.ship.y, next.ship.y), h: lerpA(prev.ship.h, next.ship.h) },
    enemies: next.enemies.map((e) => { const p = pe.get(e.id); return p ? { ...e, x: lerp(p.x, e.x), y: lerp(p.y, e.y), h: lerpA(p.h, e.h) } : e; }),
    shuttle: next.shuttle && prev.shuttle ? { ...next.shuttle, x: lerp(prev.shuttle.x, next.shuttle.x), y: lerp(prev.shuttle.y, next.shuttle.y) } : next.shuttle,
    friendlies: (next.friendlies || []).map((o) => { const p = pf.get(o.id); return p ? { ...o, x: lerp(p.x, o.x), y: lerp(p.y, o.y), h: lerpA(p.h, o.h) } : o; }),
    torps: next.torps.map((o) => { const p = pt.get(o.id); return p ? { ...o, x: lerp(p.x, o.x), y: lerp(p.y, o.y) } : o; }),
  };
}
