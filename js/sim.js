// Ship simulation. Runs only on the host. Pure data in, data out.
// Numbers follow the Station Design Spec v0.1 where it gives them.
import { missionStart, missionStep, missionOnJump, missionOnComms } from './mission.js';

export const SYSTEMS = ['engines', 'weapons', 'shields', 'sensors'];
export const REACTOR = 12;
const FREQS = ['A', 'B', 'C'];
// Fight length and pressure (tuned with tests/balance.mjs)
export const HULL_PATCH = 75;        // repair teams can patch the hull back up to this much, no further
const HULL_PATCH_WAIT = 4;           // seconds without a hull hit before patching works
const HULL_PATCH_RATE = 0.5;         // hull points a second, per team
const SHIELD_REGEN_WAIT = 8;         // seconds an enemy goes unhit before its shields come back
const RESCAN_HEAD = 0.67;
const ENEMY_TOUGH = 1.35;            // enemy hull and shields, times the table below
const ENEMY_DMG = 1.2;               // damage our ship takes, times what the weapon says            // a rescan starts two thirds done (about 2 s instead of 6)

export const rand = (a, b) => a + Math.random() * (b - a);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
export const bearing = (from, to) => Math.atan2(to.y - from.y, to.x - from.x);
let nextId = 1;

// Enemy types. torp = [min, max] seconds between torpedoes; beam = seconds between beam shots.
export const TYPES = {
  // The ambush is one cruiser (internal type 'destroyer') and two frigates: about the same total hull and shields as the old two raiders plus an interceptor.
  destroyer: { name: 'Ironwake Cruiser', turn: 1.3, moves: { orbit: 3, run: 1.5, flank: 2, standoff: 3 }, breakOff: 0.25, shield: 120, hull: 120, speed: 75, orbitR: 400, orbitW: 0.18, torp: [10, 14], torpDmg: 22, dodge: 0.2, beam: 5, beamDmg: 8 },
  frigate: { name: 'Ironwake Frigate', turn: 2.2, moves: { orbit: 2.5, run: 3.5, flank: 2, standoff: 1 }, breakOff: 0.5, shield: 70, hull: 70, speed: 115, orbitR: 320, orbitW: 0.32, torp: [9, 13], torpDmg: 15, dodge: 0.35, beam: 6, beamDmg: 5, beamR: 420 },
  cruiser: { name: 'Ironwake Dreadnought', turn: 0.7, moves: { orbit: 5, flank: 2, standoff: 3 }, breakOff: 0, shield: 400, hull: 500, speed: 55, orbitR: 380, orbitW: 0.12, torp: [7, 9], torpDmg: 24, dodge: 0, beam: 4, beamDmg: 14 },
  platform: { name: 'Stealth Sentry', shield: 60, hull: 60, speed: 0, orbitR: 0, orbitW: 0, torp: [9, 12], torpDmg: 12, dodge: 0, beam: 5, beamDmg: 2, beamR: 600 },
  // Boarding shuttle: flies straight at its target and latches on. One beam or torpedo kills it.
  pod: { name: 'Boarding shuttle', shield: 0, hull: 14, speed: 62, orbitR: 0, orbitW: 0, torp: [999, 999], torpDmg: 0, dodge: 0 },
};

// Friendly ships: Accord escorts and civilian ships. They fly routes or hold position; the player can't target them (yet).
export const FTYPES = {
  corvette: { name: 'Accord Corvette', shield: 120, hull: 140, speed: 85 },
  flagship: { name: 'Accord Flagship', shield: 700, hull: 900, speed: 38 }, // Vasko's capital ship, the Accord's answer to the Dreadnought
  gunboat: { name: 'Accord Gunboat', shield: 160, hull: 200, speed: 60 },
  freighter: { name: 'Freighter', shield: 30, hull: 90, speed: 38 },
};

export function newGame(mode = 'free', { flags = {} } = {}) {
  const sys = {};
  for (const k of SYSTEMS) sys[k] = { dmg: 0, heat: 0, offlineUntil: 0, fire: false, fireProg: 0 };
  const s = {
    t: 0, mode, over: null, gid: Math.random().toString(36).slice(2, 10),
    ship: { x: 0, y: 0, h: -Math.PI / 2, v: 0, turn: 0, throttle: 0.3, evadeUntil: 0, evadeReadyAt: 0, spoolUntil: 0, bumpAt: 0 },
    power: { engines: 2, weapons: 2, shields: 2, sensors: 2 }, // 4 spare at launch: Engineering's first call
    sys,
    teams: [null, null],
    coolant: { charges: 3, nextAt: 0 },
    shields: { front: 70, aft: 70, up: true },
    hull: 100,
    balance: { tough: ENEMY_TOUGH, dmg: ENEMY_DMG }, // a mission can soften these (the tutorial does)
    tac: { lock: null, lockProg: 0, freq: 'A', beamCharge: 100, tubes: [{ state: 'loaded', prog: 1 }, { state: 'empty', prog: 0 }], torps: 7 },
    sci: { scan: null, screen: 'tactical', plot: newPlot(), scrambleUntil: 0 },
    enemies: [], friendlies: [], sites: [], torps: [], fx: [], debris: [], relay: null, nextEnemyTorp: 0,
    dock: { prog: 0, docked: false, transfer: 0 },
    comms: null, mission: null,
    log: [], events: [], crew: {},
    stats: { hits: 0, fires: 0, kills: 0, dodged: 0, survivors: 0, surrendered: null },
  };
  s.flags = { ...flags }; // campaign decisions so far, for missions that change with them
  if (!missionStart(s)) { spawnEnemy(s, 'frigate', { range: 900 }); addLog(s, 'Systems online. Unknown contact on sensors.'); }
  return s;
}

export function newPlot() {
  return { target: [0, 1, 2].map(() => Math.floor(rand(0, 10))), dials: [0, 1, 2].map(() => Math.floor(rand(0, 10))), ready: false };
}

// opts: { x, y } or { range } around the ship; dormant (no move or fire), hidden (not on screens until detected),
// cloaked (hidden and sensors can't find it; only the mission reveals it)
export function spawnEnemy(s, type, opts = {}) {
  const T = TYPES[type];
  let x = opts.x, y = opts.y;
  if (x == null) { const a = rand(0, Math.PI * 2); x = s.ship.x + Math.cos(a) * (opts.range || 900); y = s.ship.y + Math.sin(a) * (opts.range || 900); }
  const e = {
    id: 'E' + nextId++, type, name: opts.name || T.name, x, y, h: 0,
    ...(() => { const k = type === 'pod' ? 1 : s.balance.tough; return { shield: Math.round(T.shield * k), hull: Math.round(T.hull * k), maxShield: Math.round(T.shield * k), maxHull: Math.round(T.hull * k) }; })(),
    freq: FREQS[Math.floor(rand(0, 3))], scanned: false, scanProg: 0,
    orbitAng: Math.atan2(y - s.ship.y, x - s.ship.x), orbitDir: Math.random() < 0.5 ? 1 : -1,
    fireAt: s.t + rand(4, 7), beamAt: s.t + 3, lastHit: -99, dead: false, respawnAt: 0,
    dormant: !!opts.dormant, hidden: !!opts.hidden || !!opts.cloaked, cloaked: !!opts.cloaked, passive: false, fleeing: false,
  };
  s.enemies.push(e);
  return e;
}

