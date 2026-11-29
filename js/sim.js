// Ship simulation. Runs only on the host. Pure data in, data out.
// Numbers follow the Station Design Spec v0.1 where it gives them.

export const SYSTEMS = ['engines', 'weapons', 'shields', 'sensors'];
export const REACTOR = 12;
const FREQS = ['A', 'B', 'C'];

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
const bearing = (from, to) => Math.atan2(to.y - from.y, to.x - from.x);
let nextId = 1;

export function newGame() {
  const sys = {};
  for (const k of SYSTEMS) sys[k] = { dmg: 0, heat: 0, offlineUntil: 0, fire: false, fireProg: 0 };
  const s = {
    t: 0, over: null, alert: 'normal',
    ship: { x: 0, y: 0, h: -Math.PI / 2, v: 0, turn: 0, throttle: 0.3, evadeUntil: 0, evadeReadyAt: 0, spoolUntil: 0 },
    power: { engines: 3, weapons: 3, shields: 3, sensors: 3 },
    sys,
    teams: [null, null],
    coolant: { charges: 3, nextAt: 0 },
    shields: { front: 70, aft: 70, up: true },
    hull: 100,
    tac: { lock: null, lockProg: 0, freq: 'A', beamCharge: 100, tubes: [{ state: 'loaded', prog: 1 }, { state: 'empty', prog: 0 }], torps: 7 },
    sci: { scan: null, screen: 'tactical', plot: newPlot() },
    enemies: [],
    torps: [],
    fx: [],
    log: [],
    events: [],
    stats: { hits: 0, fires: 0, kills: 0, dodged: 0 },
  };
  spawnEnemy(s, 900);
  addLog(s, 'Systems online. Unknown contact on sensors.');
  return s;
}

function newPlot() {
  return { target: [0, 1, 2].map(() => Math.floor(rand(0, 10))), dials: [0, 1, 2].map(() => Math.floor(rand(0, 10))), ready: false };
}

function spawnEnemy(s, range) {
  const a = rand(0, Math.PI * 2);
  s.enemies.push({
    id: 'E' + nextId++, name: 'Raider', x: s.ship.x + Math.cos(a) * range, y: s.ship.y + Math.sin(a) * range, h: 0,
    shield: 100, hull: 100, freq: FREQS[Math.floor(rand(0, 3))], scanned: false, scanProg: 0,
    orbitAng: a, orbitDir: Math.random() < 0.5 ? 1 : -1, fireAt: s.t + rand(6, 9), lastHit: -99, dead: false, respawnAt: 0,
  });
}

function addLog(s, text) { s.log.push({ t: s.t, text }); if (s.log.length > 6) s.log.shift(); }
function tell(s, role, text) { s.events.push({ role, text }); }

export const maxPips = (s, k) => 6 - Math.floor(s.sys[k].dmg / 25);
export const eff = (s, k) => (s.t < s.sys[k].offlineUntil ? 0 : Math.min(s.power[k], maxPips(s, k)));
const f = (s, k) => 0.4 + 0.2 * eff(s, k);
export const shieldMax = (s) => 40 + 10 * eff(s, 'shields');
export const sensorRange = (s) => 300 + 100 * eff(s, 'sensors');
export const BEAM_RANGE = 520, LOCK_RANGE = 700;

// --------------------------------------------------------------- inputs
const ALLOWED = {
  helm: ['turn', 'throttle', 'evade', 'jump'],
  tactical: ['lock', 'freq', 'fireBeam', 'loadTube', 'fireTube', 'shields', 'alert'],
  engineering: ['power', 'team', 'coolant'],
  science: ['scan', 'screen', 'dial'],
};

