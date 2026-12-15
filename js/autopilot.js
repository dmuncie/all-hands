// Autopilot: simple bots that crew empty stations.
// They act only through applyInput, the same door human players use, so they
// follow every rule. They react on a delay and miss sometimes on purpose, and
// they call out what they do so a solo human still feels like part of a crew.
import { applyInput, eff, sensorRange, SYSTEMS, BEAM_RANGE, LOCK_RANGE, ENEMY_TORP_SPEED, EVADE_TIME, TORP_HIT_R, shieldMax, did, torpEta, torpDetect, dist, bearing, angDiff, tell, addLog, HULL_PATCH } from './sim.js';

const ROLE_NAME = { helm: 'Helm', tactical: 'Tactical', engineering: 'Engineering', science: 'Science' };
// Seconds between decisions per station: slow enough to feel human.
const PACE = { helm: 0.25, tactical: 0.45, engineering: 0.6, science: 0.5 };

export function createAutopilot() {
  const mem = { next: {}, sent: {}, evaded: new Set(), told: new Set(), commsSeen: null, commsAt: 0 };

  // Send an input only when it changes, so the bot doesn't spam the sim.
  const set = (s, role, a, v) => {
    const key = role + a, val = JSON.stringify(v);
    if (mem.sent[key] === val) return;
    mem.sent[key] = val;
    applyInput(s, role, a, v);
  };
  const act = (s, role, a, v) => applyInput(s, role, a, v);
  // Tell a human-crewed station something, once per key.
  const say = (s, humans, to, key, text) => {
    if (mem.told.has(key)) return;
    mem.told.add(key);
    if (humans.includes(to)) tell(s, to, text);
    addLog(s, text);
  };

  // Forget what we last sent for a station, so a bot picking a seat back up re-sends everything.
  const reset = (role) => { for (const k of Object.keys(mem.sent)) if (k.startsWith(role)) delete mem.sent[k]; mem.next[role] = 0; };

  // Bot Tactical calls out shield levels and bot Engineering calls out hull, since the main screen
  // no longer shows the numbers. Each level is called once on the way down, re-armed on recovery.
  const levels = (s, key, pct, role, text) => {
    for (const L of [75, 50, 25]) {
      const k = `${key}-${L}`;
      if (pct <= L && !mem.told.has(k)) { mem.told.add(k); addLog(s, text(L)); const t = text(L).replace(/^.*?: /, ''); did(s, role, t[0].toUpperCase() + t.slice(1)); }
      else if (pct >= L + 10) mem.told.delete(k);
    }
  };
  const tick = function (s, autoRoles, humans) {
    if (s.over || !autoRoles.length) return;
    if (autoRoles.includes('tactical') && s.shields.up) {
      const m = shieldMax(s), f = (s.shields.front / m) * 100, a = (s.shields.aft / m) * 100, low = f < a ? 'front' : 'aft';
      levels(s, 'sh', Math.min(f, a), 'tactical', (L) => `Tactical (autopilot): ${low} shields at ${L}%`);
    }
    if (autoRoles.includes('engineering')) levels(s, 'hull', s.hull, 'engineering', (L) => `Engineering (autopilot): hull at ${L}%`);
    // (Bot Science's torpedo countdown is drawn on Helm's screen itself; see station.js.)
    for (const role of autoRoles) {
      if ((mem.next[role] || 0) > s.t) continue;
      mem.next[role] = s.t + PACE[role] * (0.8 + Math.random() * 0.4);
      BOTS[role](s, { set, act, say: (to, key, text) => say(s, humans, to, key, text), mem, humans });
    }
  };
  tick.reset = reset;
  return tick;
}

// ------------------------------------------------------------- helpers
const beat = (s) => (s.mission ? s.mission.beat : 'free');
// Seconds to read a hail out loud or on the main screen: about 4 words a second, never under 5.
const readTime = (text) => Math.max(5, String(text || '').split(/\s+/).length / 4);
const DOCK_BEATS = ['rescue', 'dock']; // beats where the job is docking at the station
const hostiles = (s) => s.enemies.filter((e) => !e.dead && !e.hidden && !e.dormant && !e.fleeing && !e.passive)
  .sort((a, b) => dist(s.ship, a) - dist(s.ship, b));
const inCombat = (s) => hostiles(s).some((e) => dist(s.ship, e) < 1000);