// A friendly ship. opts: x, y, h, name, route: [{ x, y }] (flown in order, then it holds), side ('accord' | 'fringe'),
// cargo (what Science finds when it scans it), tint (hex paint over the model), hidden.
export function spawnFriendly(s, type, opts = {}) {
  const T = FTYPES[type];
  const f = { id: 'F' + nextId++, type, name: opts.name || T.name, x: opts.x || 0, y: opts.y || 0, h: opts.h || 0, v: 0,
    speed: opts.speed || T.speed, route: opts.route ? opts.route.map((p) => ({ ...p })) : [], side: opts.side || 'accord',
    shield: opts.shield || T.shield, hull: opts.hull || T.hull, maxShield: opts.shield || T.shield, maxHull: opts.hull || T.hull, lastHit: -99, dead: false,
    cargo: opts.cargo || null, armed: !!opts.armed, dmg: opts.dmg, rate: opts.rate, scanned: false, scanProg: 0, tint: opts.tint || null, hidden: !!opts.hidden };
  s.friendlies.push(f);
  return f;
}
export const liveFriendly = (s, id) => s.friendlies.find((f) => f.id === id && !f.dead && !f.hidden);
export function damageFriendly(s, f, dmg) {
  f.lastHit = s.t;
  const absorbed = Math.min(f.shield, dmg);
  f.shield -= absorbed; f.hull -= dmg - absorbed;
  if (f.hull <= 0 && !f.dead) {
    f.dead = true; f.hull = 0;
    explode(s, f, 'f:' + f.id);
    addLog(s, `${f.name} destroyed!`);
    if (s.sci.scan === f.id) s.sci.scan = null;
  }
}
// Big banner on the main screen, in or out of a mission.
function flashAll(s, text, secs = 3) { if (s.mission) { s.mission.flash = text; s.mission.flashUntil = s.t + secs; } }
// Who an enemy is after: a friendly ship (e.target) while it lives, otherwise us.
const targetOf = (s, e) => (e.target && liveFriendly(s, e.target)) || s.ship;

// What each station did last, for the crew panel on the main screen. Small, continuous inputs
// (steering, sliders) don't push a bigger action off the panel for a few seconds.
export function did(s, role, text, minor) {
  const cur = s.crew[role];
  if (minor && cur && !cur.minor && s.t - cur.t < 4) return;
  s.crew[role] = { text, t: s.t, minor: !!minor };
}
export function addLog(s, text) { s.log.push({ t: s.t, text }); if (s.log.length > 6) s.log.shift(); }
export function tell(s, role, text) { s.events.push({ role, text }); }

export const maxPips = (s, k) => 6 - Math.floor(s.sys[k].dmg / 25);
export const eff = (s, k) => (s.t < s.sys[k].offlineUntil ? 0 : Math.min(s.power[k], maxPips(s, k)));
const f = (s, k) => 0.4 + 0.2 * eff(s, k);
export const shieldMax = (s) => 40 + 10 * eff(s, 'shields');
export const sensorRange = (s) => 300 + 100 * eff(s, 'sensors');
// How far out Science picks up an incoming torpedo. Power 3 gives about 4 seconds of warning, power 6 about
// 6, power 1 barely 2: low sensors turn "3, 2, 1, evade" into "evade now!". Ships see it no sooner than this.
export const torpDetect = (s) => 120 + 60 * eff(s, 'sensors');
// Plain-language effect of each system's power, for the Engineering screen.
export function effectText(s, k) {
  const m = f(s, k);
  if (k === 'engines') return `Speed ${Math.round(70 * m)} · turn ${Math.round(m * 100)}%`;
  if (k === 'weapons') return `Beams ${(4 / m).toFixed(1)}s · reload ${(6 / m).toFixed(1)}s`;
  if (k === 'shields') return `Max ${shieldMax(s)} · +${(0.5 * eff(s, 'shields')).toFixed(1)}/s`;
  return `Scan ${(6 / m).toFixed(1)}s · torp warning ${Math.max(0, (torpDetect(s) - TORP_HIT_R) / ENEMY_TORP_SPEED).toFixed(1)}s`;
}
export const BEAM_RANGE = 520, LOCK_RANGE = 700, DOCK_SPEED = 5;
// Enemy torpedo pacing. Built around people talking: Science sees the wind-up (ARM)
// and the launch, says it out loud, and Helm still has time to react.
// Evasive only works in a short window, so Helm (who can't see torpedoes) needs Science to count it in.
export const ENEMY_TORP_SPEED = 75, TORP_ARM = 2, TORP_SPACING = 5, EVADE_TIME = 1.2, EVADE_COOLDOWN = 4;
export const TORP_HIT_R = 28; // a torpedo hits when it gets this close
// Seconds until an enemy torpedo reaches the ship, from both of their actual motions (torpedoes fly straight).
// null means it won't reach us: it will miss, or we're outrunning it until it burns out.
// Works on live state or on a snapshot (needs ship x, y, h, v and torpedo x, y, h, life).
export function torpEta(ship, p, speed = ENEMY_TORP_SPEED, hitR = TORP_HIT_R) {
  const rx = p.x - ship.x, ry = p.y - ship.y;
  const vx = Math.cos(p.h) * speed - Math.cos(ship.h) * ship.v, vy = Math.sin(p.h) * speed - Math.sin(ship.h) * ship.v;
  const a = vx * vx + vy * vy, b = 2 * (rx * vx + ry * vy), c = rx * rx + ry * ry - hitR * hitR;
  if (c <= 0) return 0;
  const disc = b * b - 4 * a * c;
  if (a < 1e-6 || disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t < 0 || (p.life != null && t > p.life)) return null;
  return t;
}
export const CREW_ROLES = ['helm', 'tactical', 'engineering', 'science'];
// Phones send ids as text, the sim uses numbers: compare as text so both work.
const liveEnemy = (s, id) => id == null ? undefined : s.enemies.find((x) => String(x.id) === String(id) && !x.dead && !x.hidden);

// --------------------------------------------------------------- inputs
const ALLOWED = {
  helm: ['turn', 'throttle', 'evade', 'jump'],
  tactical: ['lock', 'freq', 'fireBeam', 'loadTube', 'fireTube', 'shields'],
  engineering: ['power', 'team', 'coolant'],
  science: ['scan', 'screen', 'dial', 'comms'],
};