export function applyInput(s, role, a, v) {
  if (!ALLOWED[role] || !ALLOWED[role].includes(a) || s.over) return;
  const ship = s.ship;
  switch (a) {
    case 'turn': ship.turn = clamp(Number(v) || 0, -1, 1); break;
    case 'throttle': ship.throttle = clamp(Number(v) || 0, 0, 1); break;
    case 'evade':
      if (s.t < ship.evadeReadyAt) { tell(s, role, 'Evasive not ready'); break; }
      ship.evadeUntil = s.t + 1.2; ship.evadeReadyAt = s.t + 10; addLog(s, 'Helm: evasive maneuvers!'); break;
    case 'jump':
      if (ship.spoolUntil) { tell(s, role, 'Jump already spooling'); break; }
      if (!s.sci.plot.ready) { tell(s, role, 'No coordinates. Ask Science'); break; }
      if (eff(s, 'engines') < 3) { tell(s, role, 'Need Engines at 3+. Ask Engineering'); break; }
      ship.spoolUntil = s.t + 20; addLog(s, 'Jump drive spooling: 20 seconds'); break;
    case 'lock': {
      const e = s.enemies.find((x) => x.id === v && !x.dead);
      s.tac.lock = e ? e.id : null; s.tac.lockProg = 0; break;
    }
    case 'freq': if (FREQS.includes(v)) s.tac.freq = v; break;
    case 'fireBeam': fireBeam(s); break;
    case 'loadTube': {
      const tube = s.tac.tubes[v];
      if (!tube || tube.state !== 'empty') break;
      if (s.tac.torps <= 0) { tell(s, 'tactical', 'Out of torpedoes'); break; }
      s.tac.torps--; tube.state = 'loading'; tube.prog = 0; break;
    }
    case 'fireTube': fireTube(s, v); break;
    case 'shields': s.shields.up = !!v; addLog(s, v ? 'Shields up' : 'Shields DOWN'); break;
    case 'alert': s.alert = v === 'red' ? 'red' : 'normal'; break;
    case 'power': {
      const { sys, value, delta } = v || {};
      if (!SYSTEMS.includes(sys)) break;
      const raw = delta != null ? s.power[sys] + Number(delta) : Number(value);
      if (raw > maxPips(s, sys)) { tell(s, role, `${sys} is at its limit`); break; }
      const want = clamp(Math.round(raw), 0, maxPips(s, sys));
      const others = SYSTEMS.reduce((n, k) => n + (k === sys ? 0 : s.power[k]), 0);
      if (others + want > REACTOR) { tell(s, role, 'No spare power. Take it from another system'); break; }
      s.power[sys] = want; break;
    }
    case 'team': {
      const { i, sys } = v || {};
      if (i !== 0 && i !== 1) break;
      s.teams[i] = SYSTEMS.includes(sys) ? sys : null; break;
    }
    case 'coolant':
      if (!SYSTEMS.includes(v)) break;
      if (s.coolant.charges <= 0) { tell(s, role, 'No coolant left. Recharging'); break; }
      s.coolant.charges--; if (!s.coolant.nextAt) s.coolant.nextAt = s.t + 60;
      s.sys[v].heat = 0; break;
    case 'scan': { const e = s.enemies.find((x) => x.id === v && !x.dead); s.sci.scan = e ? e.id : null; break; }
    case 'screen': if (['tactical', 'long', 'forward'].includes(v)) s.sci.screen = v; break;
    case 'dial': {
      const { i, value } = v || {};
      if (i < 0 || i > 2) break;
      s.sci.plot.dials[i] = ((Math.round(value) % 10) + 10) % 10;
      const p = s.sci.plot, was = p.ready;
      p.ready = p.dials.every((d, j) => d === p.target[j]);
      if (p.ready && !was) addLog(s, 'Science: jump coordinates plotted');
      break;
    }
  }
}

function fireBeam(s) {
  const tac = s.tac, e = s.enemies.find((x) => x.id === tac.lock && !x.dead);
  if (!e || tac.lockProg < 1) return tell(s, 'tactical', 'No target lock');
  if (tac.beamCharge < 100) return tell(s, 'tactical', 'Beams charging');
  if (dist(s.ship, e) > BEAM_RANGE) return tell(s, 'tactical', 'Out of range. Ask Helm to close');
  if (Math.abs(angDiff(s.ship.h, bearing(s.ship, e))) > Math.PI / 4) return tell(s, 'tactical', 'Target outside firing arc. Ask Helm to turn');
  tac.beamCharge = 0;
  const match = tac.freq === e.freq;
  damageEnemy(s, e, match ? 40 : 20);
  s.fx.push({ k: 'beam', x1: s.ship.x, y1: s.ship.y, x2: e.x, y2: e.y, until: s.t + 0.35 });
  if (match) addLog(s, 'Frequency match! Double damage');
}