// Heading toward a goal, steering away from debris straight ahead.
// Helm navigation: one smoothed course. Head for the goal, bend away from rocks ahead (stronger the closer),
// turn the course at most about a radian a second, steer proportionally onto it, and slow down near rocks.
// This replaced "point at goal, flick away from a rock" which swung the ship left and right.
function fly(s, set, mem, goal, maxThrottle) {
  const ship = s.ship;
  const gx = goal.x - ship.x, gy = goal.y - ship.y, gd = Math.hypot(gx, gy) || 1, ux = gx / gd, uy = gy / gd;
  let want = Math.atan2(uy, ux), clear = 1e9;
  // Only rocks that sit on the straight path to the goal matter. Go around the nearest one, on the side we're
  // already on, and stick with that side until it's behind us.
  const look = Math.min(gd, 260 + ship.v * 3);
  let block = null, bt = 1e9;
  for (const r of s.debris) {
    const rx = r.x - ship.x, ry = r.y - ship.y, t = rx * ux + ry * uy, perp = rx * uy - ry * ux;
    const d = Math.hypot(rx, ry); clear = Math.min(clear, d - r.r);
    if (t < -r.r || t > look + r.r) continue;
    if (Math.abs(perp) < r.r + 50 && t < bt) { block = { r, d, perp }; bt = t; }
  }
  mem.sides = mem.sides || new Map();
  if (block) {
    const { r, d, perp } = block;
    if (!mem.sides.has(r.id)) mem.sides.set(r.id, perp >= 0 ? -1 : 1); // rock to our right of the path -> pass on the left
    const side = mem.sides.get(r.id), off = Math.asin(Math.min(1, (r.r + 70) / Math.max(d, r.r + 70)));
    want = Math.atan2(r.y - ship.y, r.x - ship.x) + side * off;
  }
  const now = s.t, dt = mem.navAt == null ? 0 : Math.min(0.2, now - mem.navAt); mem.navAt = now;
  if (mem.navH == null) mem.navH = ship.h;
  const step = angDiff(mem.navH, want), maxStep = (block && block.d - block.r.r < 160 ? 2.5 : 1.0) * dt;
  mem.navH += Math.max(-maxStep, Math.min(maxStep, step));
  const err = angDiff(ship.h, mem.navH);
  set(s, 'helm', 'turn', Math.abs(err) < 0.02 ? 0 : Math.max(-1, Math.min(1, err * 1.8)));
  const slow = clear < 60 ? 0.35 : clear < 150 ? 0.7 : 1, turning = Math.max(0.35, Math.cos(Math.min(1.4, Math.abs(err))));
  set(s, 'helm', 'throttle', maxThrottle * slow * turning);
}

// Once the bot swerves around a rock it commits to that side for a moment; flicking back and forth every tick shook the forward view.
const avoid = new WeakMap();
function steerTo(s, goal) {
  const ship = s.ship, mem = avoid.get(s) || { until: 0, dir: 0 };
  let d = angDiff(ship.h, bearing(ship, goal));
  if (s.t < mem.until) return mem.dir * 0.8;
  for (const rock of s.debris) {
    if (dist(ship, rock) < rock.r + 140 + ship.v * 1.5) {
      const a = angDiff(ship.h, bearing(ship, rock));
      if (Math.abs(a) < 0.9) { mem.dir = a > 0 ? -1 : 1; mem.until = s.t + 0.7; avoid.set(s, mem); return mem.dir * 0.8; }
    }
  }
  // Proportional, so the bot eases onto a heading instead of flicking left and right (that shook the forward view).
  return Math.abs(d) < 0.03 ? 0 : Math.max(-1, Math.min(1, d * 2.5));
}