export function applyInput(s, role, a, v) {
  if (!ALLOWED[role] || !ALLOWED[role].includes(a) || s.over) return;
  const ship = s.ship;
  switch (a) {
    case 'turn': if (!s.dock.docked) { ship.turn = clamp(Number(v) || 0, -1, 1); if (ship.turn) did(s, role, ship.turn < 0 ? 'Turning to port' : 'Turning to starboard', true); } break;
    case 'throttle':
      ship.throttle = clamp(Number(v) || 0, 0, 1); did(s, role, `Throttle ${Math.round(ship.throttle * 100)}%`, true);
      if (s.dock.docked && ship.throttle > 0.05) undock(s, 'Helm pulled away from the relay');
      break;
    case 'evade':
      if (s.dock.docked) { tell(s, role, "Can't evade while docked"); break; }
      if (s.t < ship.evadeReadyAt) { tell(s, role, 'Evade not ready'); break; }
      ship.evadeUntil = s.t + EVADE_TIME; ship.evadeReadyAt = s.t + EVADE_COOLDOWN; addLog(s, 'Helm: evasive maneuvers!'); did(s, role, 'Evasive maneuvers!');
      if (ship.lastHitAt && s.t - ship.lastHitAt < 1.2) tell(s, role, '@bad|TOO LATE|The torpedo hit first. Press on "1"');
      break;
    case 'jump':
      if (ship.spoolUntil || ship.goneUntil) { tell(s, role, 'Jump already spooling'); break; }
      if (s.dock.docked) { tell(s, role, 'Undock first'); break; }
      if (s.mission && !s.mission.jumpAllowed) { tell(s, role, 'Fleet orders: no jump yet'); break; }
      if (!s.sci.plot.ready) { tell(s, role, 'No coordinates. Ask Science'); break; }
      if (eff(s, 'engines') < 3) { tell(s, role, 'Need Engines at 3+. Ask Engineering'); break; }
      ship.spoolUntil = s.t + 20; addLog(s, 'Jump drive spooling: 20 seconds'); did(s, role, 'Jump drive spooling'); break;
    case 'lock': {
      const e = liveEnemy(s, v);
      s.tac.lock = e ? e.id : null; s.tac.lockProg = 0; if (e) did(s, role, `Locking on ${e.scanned ? e.name : 'contact ' + e.id}`); break;
    }
    case 'freq': if (FREQS.includes(v)) { s.tac.freq = v; did(s, role, `Beams to frequency ${v}`, true); } break;
    case 'fireBeam': fireBeam(s); break;
    case 'loadTube': {
      const tube = s.tac.tubes[v];
      if (!tube || tube.state !== 'empty') break;
      if (s.tac.torps <= 0) { tell(s, 'tactical', 'Out of torpedoes'); break; }
      s.tac.torps--; tube.state = 'loading'; tube.prog = 0; did(s, role, `Loading tube ${Number(v) + 1}`, true); break;
    }
    case 'fireTube': fireTube(s, v); break;
    case 'shields':
      s.shields.up = !!v; addLog(s, v ? 'Shields up' : 'Shields DOWN'); did(s, role, v ? 'Shields up' : 'Shields down');
      if (v && s.dock.docked) undock(s, 'Shields raised. Docking clamps released');
      break;
    case 'power': {
      const { sys, value, delta } = v || {};
      if (!SYSTEMS.includes(sys)) break;
      const raw = delta != null ? s.power[sys] + Number(delta) : Number(value);
      if (raw > maxPips(s, sys)) { tell(s, role, `${sys} is at its limit`); break; }
      const want = clamp(Math.round(raw), 0, maxPips(s, sys));
      const others = SYSTEMS.reduce((n, k) => n + (k === sys ? 0 : s.power[k]), 0);
      if (others + want > REACTOR) { tell(s, role, 'No spare power. Take it from another system'); break; }
      const was = s.power[sys]; s.power[sys] = want;
      if (want !== was) did(s, role, `Power ${want > was ? 'to' : 'from'} ${sys} (now ${want})`, true); break;
    }
    case 'team': {
      const { i, sys } = v || {};
      if (i !== 0 && i !== 1) break;
      s.teams[i] = SYSTEMS.includes(sys) || sys === 'hull' ? sys : null; did(s, role, s.teams[i] ? `Fix ${i + 1} repairing ${sys}` : `Fix ${i + 1} standing by`); break;
    }
    case 'coolant':
      if (!SYSTEMS.includes(v)) break;
      if (s.coolant.charges <= 0) { tell(s, role, 'No coolant left. Recharging'); break; }
      s.coolant.charges--; if (!s.coolant.nextAt) s.coolant.nextAt = s.t + 60;
      s.sys[v].heat = 0; did(s, role, `Coolant on ${v}`); break;
    case 'scan': {
      if (v === 'RELAY' && s.relay && !s.relay.scanned) { if (s.sci.scan !== 'RELAY') did(s, role, 'Scanning the relay', true); s.sci.scan = 'RELAY'; break; }
      const st = (s.sites || []).find((x) => x.id === v && !x.hidden && !x.scanned);
      if (st) { if (s.sci.scan !== st.id) did(s, role, `Scanning ${st.name}`, true); s.sci.scan = st.id; break; }
      const fr = liveFriendly(s, v); if (fr) { if (s.sci.scan !== fr.id) did(s, role, `Scanning ${fr.name}`, true); s.sci.scan = fr.id; break; }
      const e = liveEnemy(s, v); if (e && s.sci.scan !== e.id) did(s, role, `Scanning ${e.scanned ? e.name : 'contact ' + e.id}`, true); s.sci.scan = e ? e.id : null; break;
    }
    case 'screen': if (['tactical', 'long', 'forward'].includes(v)) { s.sci.screen = v; did(s, role, `Main screen: ${v === 'long' ? 'long range' : v}`); } break;
    case 'dial': {
      const { i, value, delta } = v || {};
      if (!(i >= 0 && i <= 2)) break;
      const raw = delta != null ? s.sci.plot.dials[i] + Number(delta) : Number(value);
      s.sci.plot.dials[i] = ((Math.round(raw) % 10) + 10) % 10;
      const p = s.sci.plot, was = p.ready;
      p.ready = p.dials.every((d, j) => d === p.target[j]);
      did(s, role, 'Plotting a jump', true);
      if (p.ready && !was) { addLog(s, 'Science: jump coordinates plotted'); did(s, role, 'Jump coordinates plotted'); }
      break;
    }
    case 'comms': {
      if (!s.comms || !s.comms.options.some((o) => o.id === v)) break;
      const c = s.comms; s.comms = null; did(s, role, `Answered hail: ${(c.options.find((o) => o.id === v) || {}).label || v}`);
      missionOnComms(s, c, v);
      break;
    }
  }
}

function undock(s, why) {
  s.dock.docked = false; s.dock.prog = 0;
  addLog(s, why);
}

function fireBeam(s) {
  const tac = s.tac, e = liveEnemy(s, tac.lock);
  if (!e || tac.lockProg < 1) return tell(s, 'tactical', 'No target lock');
  if (e.passive) return tell(s, 'tactical', "Hold fire: they're surrendering. The Captain decides first");
  if (tac.beamCharge < 100) return tell(s, 'tactical', 'Beams charging');
  if (dist(s.ship, e) > BEAM_RANGE) return tell(s, 'tactical', 'Out of range. Ask Helm to close');
  if (Math.abs(angDiff(s.ship.h, bearing(s.ship, e))) > Math.PI / 4) return tell(s, 'tactical', 'Target outside firing arc. Ask Helm to turn');
  tac.beamCharge = 0; did(s, 'tactical', `Firing beams at ${e.scanned ? e.name : 'contact ' + e.id}`);
  const match = tac.freq === e.freq;
  damageEnemy(s, e, match ? 40 : 20);
  s.fx.push({ k: 'beam', x1: s.ship.x, y1: s.ship.y, x2: e.x, y2: e.y, until: s.t + 0.35 });
  if (match) addLog(s, 'Frequency match! Double damage');
}

function fireTube(s, i) {
  const tube = s.tac.tubes[i], e = liveEnemy(s, s.tac.lock);
  if (!tube || tube.state !== 'loaded') return tell(s, 'tactical', 'Tube not loaded');
  if (!e || s.tac.lockProg < 1) return tell(s, 'tactical', 'No target lock');
  if (e.passive) return tell(s, 'tactical', "Hold fire: they're surrendering. The Captain decides first");
  tube.state = 'empty'; tube.prog = 0;
  s.torps.push({ id: nextId++, owner: 'ship', target: e.id, x: s.ship.x, y: s.ship.y, h: s.ship.h, life: 9, dodge: Math.random() < TYPES[e.type].dodge });
  addLog(s, 'Torpedo away'); did(s, 'tactical', 'Torpedo away!');
}

export function damageEnemy(s, e, dmg, byFriend = false) {
  const T0 = TYPES[e.type];
  if (!byFriend) e.shotAt = s.t; // our ship's weapons hit it (bumps and allies' fire don't count)
  if (T0 && T0.breakOff && dmg >= 15 && !e.fleeing && s.t > (e.breakReady || 0) && Math.random() < T0.breakOff) {
    e.man = { k: 'break', until: s.t + rand(2.5, 3.5), side: Math.random() < 0.5 ? 1 : -1 }; e.breakReady = s.t + 9;
  }
  if (e.fleeing && e.escapes) return; // a story character breaking off: shields up, out of the fight, jumping away
  // Story characters (escapeAt: a hull fraction) never die: the hit that would take them below it makes them run.
  if (e.escapeAt && e.hull - Math.max(0, dmg - e.shield) <= e.maxHull * e.escapeAt) {
    e.shield = 0; e.hull = Math.max(1, Math.min(e.hull, Math.round(e.maxHull * e.escapeAt)));
    e.fleeing = true; e.escapes = true; e.lastHit = s.t; return;
  }
  // holdAt (a hull fraction, once): the hit that would take a ship below it leaves it at exactly that point instead,
  // so a scripted moment there (Kesh offering to surrender at 40%) can't be skipped by one big volley.
  if (e.holdAt && e.hull - Math.max(0, dmg - e.shield) < e.maxHull * e.holdAt) {
    e.shield = 0; e.hull = Math.max(1, Math.min(e.hull, Math.round(e.maxHull * e.holdAt))); e.holdAt = null; e.lastHit = s.t; return;
  }
  e.lastHit = s.t;
  if (e.dormant) { e.dormant = false; e.hidden = false; }
  const absorbed = Math.min(e.shield, dmg);
  e.shield -= absorbed; e.hull -= dmg - absorbed;
  if (e.maxShield > 0 && e.shield <= 0) e.broke = true; // knocked flat: it will come back on a new frequency
  if (e.hull <= 0) {
    e.dead = true; e.respawnAt = s.t + 8; if (!byFriend) { if (e.type === 'pod') s.stats.podKills = (s.stats.podKills || 0) + 1; else s.stats.kills++; }
    explode(s, e, e.id);
    addLog(s, e.name + ' destroyed');
    if (s.tac.lock === e.id) { s.tac.lock = null; s.tac.lockProg = 0; }
    if (s.sci.scan === e.id) s.sci.scan = null;
  }
}