function fireTube(s, i) {
  const tube = s.tac.tubes[i], e = s.enemies.find((x) => x.id === s.tac.lock && !x.dead);
  if (!tube || tube.state !== 'loaded') return tell(s, 'tactical', 'Tube not loaded');
  if (!e || s.tac.lockProg < 1) return tell(s, 'tactical', 'No target lock');
  tube.state = 'empty'; tube.prog = 0;
  s.torps.push({ id: nextId++, owner: 'ship', target: e.id, x: s.ship.x, y: s.ship.y, h: s.ship.h, life: 9, dodge: Math.random() < 0.25 });
  addLog(s, 'Torpedo away');
}

function damageEnemy(s, e, dmg) {
  e.lastHit = s.t;
  const absorbed = Math.min(e.shield, dmg);
  e.shield -= absorbed; e.hull -= dmg - absorbed;
  if (e.hull <= 0) {
    e.dead = true; e.respawnAt = s.t + 8; s.stats.kills++;
    s.fx.push({ k: 'boom', x: e.x, y: e.y, until: s.t + 1.2 });
    addLog(s, e.name + ' destroyed');
    if (s.tac.lock === e.id) { s.tac.lock = null; s.tac.lockProg = 0; }
    if (s.sci.scan === e.id) s.sci.scan = null;
  }
}

function damageShip(s, dmg, from) {
  s.stats.hits++;
  const facing = Math.abs(angDiff(s.ship.h, bearing(s.ship, from))) <= Math.PI / 2 ? 'front' : 'aft';
  let rem = dmg;
  if (s.shields.up) { const a = Math.min(s.shields[facing], rem); s.shields[facing] -= a; rem -= a; }
  if (rem > 0) {
    s.hull = Math.max(0, s.hull - rem);
    const k = SYSTEMS[Math.floor(rand(0, 4))];
    s.sys[k].dmg = Math.min(100, s.sys[k].dmg + rem * 0.8);
    addLog(s, `Hull hit, ${facing} side. ${k} damaged`);
    if (rem > 5 && !s.sys[k].fire && Math.random() < 0.3) { s.sys[k].fire = true; s.sys[k].fireProg = 0; s.stats.fires++; addLog(s, `FIRE in ${k}!`); }
    if (s.hull <= 0) { s.over = { result: 'destroyed', at: s.t }; addLog(s, 'Ship destroyed'); }
  } else addLog(s, `${facing === 'front' ? 'Front' : 'Aft'} shield hit`);
}