// ------------------------------------------------------------------ bots
const BOTS = {
  helm(s, { set, act, mem }) {
    const ship = s.ship, b = beat(s);
    // Dodge when a torpedo is about half a second out (inside the evade window); miss about 1 in 4 on purpose.
    for (const p of s.torps) {
      if (p.owner !== 'enemy' || mem.evaded.has(p.id)) continue;
      const eta = torpEta(ship, p);
      if (eta != null && eta < EVADE_TIME * 0.55) {
        mem.evaded.add(p.id);
        if (Math.random() < 0.75 && s.t >= ship.evadeReadyAt && !s.dock.docked) act(s, 'helm', 'evade');
      }
    }
    if (s.dock.docked) { set(s, 'helm', 'throttle', 0); set(s, 'helm', 'turn', 0); return; }
    // Just hit a rock: back off and swing away from it before trying again.
    if (ship.lastBump && s.t - ship.lastBump < 1.2) {
      const rock = s.debris.reduce((a, r) => (!a || dist(ship, r) < dist(ship, a) ? r : a), null);
      if (rock) { mem.navH = bearing(rock, ship); set(s, 'helm', 'turn', angDiff(ship.h, mem.navH) > 0 ? 1 : -1); set(s, 'helm', 'throttle', 0.12); return; }
    }
    if (s.mission && s.mission.jumpAllowed && s.sci.plot.ready && !ship.spoolUntil) act(s, 'helm', 'jump');

    if (b === 'brief') { set(s, 'helm', 'throttle', 0.2); set(s, 'helm', 'turn', 0); return; }
    if (b === 'hold') { set(s, 'helm', 'throttle', 0); set(s, 'helm', 'turn', 0); return; } // under orders to hold position
    // Talking: while a hail with a real choice is open, or the crew is stalling, hold position so we don't
    // drift into the other ships and start the fight by accident.
    if ((s.comms && s.comms.options && s.comms.options.length > 1) || (s.mission && s.mission.holdFire)) {
      set(s, 'helm', 'throttle', 0); set(s, 'helm', 'turn', 0); return;
    }
    if (b === 'escape') {
      const big = s.enemies.find((e) => e.type === 'cruiser' && !e.dead);
      const away = big ? { x: ship.x * 2 - big.x, y: ship.y * 2 - big.y } : { x: ship.x, y: ship.y - 500 };
      return fly(s, set, mem, away, 0.85);
    }
    const foes = hostiles(s);
    const target = foes.find((e) => e.id === s.tac.lock) || foes[0];
    if (target && dist(ship, target) < 1100 && !DOCK_BEATS.includes(b)) {
      // Keep the target roughly ahead for Tactical's beams, but don't chase it to the degree: hold course while
      // it's inside the arc, and only come about once it drifts well out (no left-right hunting).
      const off = Math.abs(angDiff(ship.h, bearing(ship, target))), d = dist(ship, target);
      if (mem.onTarget ? off > 0.6 : off > 0.3) mem.onTarget = false; else mem.onTarget = true;
      const goal = mem.onTarget ? { x: ship.x + Math.cos(ship.h) * 400, y: ship.y + Math.sin(ship.h) * 400 } : target;
      return fly(s, set, mem, goal, d > 420 ? 0.6 : 0.25);
    }
    // A mission's destination (Mission 0: the contact we broke course for).
    if (s.mission && s.mission.navTo && dist(ship, s.mission.navTo) > 300) return fly(s, set, mem, s.mission.navTo, 0.5);
    // Search missions: fly toward the nearest unscanned search site until it's in sensor range, then idle while Science scans.
    const site = (s.sites || []).filter((x) => !x.hidden && !x.scanned).sort((p, q) => dist(ship, p) - dist(ship, q))[0];
    if (site && !s.mission.escortId) {
      if (dist(ship, site) > sensorRange(s) * 0.75) return fly(s, set, mem, site, 0.45);
      set(s, 'helm', 'turn', 0); set(s, 'helm', 'throttle', 0.05); return;
    }
    // Escort missions: keep station off the flank of the ship we're protecting (beside it, not on top of it).
    const esc = s.mission && s.mission.escortId && s.friendlies.find((f) => f.id === s.mission.escortId && !f.dead);
    if (esc) {
      const side = esc.h + Math.PI / 2, spot = { x: esc.x + Math.cos(side) * 150 + Math.cos(esc.h) * 60, y: esc.y + Math.sin(side) * 150 + Math.sin(esc.h) * 60 }, d = dist(ship, spot);
      if (d > 60) return fly(s, set, mem, spot, Math.max(0.12, Math.min(0.5, d / 500)));
      set(s, 'helm', 'turn', 0); set(s, 'helm', 'throttle', 0.12); return;
    }
    if (s.relay && (b === 'arrive' || DOCK_BEATS.includes(b))) {
      const d = dist(ship, s.relay) - s.relay.r;
      if (DOCK_BEATS.includes(b)) {
        // Slow down as we close in, so we arrive under docking speed instead of overshooting.
        if (d < 40) {
          set(s, 'helm', 'turn', 0); set(s, 'helm', 'throttle', 0);
          if (s.shields.up && ship.v < 5 && s.t - (mem.askedShields || -99) > 12) {
            mem.askedShields = s.t;
            tell(s, 'tactical', 'Helm (autopilot): we\'re in docking range. Drop shields so we can dock');
            did(s, 'helm', 'Holding at the relay. Waiting for shields down');
          }
          return;
        }
        return fly(s, set, mem, s.relay, Math.max(0.06, Math.min(0.45, d / 600)));
      }
      return fly(s, set, mem, s.relay, 0.45);
    }
    set(s, 'helm', 'turn', 0); set(s, 'helm', 'throttle', 0.3);
  },

  tactical(s, { set, act, say }) {
    const b = beat(s), foes = hostiles(s);
    // Shields: down to dock, up the rest of the time.
    const docking = DOCK_BEATS.includes(b) && s.relay && dist(s.ship, s.relay) - s.relay.r < 215; // measured from the station's edge, so big stations work too
    if (docking && s.shields.up) { act(s, 'tactical', 'shields', false); say('helm', 'dock-shields', 'Tactical (autopilot): shields down for docking'); }
    if (!docking && !s.dock.docked && !s.shields.up) act(s, 'tactical', 'shields', true);
    if (b === 'escape' || !foes.length) return;

    // While docked we can't turn, so the stealth sentry is the priority and torpedoes are the answer.
    const plat = foes.find((e) => e.type === 'platform');
    if ((s.dock.docked || s.dock.prog > 0) && plat && s.tac.lock !== plat.id && dist(s.ship, plat) <= LOCK_RANGE) {
      act(s, 'tactical', 'lock', plat.id);
      say('helm', 'plat', 'Tactical (autopilot): targeting the stealth sentry with torpedoes');
    }
    // Boarding shuttles are the emergency: drop whatever we're on and beam them.
    const pod = foes.filter((e) => e.type === 'pod' && dist(s.ship, e) <= LOCK_RANGE).sort((a, c) => dist(s.ship, a) - dist(s.ship, c))[0];
    if (pod && !(foes.find((e) => e.id === s.tac.lock) || {}).type?.includes('pod')) {
      act(s, 'tactical', 'lock', pod.id); say('helm', 'pod-' + pod.id, 'Tactical (autopilot): boarding shuttle! Locking on');
    }
    let target = foes.find((e) => e.id === s.tac.lock);
    if (!target) {
      const pick = foes.find((e) => dist(s.ship, e) <= LOCK_RANGE && e.type !== 'cruiser');
      if (pick) act(s, 'tactical', 'lock', pick.id);
      return;
    }
    if (target.scanned && s.tac.freq !== target.freq) act(s, 'tactical', 'freq', target.freq);
    const d = dist(s.ship, target), arc = Math.abs(angDiff(s.ship.h, bearing(s.ship, target))) <= Math.PI / 4;
    if (s.tac.lockProg >= 1 && s.tac.beamCharge >= 100 && d <= BEAM_RANGE && arc) act(s, 'tactical', 'fireBeam');
    else if (s.tac.lockProg >= 1 && d <= BEAM_RANGE && !arc) say('helm', 'arc-' + Math.floor(s.t / 20), 'Tactical (autopilot): target is outside the firing arc, turn toward it');
    s.tac.tubes.forEach((t, i) => {
      if (t.state === 'empty' && s.tac.torps > 0) act(s, 'tactical', 'loadTube', i);
      else if (t.state === 'loaded' && s.tac.lockProg >= 1 && d < 600 && (target.type === 'platform' || Math.random() < 0.3)) act(s, 'tactical', 'fireTube', i);
    });
  },

  engineering(s, { act, say }) {
    // Fires first, then the most damaged systems.
    const fires = SYSTEMS.filter((k) => s.sys[k].fire);
    const hurt = SYSTEMS.filter((k) => !s.sys[k].fire && s.sys[k].dmg > 15).sort((a, b) => s.sys[b].dmg - s.sys[a].dmg);
    const want = [...fires, ...hurt].slice(0, 2);
    if (want.length < 2 && s.hull < HULL_PATCH) want.push('hull'); // a free team patches the hull
    [0, 1].forEach((i) => { if (s.teams[i] !== (want[i] || null)) act(s, 'engineering', 'team', { i, sys: want[i] || null }); });
    fires.forEach((k) => say('tactical', 'fire-' + k + Math.floor(s.t / 30), `Engineering (autopilot): fire in ${k}, repair team on it`));

    const hot = SYSTEMS.find((k) => s.sys[k].heat > 85);
    if (hot && s.coolant.charges > 0) act(s, 'engineering', 'coolant', hot);

    // Power plan: balanced, engines up when it's time to run, weapons up in a fight.
    const b = beat(s);
    const plan = b === 'escape' || (s.mission && s.mission.jumpAllowed && b !== 'brief')
      ? { engines: 4, weapons: 2, shields: 3, sensors: 3 }
      : inCombat(s) ? { engines: 3, weapons: 3, shields: 3, sensors: 3 } // sensors 3 keeps about 4 s of torpedo warning
      : { engines: 3, weapons: 3, shields: 3, sensors: 3 };
    if (b === 'brief') plan.engines = 3;
    // One step at a time, like a person tapping: free power first, then spend it.
    const over = SYSTEMS.find((k) => s.power[k] > plan[k]);
    if (over) { act(s, 'engineering', 'power', { sys: over, delta: -1 }); return; }
    const under = SYSTEMS.find((k) => s.power[k] < Math.min(plan[k], 4));
    if (under) act(s, 'engineering', 'power', { sys: under, delta: 1 });
  },

  science(s, { set, act, say, mem, humans }) {
    const b = beat(s), ship = s.ship;
    // Hails: acknowledge orders; on a surrender, give the humans 12 seconds to decide, then accept.
    if (s.comms) {
      if (mem.commsSeen !== s.comms.id) { mem.commsSeen = s.comms.id; mem.commsAt = s.t; }
      const read = readTime(s.comms.text); // give the room time to read the whole hail before the bot answers
      if (s.comms.id === 'brief') { if (s.t - mem.commsAt > read) act(s, 'science', 'comms', 'ack'); }
      else if (s.comms.id === 'surrender') {
        say('tactical', 'surrender', `Science (autopilot): they want to surrender. Accepting in ${Math.round(Math.max(12, read + 6))} seconds unless someone objects`);
        if (s.t - mem.commsAt > Math.max(12, read + 6)) act(s, 'science', 'comms', 'accept');
      } else if (s.comms.options && s.comms.options.length === 1) { if (s.t - mem.commsAt > read) act(s, 'science', 'comms', s.comms.options[0].id); }
      else if (s.comms.options && s.comms.options.length) { // any other choice: give the humans 12 seconds, then take the first option
        say('tactical', 'hail-' + s.comms.id, `Science (autopilot): ${s.comms.from} is hailing. Answering "${s.comms.options[0].label}" in ${Math.round(Math.max(12, read + 6))} seconds unless someone objects`);
        if (s.t - mem.commsAt > Math.max(12, read + 6)) act(s, 'science', 'comms', s.comms.options[0].id);
      }
    }
    // Torpedo countdown for a human Helm runs every tick (see countdown), not at bot pace.
    for (const e of s.enemies) if (e.armed && !e.dead && !e.hidden) say('helm', 'arm-' + e.id + '-' + Math.round(e.fireAt), `Science (autopilot): ${e.scanned ? e.name : 'enemy'} arming a torpedo`);
    // Scanning: the relay while approaching it, otherwise the nearest unscanned enemy.
    const range = sensorRange(s);
    let scan = null;
    if (s.relay && !s.relay.scanned && b === 'arrive' && dist(ship, s.relay) <= range) scan = 'RELAY';
    if (!scan) { const e = hostiles(s).find((x) => !x.scanned && dist(ship, x) <= range); if (e) scan = e.id; }
    if (!scan) { const st = (s.sites || []).find((x) => !x.hidden && !x.scanned && dist(ship, x) <= range); if (st) scan = st.id; }
    if (!scan) { const fr = (s.friendlies || []).find((x) => !x.dead && !x.hidden && !x.scanned && x.cargo && dist(ship, x) <= range); if (fr) scan = fr.id; }
    set(s, 'science', 'scan', scan);
    for (const e of s.enemies) if (e.scanned && !e.dead) say('tactical', 'freq-' + e.id, `Science (autopilot): ${e.name} is on frequency ${e.freq}`);
    // Jump plot: turn one dial one click per decision, like a person would.
    const p = s.sci.plot, readable = eff(s, 'sensors') >= 2 && s.t >= s.sci.scrambleUntil;
    if (s.mission && s.mission.jumpAllowed && !p.ready && readable) {
      const i = p.dials.findIndex((d, j) => d !== p.target[j]);
      if (i >= 0) { const diff = (p.target[i] - p.dials[i] + 10) % 10; act(s, 'science', 'dial', { i, value: p.dials[i] + (diff <= 5 ? 1 : -1) }); }
    }
    if (p.ready) say('helm', 'plot-' + Math.floor(s.t / 60) + s.mission?.beat, 'Science (autopilot): jump coordinates ready');
    if (s.sci.screen !== 'tactical' && !humans.includes('science')) set(s, 'science', 'screen', 'tactical');
  },
};