// An enemy whose shields we knocked flat brings them back up on a new frequency, so Science has to scan again.
// Frigates do it once a fight, cruisers and the Dreadnought every time. A 2 second warning comes first.
const CYCLES = { frigate: 1, destroyer: 99, cruiser: 99 };
function shieldCycle(s, e) {
  if (e.cycleAt && s.t >= e.cycleAt) {
    e.cycleAt = 0; e.cycles = (e.cycles || 0) + 1; s.stats.cycles = (s.stats.cycles || 0) + 1;
    const old = e.freq; e.freq = FREQS.filter((q) => q !== old)[Math.floor(rand(0, FREQS.length - 1))];
    if (e.scanned) { e.scanned = false; e.scanProg = RESCAN_HEAD; } // Science already has the profile: a short rescan
    if (s.sci.scan === e.id) s.sci.scan = null; // Science has to start the rescan
    addLog(s, `${e.name} shields back up on a new frequency. Rescan needed`);
    tell(s, 'science', `!Rescan ${e.name}: new shield frequency`); tell(s, 'tactical', `${e.name} changed shield frequency`);
    return;
  }
  if (!e.broke || e.cycleAt || e.dead || s.t - e.lastHit < SHIELD_REGEN_WAIT) return;
  e.broke = false;
  if ((e.cycles || 0) >= (CYCLES[e.type] || 0)) return;
  e.cycleAt = s.t + 2;
  addLog(s, `${e.name} cycling shield frequency`);
  tell(s, 'science', `!${e.name} is cycling shield frequency`); tell(s, 'tactical', `${e.name} is cycling shield frequency`);
}

export function damageShip(s, dmg, from) {
  s.stats.hits++;
  dmg = Math.round(dmg * s.balance.dmg);
  const facing = Math.abs(angDiff(s.ship.h, bearing(s.ship, from))) <= Math.PI / 2 ? 'front' : 'aft';
  let rem = dmg;
  if (s.shields.up) {
    const a = Math.min(s.shields[facing], rem); s.shields[facing] -= a; rem -= a;
    if (a > 0) s.fx.push({ k: 'shield', side: facing, until: s.t + 0.45, d: 0.45 });
  }
  if (rem > 0) {
    s.hull = Math.max(0, s.hull - rem); s.ship.lastHullHit = s.t;
    const k = SYSTEMS[Math.floor(rand(0, 4))];
    s.sys[k].dmg = Math.min(100, s.sys[k].dmg + rem * 0.8);
    addLog(s, `Hull hit, ${facing} side. ${k} damaged`);
    // A badly hurt ship loses systems for a moment with each hit.
    if (s.hull < 50 && s.hull > 0 && Math.random() < 0.35) {
      s.sys[k].offlineUntil = Math.max(s.sys[k].offlineUntil, s.t + 4);
      addLog(s, `${k} knocked offline!`);
    }
    if (s.hull < 25 && s.hull > 0 && !s.hullCritical) {
      s.hullCritical = true; addLog(s, 'HULL CRITICAL');
      for (const r of ['helm', 'tactical', 'engineering', 'science', 'captain']) tell(s, r, '%HULL CRITICAL');
    }
    if (rem > 5 && Math.random() < 0.3) startFire(s, k);
    if (s.hull <= 0) { s.over = { result: 'destroyed', at: s.t }; addLog(s, 'Ship destroyed'); }
  } else addLog(s, `${facing === 'front' ? 'Front' : 'Aft'} shield hit`);
}

export function startFire(s, k) {
  if (s.sys[k].fire) return;
  s.sys[k].fire = true; s.sys[k].fireProg = 0; s.stats.fires++; addLog(s, `FIRE in ${k}!`);
}