// ---------------------------------------------------------------- step
export function step(s, dt) {
  if (s.over) return;
  s.t += dt;
  const ship = s.ship;

  // coolant recharge
  if (s.coolant.nextAt && s.t >= s.coolant.nextAt) {
    s.coolant.charges = Math.min(3, s.coolant.charges + 1);
    s.coolant.nextAt = s.coolant.charges < 3 ? s.t + 60 : 0;
  }

  // heat, fire, damage limits, repairs
  for (const k of SYSTEMS) {
    const y = s.sys[k];
    const over = Math.max(0, s.power[k] - 4);
    y.heat += (over > 0 ? over * 4 : -6) * dt + (y.fire ? 5 * dt : 0);
    y.heat = clamp(y.heat, 0, 100);
    if (y.heat >= 100 && s.t >= y.offlineUntil) {
      y.offlineUntil = s.t + 10; y.dmg = Math.min(100, y.dmg + 10); y.heat = 60;
      addLog(s, `${k} OVERHEATED. Offline 10 seconds`);
    }
    if (s.power[k] > maxPips(s, k)) s.power[k] = maxPips(s, k);
  }
  for (const k of s.teams) {
    if (!k) continue;
    const y = s.sys[k];
    if (y.fire) { y.fireProg += dt / 8; if (y.fireProg >= 1) { y.fire = false; y.fireProg = 0; addLog(s, `Fire in ${k} out`); } }
    else y.dmg = Math.max(0, y.dmg - 2 * dt);
  }

  // movement
  ship.h += ship.turn * 1.4 * f(s, 'engines') * dt;
  const targetV = ship.throttle * 70 * f(s, 'engines');
  ship.v += clamp(targetV - ship.v, -30 * dt, 30 * dt);
  ship.x += Math.cos(ship.h) * ship.v * dt;
  ship.y += Math.sin(ship.h) * ship.v * dt;

  // jump
  if (ship.spoolUntil) {
    if (eff(s, 'engines') < 3) { ship.spoolUntil = 0; addLog(s, 'Jump aborted: engine power too low'); }
    else if (s.t >= ship.spoolUntil) {
      ship.spoolUntil = 0;
      const a = rand(0, Math.PI * 2);
      ship.x += Math.cos(a) * 3000; ship.y += Math.sin(a) * 3000;
      s.torps = []; s.sci.plot = newPlot();
      for (const e of s.enemies) { e.dead = true; e.respawnAt = s.t + 15; }
      s.tac.lock = null; s.tac.lockProg = 0; s.sci.scan = null;
      addLog(s, 'Jump complete. Contacts lost');
    }
  }

  // shields
  if (s.shields.up) {
    const m = shieldMax(s), r = 0.8 * eff(s, 'shields') * dt;
    for (const side of ['front', 'aft']) s.shields[side] = Math.min(m, s.shields[side] + r);
  }

  // tactical charge and tubes
  s.tac.beamCharge = Math.min(100, s.tac.beamCharge + 25 * f(s, 'weapons') * dt);
  for (const tube of s.tac.tubes) {
    if (tube.state === 'loading') { tube.prog += dt / (6 / f(s, 'weapons')); if (tube.prog >= 1) { tube.state = 'loaded'; tube.prog = 1; } }
  }
  const locked = s.enemies.find((e) => e.id === s.tac.lock && !e.dead);
  if (locked) {
    if (dist(ship, locked) > LOCK_RANGE) s.tac.lockProg = 0;
    else s.tac.lockProg = Math.min(1, s.tac.lockProg + dt / (locked.scanned ? 1 : 4));
  }

  // science scan
  const scanning = s.enemies.find((e) => e.id === s.sci.scan && !e.dead);
  if (scanning && !scanning.scanned && dist(ship, scanning) <= sensorRange(s)) {
    scanning.scanProg = Math.min(1, scanning.scanProg + (dt / 6) * f(s, 'sensors'));
    if (scanning.scanProg >= 1) { scanning.scanned = true; addLog(s, `Scan complete: ${scanning.name} shield frequency ${scanning.freq}`); }
  }

  // enemies
  const respawn = s.enemies.filter((e) => e.dead && s.t >= e.respawnAt);
  if (respawn.length) {
    s.enemies = s.enemies.filter((e) => !respawn.includes(e));
    for (let i = 0; i < respawn.length; i++) spawnEnemy(s, 1000);
    addLog(s, 'New contact on sensors');
  }
  for (const e of s.enemies) {
    if (e.dead) continue;
    e.orbitAng += e.orbitDir * 0.22 * dt;
    const gx = ship.x + Math.cos(e.orbitAng) * 380, gy = ship.y + Math.sin(e.orbitAng) * 380;
    const d = Math.hypot(gx - e.x, gy - e.y), sp = Math.min(85 * dt, d);
    if (d > 1) { e.h = Math.atan2(gy - e.y, gx - e.x); e.x += ((gx - e.x) / d) * sp; e.y += ((gy - e.y) / d) * sp; }
    if (s.t - e.lastHit > 4) e.shield = Math.min(100, e.shield + 3 * dt);
    if (s.t >= e.fireAt && dist(e, ship) < 900) {
      e.fireAt = s.t + rand(9, 13);
      const tt = dist(e, ship) / 130;
      const ax = ship.x + Math.cos(ship.h) * ship.v * tt, ay = ship.y + Math.sin(ship.h) * ship.v * tt;
      s.torps.push({ id: nextId++, owner: 'enemy', x: e.x, y: e.y, h: Math.atan2(ay - e.y, ax - e.x), life: 9, from: { x: e.x, y: e.y } });
      addLog(s, 'Enemy torpedo launched');
    }
  }

  // torpedoes
  for (const p of s.torps) {
    p.life -= dt;
    if (p.owner === 'ship') {
      const e = s.enemies.find((x) => x.id === p.target && !x.dead);
      if (e) p.h += clamp(angDiff(p.h, bearing(p, e)), -2 * dt, 2 * dt);
      p.x += Math.cos(p.h) * 160 * dt; p.y += Math.sin(p.h) * 160 * dt;
      if (e && dist(p, e) < 30) {
        p.life = 0;
        if (p.dodge) addLog(s, 'Torpedo missed. Target evaded');
        else { damageEnemy(s, e, 35); s.fx.push({ k: 'boom', x: p.x, y: p.y, until: s.t + 0.6 }); }
      }
    } else {
      p.x += Math.cos(p.h) * 130 * dt; p.y += Math.sin(p.h) * 130 * dt;
      if (dist(p, ship) < 28) {
        p.life = 0;
        if (s.t < ship.evadeUntil) { s.stats.dodged++; addLog(s, 'Torpedo dodged!'); }
        else { damageShip(s, 18, p.from); s.fx.push({ k: 'boom', x: p.x, y: p.y, until: s.t + 0.6 }); }
      }
    }
  }
  s.torps = s.torps.filter((p) => p.life > 0);
  s.fx = s.fx.filter((x) => x.until > s.t);
}