// ---------------------------------------------------------------- step
export function step(s, dt) {
  if (s.over) return;
  s.t += dt;
  const ship = s.ship;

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
    if (k === 'hull') { // patching the hull: only between hits, and only back up to HULL_PATCH
      if (s.t - (ship.lastHullHit || -99) > HULL_PATCH_WAIT && s.hull < HULL_PATCH) s.hull = Math.min(HULL_PATCH, s.hull + HULL_PATCH_RATE * dt);
      if (s.hull > 35) s.hullCritical = false; // the alarm can sound again if we drop back under 25
      continue;
    }
    const y = s.sys[k];
    if (y.fire) { y.fireProg += dt / 8; if (y.fireProg >= 1) { y.fire = false; y.fireProg = 0; addLog(s, `Fire in ${k} out`); } }
    else y.dmg = Math.max(0, y.dmg - 2 * dt);
  }

  // movement (frozen while docked)
  if (s.dock.docked) { ship.v = 0; ship.turn = 0; }
  else {
    ship.h += ship.turn * 1.4 * f(s, 'engines') * dt;
    const targetV = ship.throttle * 70 * f(s, 'engines');
    ship.v += clamp(targetV - ship.v, -30 * dt, 30 * dt);
    ship.x += Math.cos(ship.h) * ship.v * dt;
    ship.y += Math.sin(ship.h) * ship.v * dt;
  }

  // debris collisions
  for (const d of s.debris) {
    const gap = dist(ship, d) - (d.r + 14);
    if (gap < 0) {
      const a = bearing(d, ship);
      ship.x = d.x + Math.cos(a) * (d.r + 15); ship.y = d.y + Math.sin(a) * (d.r + 15);
      if (s.t > ship.bumpAt) {
        // Only a real impact hurts; scraping along a rock at low speed just stops you.
        const speed = Math.abs(ship.v);
        ship.bumpAt = s.t + 1; ship.lastBump = s.t; ship.v *= 0.3;
        if (speed > 12) { damageShip(s, Math.round(speed / 5), d); addLog(s, 'Collision with debris!'); }
      }
    }
  }

  // docking with the relay
  if (s.relay && s.mission && s.mission.dockAllowed) {
    const close = dist(ship, s.relay) < s.relay.r + 55;
    if (!s.dock.docked) {
      if (close && ship.v < DOCK_SPEED && !s.shields.up) {
        if (s.dock.prog === 0) addLog(s, 'Docking clamps engaging…');
        s.dock.prog = Math.min(1, s.dock.prog + dt / 5);
        if (s.dock.prog >= 1) { s.dock.docked = true; ship.throttle = 0; addLog(s, `Docked. ${(s.mission && s.mission.dockLabel) || 'Transferring'}`); }
      } else s.dock.prog = Math.max(0, s.dock.prog - dt / 2);
    }
  }

  // jump
  if (ship.spoolUntil) {
    if (eff(s, 'engines') < 3) { ship.spoolUntil = 0; addLog(s, 'Jump aborted: engine power too low'); }
    else if (s.t >= ship.spoolUntil) {
      // The drive fires: our ship streaks away and is gone for half a second, then arrives at the far end.
      ship.spoolUntil = 0; ship.goneUntil = s.t + 0.5; s.torps = [];
      s.sci.plot = newPlot(); s.tac.lock = null; s.tac.lockProg = 0; // coordinates used up: nobody can queue a second jump mid-transit
      s.fx.push({ k: 'jumpout', x: ship.x, y: ship.y, h: ship.h, type: 'player', until: s.t + 1.1, d: 1.1 });
    }
  }
  if (ship.goneUntil && s.t >= ship.goneUntil) {
    ship.goneUntil = 0; ship.spoolUntil = 0;
    {
      s.torps = []; s.sci.plot = newPlot(); s.tac.lock = null; s.tac.lockProg = 0; s.sci.scan = null;
      if (s.mission) missionOnJump(s);
      else {
        const a = rand(0, Math.PI * 2);
        ship.x += Math.cos(a) * 3000; ship.y += Math.sin(a) * 3000;
        for (const e of s.enemies) { e.dead = true; e.respawnAt = s.t + 15; }
        addLog(s, 'Jump complete. Contacts lost');
      }
      ship.arriveAt = s.t; s.fx.push({ k: 'jumpin', x: ship.x, y: ship.y, h: ship.h, type: 'player', until: s.t + 1, d: 1 });
    }
  }

  // shields
  if (s.shields.up) {
    const m = shieldMax(s), r = 0.5 * eff(s, 'shields') * dt;
    for (const side of ['front', 'aft']) s.shields[side] = Math.min(m, s.shields[side] + r);
  }

  // tactical charge and tubes
  s.tac.beamCharge = Math.min(100, s.tac.beamCharge + 25 * f(s, 'weapons') * dt);
  for (const tube of s.tac.tubes) {
    if (tube.state === 'loading') { tube.prog += dt / (6 / f(s, 'weapons')); if (tube.prog >= 1) { tube.state = 'loaded'; tube.prog = 1; } }
  }
  const locked = liveEnemy(s, s.tac.lock);
  if (locked) {
    if (dist(ship, locked) > LOCK_RANGE) s.tac.lockProg = 0;
    else s.tac.lockProg = Math.min(1, s.tac.lockProg + dt / (locked.scanned ? 1 : 4));
  }

  // science scan (enemy or relay)
  const range = sensorRange(s);
  if (s.sci.scan === 'RELAY' && s.relay && !s.relay.scanned && dist(ship, s.relay) <= range) {
    s.relay.scanProg = Math.min(1, s.relay.scanProg + (dt / 6) * f(s, 'sensors'));
    if (s.relay.scanProg >= 1) { s.relay.scanned = true; s.sci.scan = null; addLog(s, `Scan complete: ${s.relay.lifeSigns} life signs aboard the relay`); }
  }
  // search sites (a mission's points of interest): the finding is hidden until Science scans it
  const site = (s.sites || []).find((x) => x.id === s.sci.scan && !x.hidden && !x.scanned);
  if (site && dist(ship, site) <= range) {
    site.scanProg = Math.min(1, site.scanProg + (dt / (site.secs || 5)) * f(s, 'sensors'));
    if (site.scanProg >= 1) {
      // A mission can hand out findings in a fixed order (s.siteQueue) whichever signal is scanned, so the story
      // always unfolds the same way.
      if (site.found == null && s.siteQueue && s.siteQueue.length) { site.tag = s.siteQueue.shift(); site.found = site.tag.found; }
      site.scanned = true; site.at = s.t; s.sci.scan = null; addLog(s, `Scan complete: ${site.name}. ${site.found}`);
    }
  }
  const fscan = liveFriendly(s, s.sci.scan);
  if (fscan && !fscan.scanned && dist(ship, fscan) <= range) {
    fscan.scanProg = Math.min(1, fscan.scanProg + (dt / 4) * f(s, 'sensors'));
    if (fscan.scanProg >= 1) { fscan.scanned = true; s.sci.scan = null; addLog(s, `Scan complete: ${fscan.name}. ${fscan.cargo || 'Nothing unusual aboard'}`); }
  }
  const scanning = liveEnemy(s, s.sci.scan);
  if (scanning && !scanning.scanned && dist(ship, scanning) <= range) {
    scanning.scanProg = Math.min(1, scanning.scanProg + (dt / 6) * f(s, 'sensors'));
    if (scanning.scanProg >= 1) { scanning.scanned = true; addLog(s, `Scan complete: ${scanning.name} shield frequency ${scanning.freq}`); }
  }
  // hidden contacts show up once inside sensor range
  for (const e of s.enemies) if (e.hidden && !e.cloaked && !e.dead && dist(ship, e) <= range * 0.9) { e.hidden = false; addLog(s, 'Science: contact hiding in the debris!'); }

  // free play respawns
  if (s.mode === 'free') {
    const respawn = s.enemies.filter((e) => e.dead && s.t >= e.respawnAt);
    if (respawn.length) {
      s.enemies = s.enemies.filter((e) => !respawn.includes(e));
      for (let i = 0; i < respawn.length; i++) spawnEnemy(s, 'frigate', { range: 1000 });
      addLog(s, 'New contact on sensors');
    }
  }

  // friendly ships: fly the route, then hold; slide around rocks; shields come back when not under fire
  for (const fr of s.friendlies) {
    if (fr.dead || fr.hidden) continue;
    const wp = fr.route[0];
    if (wp) {
      const d = dist(fr, wp), rep = avoidance(s, fr, 80);
      const want = Math.atan2(Math.sin(bearing(fr, wp)) + rep.y * 1.5, Math.cos(bearing(fr, wp)) + rep.x * 1.5);
      fr.h += clamp(angDiff(fr.h, want), -1.2 * dt, 1.2 * dt);
      fr.v = Math.min(fr.speed, d * 0.6 + 6);
      if (d < 25) fr.route.shift();
    } else fr.v = Math.max(0, fr.v - 20 * dt);
    fr.x += Math.cos(fr.h) * fr.v * dt; fr.y += Math.sin(fr.h) * fr.v * dt;
    for (const rock of s.debris) { const rr = rock.r + 30, dd = dist(fr, rock); if (dd < rr) { const a = bearing(rock, fr); fr.x = rock.x + Math.cos(a) * rr; fr.y = rock.y + Math.sin(a) * rr; } }
    if (s.t - fr.lastHit > 4) fr.shield = Math.min(fr.maxShield, fr.shield + 3 * dt);
    // armed friendlies (an escort or patrol) beam the nearest Ironwake ship in range, boarding shuttles first
    if (fr.armed && s.t >= (fr.fireAt || 0)) {
      const foes = s.enemies.filter((e) => !e.dead && !e.dormant && !e.hidden && !e.held && !e.passive && dist(fr, e) < 480);
      const tgt = foes.sort((a, b) => (b.type === 'pod') - (a.type === 'pod') || dist(fr, a) - dist(fr, b))[0];
      if (tgt) {
        fr.fireAt = s.t + (fr.rate || 2.6);
        s.fx.push({ k: 'beam', x1: fr.x, y1: fr.y, x2: tgt.x, y2: tgt.y, until: s.t + 0.3 });
        damageEnemy(s, tgt, tgt.type === 'pod' ? 99 : (fr.dmg || 9), true);
      }
    }
  }

  // enemies
  for (const e of s.enemies) {
    if (e.dead || e.dormant) continue;
    const T = TYPES[e.type];
    if (e.fleeing) {
      if (e.fleeAt == null) e.fleeAt = s.t;
      // Story characters jump out rather than limping off-screen: 5.5 s running, then the drive spools for
      // 1.4 s (the ship glows and stretches, speeding up), then it's gone in a streak of light.
      const spool = e.escapes && s.t - e.fleeAt > 5.5 ? Math.min(1, (s.t - e.fleeAt - 5.5) / 1.4) : 0;
      const turn = clamp(angDiff(e.h, bearing(ship, e)), -1.2 * dt, 1.2 * dt); e.h += spool ? 0 : turn;
      const v = 90 * (1 + spool * spool * 5); e.x += Math.cos(e.h) * v * dt; e.y += Math.sin(e.h) * v * dt;
      e.jumping = spool;
      if (spool >= 1) {
        e.dead = true; e.respawnAt = Infinity; e.escaped = true;
        s.fx.push({ k: 'jumpout', x: e.x, y: e.y, h: e.h, type: e.type, eid: e.id, until: s.t + 1.1, d: 1.1 }); addLog(s, `${e.name} jumped away`);
      } else if (dist(ship, e) > 1800) { e.dead = true; e.respawnAt = Infinity; e.escaped = true; addLog(s, `${e.name} has left sensor range`); }
      continue;
    }
    if (e.held) { if (s.t - e.lastHit > 4) e.shield = Math.min(e.maxShield, e.shield + 3 * dt); continue; } // surrendered: powered down, holding position
    shieldCycle(s, e);
    const tg = targetOf(s, e);
    if (e.type === 'pod') { // boarding shuttle: straight at the target, latch on at contact
      const a = bearing(e, tg); e.h = a; e.x += Math.cos(a) * T.speed * dt; e.y += Math.sin(a) * T.speed * dt;
      if (dist(e, tg) < 30) {
        e.dead = true; e.respawnAt = Infinity;
        if (s.tac.lock === e.id) { s.tac.lock = null; s.tac.lockProg = 0; }
        if (tg === ship) {
          const k = SYSTEMS[Math.floor(rand(0, SYSTEMS.length))];
          s.stats.boarded = (s.stats.boarded || 0) + 1; startFire(s, k); damageShip(s, 6, e);
          addLog(s, `Boarding party aboard! Sabotage in ${k}`); flashAll(s, 'BOARDED!');
        } else { damageFriendly(s, tg, 40); addLog(s, `Boarders latched onto ${tg.name}!`); }
      }
      continue;
    }
    if (T.speed > 0) {
      // Fly a maneuver (circle, strafing run, flank, stand off, break away), steering with a real turn rate
      // and pushing away from anything we're about to hit.
      const goal = e.passive && !e.fleeing ? { x: e.x + Math.cos(bearing(e, tg)) * 5, y: e.y + Math.sin(bearing(e, tg)) * 5, sp: 0.05 } : maneuver(s, e, T, tg, dt); // holding fire: hold position
      let vx = goal.x - e.x, vy = goal.y - e.y; const gd = Math.hypot(vx, vy) || 1; vx /= gd; vy /= gd;
      const rep = avoidance(s, e, e.type === 'cruiser' ? 140 : 90); vx += rep.x * 1.8; vy += rep.y * 1.8;
      const miss = keepClear(s, e); vx += miss.x; vy += miss.y; // don't fly into our ship
      e.h += clamp(angDiff(e.h, Math.atan2(vy, vx)), -(T.turn || 1.5) * dt, (T.turn || 1.5) * dt);
      const sp = T.speed * goal.sp * (gd < 70 ? Math.max(0.3, gd / 70) : 1);
      e.vx = Math.cos(e.h) * sp; e.vy = Math.sin(e.h) * sp;
      e.x += e.vx * dt; e.y += e.vy * dt;
      // enemies fly around debris too: slide along the rock instead of through it
      for (const rock of s.debris) {
        const rr = rock.r + (e.type === 'cruiser' ? 40 : 22), dd = dist(e, rock);
        if (dd < rr) { const a = bearing(rock, e); e.x = rock.x + Math.cos(a) * rr; e.y = rock.y + Math.sin(a) * rr; }
      }
    } else e.h = bearing(e, tg);
    if (s.t - e.lastHit > SHIELD_REGEN_WAIT) e.shield = Math.min(e.maxShield, e.shield + Math.max(3, e.maxShield / 15) * dt);
    if (e.passive) continue;
    // Wind-up: TORP_ARM seconds before launch the enemy is visibly "arming" (Science can call it).
    // Only one enemy launch per TORP_SPACING seconds, reserved when the wind-up starts.
    // No point-blank shots: a torpedo always flies long enough for a callout.
    if (!e.armed && s.t >= e.fireAt - TORP_ARM && dist(e, tg) < 900 && dist(e, tg) > 250) {
      if (s.t + TORP_ARM < s.nextEnemyTorp) e.fireAt = s.nextEnemyTorp + rand(0.5, 2);
      else { e.armed = true; e.fireAt = s.t + TORP_ARM; s.nextEnemyTorp = e.fireAt + TORP_SPACING; }
    }
    if (e.armed && s.t >= e.fireAt) {
      e.armed = false;
      e.fireAt = s.t + rand(T.torp[0], T.torp[1]);
      if (dist(e, tg) >= 900 || dist(e, tg) <= 200) continue; // target slipped away or got too close during the wind-up
      const tt = dist(e, tg) / ENEMY_TORP_SPEED, tv = tg.v || 0;
      const ax = tg.x + Math.cos(tg.h) * tv * tt, ay = tg.y + Math.sin(tg.h) * tv * tt;
      s.torps.push({ id: nextId++, owner: 'enemy', x: e.x, y: e.y, h: Math.atan2(ay - e.y, ax - e.x), life: 14, dmg: T.torpDmg, from: { x: e.x, y: e.y }, at: tg === ship ? null : tg.id });
      addLog(s, `${e.name}: torpedo launched`);
    }
    if (T.beam && s.t >= e.beamAt && dist(e, tg) < (T.beamR || 500)) {
      e.beamAt = s.t + T.beam;
      if (tg === ship) damageShip(s, T.beamDmg, e); else damageFriendly(s, tg, T.beamDmg * (e.type === 'cruiser' ? 1 : 0.4)); // light beams barely scratch a hauler's armor
      s.fx.push({ k: 'ebeam', x1: e.x, y1: e.y, x2: tg.x, y2: tg.y, until: s.t + 0.35 });
    }
  }

  collide(s);

  // torpedoes
  for (const p of s.torps) {
    p.life -= dt;
    const rock = s.debris.find((d) => dist(p, d) < d.r + 4);
    if (rock) { p.life = 0; s.fx.push({ k: 'boom', x: p.x, y: p.y, until: s.t + 0.5, d: 0.5 }); if (p.owner === 'enemy') addLog(s, 'Enemy torpedo hit debris'); continue; }
    if (p.owner === 'ship') {
      const e = s.enemies.find((x) => x.id === p.target && !x.dead);
      if (e) p.h += clamp(angDiff(p.h, bearing(p, e)), -2 * dt, 2 * dt);
      p.x += Math.cos(p.h) * 160 * dt; p.y += Math.sin(p.h) * 160 * dt;
      if (e && dist(p, e) < 30) {
        p.life = 0;
        if (p.dodge) addLog(s, 'Torpedo missed. Target evaded');
        else { damageEnemy(s, e, 35); s.fx.push({ k: 'boom', x: p.x, y: p.y, until: s.t + 0.6, d: 0.6 }); }
      }
    } else {
      p.x += Math.cos(p.h) * ENEMY_TORP_SPEED * dt; p.y += Math.sin(p.h) * ENEMY_TORP_SPEED * dt;
      const hitF = s.friendlies.find((fr) => !fr.dead && !fr.hidden && dist(p, fr) < 34);
      if (hitF) { p.life = 0; damageFriendly(s, hitF, p.dmg); s.fx.push({ k: 'boom', x: p.x, y: p.y, until: s.t + 0.6, d: 0.6 }); continue; }
      if (dist(p, ship) < TORP_HIT_R) {
        p.life = 0;
        if (s.t < ship.evadeUntil) { s.stats.dodged++; addLog(s, 'Torpedo dodged!'); tell(s, 'helm', '@ok|DODGED|Torpedo missed us'); }
        else {
          damageShip(s, p.dmg || 18, p.from); s.fx.push({ k: 'boom', x: p.x, y: p.y, until: s.t + 0.6, d: 0.6 });
          // Teach the timing: an evade that ran out just before the hit was too early.
          ship.lastHitAt = s.t;
          if (ship.evadeUntil && s.t - ship.evadeUntil < 1.5) tell(s, 'helm', '@bad|HIT|Evade was too early. Press it on "1"');
          else tell(s, 'helm', '@bad|HIT|No evade. Press Evade on "1"');
        }
      }
    }
  }
  s.torps = s.torps.filter((p) => p.life > 0);
  s.fx = s.fx.filter((x) => x.until > s.t);
  for (const f of s.fx) if (!f.id) f.id = (s.fxSeq = (s.fxSeq || 0) + 1);

  if (s.mission) missionStep(s, dt);
}

// ------------------------------------------------------------- snapshot
// Compact copy for the network, numbers rounded. Every station gets the same
// snapshot; each screen shows only what its role is allowed to see.
export function snapshot(s) {
  const r1 = (n) => Math.round(n * 10) / 10, r0 = Math.round;
  const ship = s.ship, m = s.mission;
  const plotHidden = eff(s, 'sensors') < 2 || s.t < s.sci.scrambleUntil;
  return {
    t: r1(s.t), mode: s.mode, over: s.over, deb: s.deb || null, gid: s.gid, k: { torpSpeed: ENEMY_TORP_SPEED, evade: EVADE_TIME, hitR: TORP_HIT_R, torpDetect: torpDetect(s), botSci: !!s.botSci },
    ship: { x: r1(ship.x), y: r1(ship.y), h: Math.round(ship.h * 1000) / 1000, v: r1(ship.v), turn: ship.turn, throttle: ship.throttle,
      evading: s.t < ship.evadeUntil, evadeIn: r1(Math.max(0, ship.evadeReadyAt - s.t)), spool: ship.spoolUntil ? r1(ship.spoolUntil - s.t) : 0,
      // The sim stops when the mission ends, so a jump caught mid-stretch would freeze behind the end screen: settle it.
      jumping: !s.over && ship.spoolUntil && ship.spoolUntil - s.t < 1.4 ? r1(1 - (ship.spoolUntil - s.t) / 1.4) : 0, gone: !s.over && !!ship.goneUntil,
      arrive: !s.over && ship.arriveAt != null && s.t - ship.arriveAt < 0.9 ? r1((s.t - ship.arriveAt) / 0.9) : 1 },
    power: s.power,
    sys: Object.fromEntries(SYSTEMS.map((k) => [k, { dmg: r0(s.sys[k].dmg), heat: r0(s.sys[k].heat), off: r1(Math.max(0, s.sys[k].offlineUntil - s.t)), fire: s.sys[k].fire, fireProg: r1(s.sys[k].fireProg), max: maxPips(s, k), eff: eff(s, k), fx: effectText(s, k) }])),
    teams: s.teams,
    coolant: { charges: s.coolant.charges, next: s.coolant.nextAt ? r0(s.coolant.nextAt - s.t) : 0 },
    shields: { front: r0(s.shields.front), aft: r0(s.shields.aft), up: s.shields.up, max: shieldMax(s) },
    hull: r0(s.hull),
    tac: { lock: s.tac.lock, lockProg: r1(s.tac.lockProg), freq: s.tac.freq, beam: r0(s.tac.beamCharge), tubes: s.tac.tubes.map((t) => ({ state: t.state, prog: r1(t.prog) })), torps: s.tac.torps },
    sci: { scan: s.sci.scan, screen: s.sci.screen, range: sensorRange(s),
      plot: { dials: s.sci.plot.dials, ready: s.sci.plot.ready, target: plotHidden ? null : s.sci.plot.target, why: plotHidden ? (s.t < s.sci.scrambleUntil ? 'Jump interference. Readings unstable' : 'Sensors too weak. Need Sensors at 2+') : null } },
    enemies: s.enemies.filter((e) => !e.dead && !e.hidden).map((e) => ({ id: e.id, type: e.type, name: e.name, x: r0(e.x), y: r0(e.y), h: r1(e.h), shield: r0(e.shield), hull: r0(e.hull), maxHull: e.maxHull, maxShield: e.maxShield, scanned: e.scanned, rescan: !e.scanned && !!e.cycles, scanProg: r1(e.scanProg), freq: e.scanned ? e.freq : null, passive: e.passive || e.fleeing, jumping: e.jumping && !s.over ? r1(e.jumping) : 0, arrive: !s.over && e.arriveAt != null && s.t - e.arriveAt < 0.9 ? r1((s.t - e.arriveAt) / 0.9) : 1, status: e.surrender ? 'surrendering' : e.fleeing ? 'retreating' : e.passive ? 'holding fire' : null, arming: !!e.armed })),
    // Enemy torpedoes only show up once inside detection range (set by Engineering's sensor power).
    friendlies: s.friendlies.filter((fr) => !fr.hidden).map((fr) => ({ id: fr.id, type: fr.type, name: fr.name, side: fr.side, x: r1(fr.x), y: r1(fr.y), h: Math.round(fr.h * 1000) / 1000, v: r1(fr.v),
      hull: Math.round(fr.hull), maxHull: fr.maxHull, shield: Math.round(fr.shield), maxShield: fr.maxShield, dead: fr.dead, scanned: fr.scanned, scanProg: Math.round(fr.scanProg * 100) / 100, cargo: fr.scanned ? fr.cargo : null, tint: fr.tint })),
    shuttle: s.shuttle ? { x: r1(s.shuttle.x), y: r1(s.shuttle.y), h: Math.round((s.shuttle.h || 0) * 100) / 100, label: s.shuttle.label || null, kind: s.shuttle.kind || 'iw' } : null,
    torps: s.torps.filter((p) => p.owner !== 'enemy' || dist(p, ship) <= torpDetect(s)).map((p) => ({ id: p.id, o: p.owner === 'ship' ? 's' : 'e', x: r1(p.x), y: r1(p.y), h: Math.round(p.h * 1000) / 1000, life: r1(p.life) })),
    fx: s.fx.map((x) => ({ ...x, until: undefined, x: x.x != null ? r0(x.x) : undefined, y: x.y != null ? r0(x.y) : undefined })),
    debris: s.debris,
    // a private message for one station only (the other phones and the main screen ignore it); shown for 75 seconds
    whisper: s.whisper && s.t - s.whisper.at < 75 ? { to: s.whisper.to, from: s.whisper.from, text: s.whisper.text } : null,
    sites: (s.sites || []).filter((x) => !x.hidden).map((x) => ({ id: x.id, x: x.x, y: x.y, name: x.name, scanned: x.scanned, scanProg: r1(x.scanProg), found: x.scanned ? x.found : null })),
    relay: s.relay && { x: s.relay.x, y: s.relay.y, r: s.relay.r, name: s.relay.name, model: s.relay.model, scanned: s.relay.scanned, scanProg: r1(s.relay.scanProg), lifeSigns: s.relay.scanned ? s.relay.lifeSigns : null },
    dock: { prog: r1(s.dock.prog), docked: s.dock.docked, transfer: r1(s.dock.transfer), allowed: !!(m && m.dockAllowed), dist: s.relay ? r0(dist(ship, s.relay) - s.relay.r) : null },
    comms: s.comms && { ...s.comms, left: s.comms.expires ? Math.max(0, Math.ceil(s.comms.expires - s.t)) : null },
    lastComms: !s.comms && s.lastComms && s.t < s.lastComms.until ? { from: s.lastComms.from, text: s.lastComms.text } : null,
    mission: m && { title: m.title, num: m.num, beat: m.beat, objective: m.objective, flash: m.flash, jumpAllowed: !!m.jumpAllowed },
    log: s.log,
    stats: s.stats,
  };
}