// ------------------------------------------------------------- snapshot
// Compact copy for the network, numbers rounded. Every station gets the same
// snapshot; each screen shows only what its role is allowed to see.
export function snapshot(s) {
  const r1 = (n) => Math.round(n * 10) / 10, r0 = Math.round;
  const ship = s.ship;
  return {
    t: r1(s.t), over: s.over, alert: s.alert,
    ship: { x: r0(ship.x), y: r0(ship.y), h: Math.round(ship.h * 1000) / 1000, v: r0(ship.v), turn: ship.turn, throttle: ship.throttle,
      evading: s.t < ship.evadeUntil, evadeIn: r1(Math.max(0, ship.evadeReadyAt - s.t)), spool: ship.spoolUntil ? r1(ship.spoolUntil - s.t) : 0 },
    power: s.power,
    sys: Object.fromEntries(SYSTEMS.map((k) => [k, { dmg: r0(s.sys[k].dmg), heat: r0(s.sys[k].heat), off: r1(Math.max(0, s.sys[k].offlineUntil - s.t)), fire: s.sys[k].fire, fireProg: r1(s.sys[k].fireProg), max: maxPips(s, k), eff: eff(s, k) }])),
    teams: s.teams,
    coolant: { charges: s.coolant.charges, next: s.coolant.nextAt ? r0(s.coolant.nextAt - s.t) : 0 },
    shields: { front: r0(s.shields.front), aft: r0(s.shields.aft), up: s.shields.up, max: shieldMax(s) },
    hull: r0(s.hull),
    tac: { lock: s.tac.lock, lockProg: r1(s.tac.lockProg), freq: s.tac.freq, beam: r0(s.tac.beamCharge), tubes: s.tac.tubes.map((t) => ({ state: t.state, prog: r1(t.prog) })), torps: s.tac.torps },
    sci: { scan: s.sci.scan, screen: s.sci.screen, plot: s.sci.plot, range: sensorRange(s) },
    enemies: s.enemies.filter((e) => !e.dead).map((e) => ({ id: e.id, name: e.name, x: r0(e.x), y: r0(e.y), h: r1(e.h), shield: r0(e.shield), hull: r0(e.hull), scanned: e.scanned, scanProg: r1(e.scanProg), freq: e.scanned ? e.freq : null })),
    torps: s.torps.map((p) => ({ id: p.id, o: p.owner === 'ship' ? 's' : 'e', x: r0(p.x), y: r0(p.y), h: r1(p.h) })),
    fx: s.fx.map((x) => ({ ...x, until: undefined, x: x.x != null ? r0(x.x) : undefined, y: x.y != null ? r0(x.y) : undefined })),
    log: s.log,
    stats: s.stats,
  };
}