// A search site: a point Science can scan to reveal what's there (found). Missions read site.scanned.
export function addSite(s, { x, y, name, found, secs = 5, hidden = false }) {
  const st = { id: 'S' + (s.sites.length + 1), x, y, name, found, secs, hidden, scanned: false, scanProg: 0 };
  s.sites.push(st); return st;
}

// Send a private message to one station's phone (it never shows on the main screen).
export function whisper(s, to, from, text) {
  s.whisper = { to, from, text, at: s.t }; // the phone flashes and pulses its Comms tab itself
}

// ---- flight: maneuvers, avoidance, collisions

// Collision sizes (world units) by ship type. Stations use their docking radius plus a margin.
const BODY_R = { player: 26, frigate: 20, destroyer: 28, cruiser: 52, platform: 20, corvette: 22, gunboat: 30, freighter: 28, flagship: 56 };
const bodyR = (o) => (o === undefined ? 0 : BODY_R[o.type] || 24);

// Everything solid in space right now: our ship, awake enemies (not boarding shuttles), friendly ships, the station.
function bodies(s) {
  const out = [{ o: s.ship, r: BODY_R.player, me: true }];
  for (const e of s.enemies) if (!e.dead && !e.dormant && !e.hidden && e.type !== 'pod') out.push({ o: e, r: bodyR(e), enemy: true, fixed: e.type === 'platform' });
  for (const f of s.friendlies) if (!f.dead && !f.hidden) out.push({ o: f, r: bodyR(f), friend: true });
  if (s.relay) out.push({ o: s.relay, r: s.relay.r + 35 - BODY_R.player, fixed: true, station: true });
  return out;
}

// A push away from whatever is closer than `margin` past touching. Stronger the closer it is.
function avoidance(s, self, margin) {
  let x = 0, y = 0;
  const me = bodyR(self);
  for (const b of bodies(s)) {
    if (b.o === self) continue;
    const reach = me + b.r + (b.station ? margin * 1.6 : margin), d = dist(self, b.o);
    if (d >= reach || d < 0.01) continue;
    const k = (1 - d / reach) ** 2, a = bearing(b.o, self);
    x += Math.cos(a) * k; y += Math.sin(a) * k;
  }
  return { x, y };
}

// Enemy pilots look ahead: if their course and ours meet within a couple of seconds, they veer off to the side
// that is already opening up. Bumps still happen when our Helm turns into them, but they stop flying straight at us.
const RUN_LANE = 190;        // strafing runs pass this far to the side of our ship
const CLEAR_DIST = 150;      // how near a predicted pass may come before they swerve
const CLEAR_LOOK = 2.5;      // seconds ahead they look
function keepClear(s, e) {
  const sh = s.ship, px = e.x - sh.x, py = e.y - sh.y;
  const rvx = (e.vx || 0) - Math.cos(sh.h) * sh.v, rvy = (e.vy || 0) - Math.sin(sh.h) * sh.v, v2 = rvx * rvx + rvy * rvy;
  if (v2 < 1) return { x: 0, y: 0 };
  const tc = clamp(-(px * rvx + py * rvy) / v2, 0, CLEAR_LOOK);
  const cx = px + rvx * tc, cy = py + rvy * tc, dmin = Math.hypot(cx, cy);
  if (dmin >= CLEAR_DIST || (tc === 0 && Math.hypot(px, py) > CLEAR_DIST)) return { x: 0, y: 0 };
  // push toward the side the closest point already lies on (or sideways if dead on)
  let nx = cx, ny = cy; if (dmin < 1) { nx = -rvy; ny = rvx; }
  const n = Math.hypot(nx, ny) || 1, k = (1 - dmin / CLEAR_DIST) * 3 * (1 - 0.5 * tc / CLEAR_LOOK);
  return { x: nx / n * k, y: ny / n * k };
}

// Pick and fly maneuvers so ships don't just circle. Each one returns a point to steer at and a speed factor.
function maneuver(s, e, T, tg, dt) {
  let M = e.man;
  if (!M || s.t > M.until || M.done) {
    const w = T.moves || { orbit: 1 }, keys = Object.keys(w), sum = keys.reduce((a, k) => a + w[k], 0);
    let r = Math.random() * sum, k = keys[0];
    for (const key of keys) { r -= w[key]; if (r <= 0) { k = key; break; } }
    const d = dist(e, tg);
    if (k === 'run' && d < 360) k = 'orbit'; // too close to line up a pass
    M = e.man = { k, until: s.t + rand(5, 10), rf: rand(0.75, 1.25), side: Math.random() < 0.5 ? 1 : -1 };
    if (k === 'orbit' && Math.random() < 0.35) e.orbitDir *= -1; // switch direction now and then
    if (k === 'run') { M.a = bearing(e, tg); M.until = s.t + 9; }
  }
  switch (M.k) {
    case 'run': { // strafing pass: line up beside the target, blow past it, then swing back around
      const perp = M.a + M.side * Math.PI / 2;
      if (!M.passed) {
        if (dist(e, tg) < RUN_LANE + 60) M.passed = true;
        return { x: tg.x + Math.cos(perp) * RUN_LANE, y: tg.y + Math.sin(perp) * RUN_LANE, sp: 1.3 };
      }
      const out = { x: tg.x + Math.cos(M.a) * 480 + Math.cos(perp) * RUN_LANE, y: tg.y + Math.sin(M.a) * 480 + Math.sin(perp) * RUN_LANE };
      if (dist(e, out) < 80) M.done = true;
      return { ...out, sp: 1.2 };
    }
    case 'flank': { // get behind the target, where its forward guns can't follow
      const back = (tg.h || 0) + Math.PI + M.side * 0.5, r = T.orbitR * 0.85;
      return { x: tg.x + Math.cos(back) * r, y: tg.y + Math.sin(back) * r, sp: 1.1 };
    }
    case 'standoff': { // hang back at long range and lob torpedoes
      const a = bearing(tg, e), r = 700;
      return { x: tg.x + Math.cos(a + M.side * 0.25) * r, y: tg.y + Math.sin(a + M.side * 0.25) * r, sp: 0.8 };
    }
    case 'break': { // just took a hard hit: veer away hard, then come back in
      const a = bearing(tg, e) + M.side * 1.1;
      return { x: e.x + Math.cos(a) * 400, y: e.y + Math.sin(a) * 400, sp: 1.35 };
    }
    default: { // circle the target, at a radius that varies from one orbit to the next
      e.orbitAng += e.orbitDir * T.orbitW * dt;
      const r = T.orbitR * (M.rf || 1);
      return { x: tg.x + Math.cos(e.orbitAng) * r, y: tg.y + Math.sin(e.orbitAng) * r, sp: 1 };
    }
  }
}

// Ships and stations are solid: overlapping bodies get pushed apart. A real impact on our ship hurts both sides.
function collide(s) {
  const B = bodies(s), ship = s.ship;
  for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
    const a = B[i], b = B[j];
    if (a.fixed && b.fixed) continue;
    const d = dist(a.o, b.o), min = a.r + b.r;
    if (d >= min || d < 0.01) continue;
    const ang = bearing(a.o, b.o), over = min - d;
    // heavier ships move less; stations don't move at all
    const wa = a.fixed ? 0 : b.fixed ? 1 : b.r / (a.r + b.r), wb = 1 - wa;
    a.o.x -= Math.cos(ang) * over * wa; a.o.y -= Math.sin(ang) * over * wa;
    b.o.x += Math.cos(ang) * over * wb; b.o.y += Math.sin(ang) * over * wb;
    if (!(a.me || b.me)) continue;
    const other = a.me ? b : a;
    if (s.t <= ship.bumpAt) continue;
    const ov = other.o.vx != null ? { x: other.o.vx, y: other.o.vy } : { x: Math.cos(other.o.h || 0) * (other.o.v || 0), y: Math.sin(other.o.h || 0) * (other.o.v || 0) };
    const rel = Math.hypot(Math.cos(ship.h) * ship.v - ov.x, Math.sin(ship.h) * ship.v - ov.y);
    ship.bumpAt = s.t + 1; ship.lastBump = s.t; ship.v *= 0.3;
    if (rel > 20) {
      const dmg = Math.round(rel / 6);
      damageShip(s, dmg, other.o);
      if (other.enemy) damageEnemy(s, other.o, dmg, true); else if (other.friend) damageFriendly(s, other.o, dmg);
      addLog(s, `Collision with ${other.station ? s.relay.name : other.o.name}!`);
    }
  }
}

// ---- explosions and jumps

// A ship blown apart. Big ships go in stages: a chain of smaller blasts across the hull, then the main one.
// eid: the ship's id on the 3D layer, so its model can tumble apart under the blast.
function explode(s, o, eid) {
  const r = bodyR(o), big = o.type === 'cruiser';
  const base = { type: o.type, h: o.h || 0, eid, r };
  if (big) {
    for (let i = 0; i < 4; i++) {
      const a = rand(0, Math.PI * 2), d = rand(0.3, 0.9) * r, wait = 0.15 + i * 0.28;
      s.fx.push({ k: 'boom', x: o.x + Math.cos(a) * d, y: o.y + Math.sin(a) * d, r: r * 0.45, small: true, wait, until: s.t + wait + 0.7, d: 0.7 });
    }
    s.fx.push({ k: 'boom', x: o.x, y: o.y, ...base, big: true, wait: 1.25, until: s.t + 1.25 + 2.2, d: 2.2 });
  } else s.fx.push({ k: 'boom', x: o.x, y: o.y, ...base, big: true, wait: 0, until: s.t + 1.9, d: 1.9 });
}

// A ship arriving by jump drive: a streak of light that snaps into the ship. Use for anything that "jumps in".
export function jumpIn(s, e) {
  e.arriveAt = s.t;
  s.fx.push({ k: 'jumpin', x: e.x, y: e.y, h: e.h || 0, type: e.type, until: s.t + 1, d: 1 });
}
