// Building blocks shared by every mission. A mission file (missions/mN.js) uses these to set beats,
// put up hails, lay out debris, spring ambushes, run a dock-and-transfer, and end the mission.
import { spawnEnemy, addLog, newPlot, dist, rand, tell } from '../sim.js';
export { spawnEnemy, addLog, newPlot, dist, rand, tell };
export { startFire } from '../sim.js';

export const STATIONS = ['helm', 'tactical', 'engineering', 'science'];

// ---- beats, banners, hails
export function setBeat(s, beat, objective) { const m = s.mission; m.beat = beat; m.beatAt = s.t; if (objective != null) m.objective = objective; }
export function flash(s, text, secs = 4) { s.mission.flash = text; s.mission.flashUntil = s.t + secs; }
// What happened to the last hail, shown on Science's comms panel for a while after it closes.
export function outcome(s, from, text) { s.lastComms = { from, text, until: s.t + 20 }; }
// Put a hail on the main screen and Science's comms panel. who: a CAST key (portrait), or omit for a text-only hail.
// options: [{ id, label }]. expires: seconds until it times out (the mission's onComms gets c.timedOut).
export function hail(s, { id, who, from, text, options = [{ id: 'ack', label: 'Acknowledged' }], expires = null, ...rest }) {
  s.comms = { id, who, from, text, options, expires: expires == null ? null : s.t + expires, ...rest };
  addLog(s, `Incoming hail from ${from}`);
  return s.comms;
}
// Full-screen alarm on every phone (big arrivals).
export function alarmAll(s, head, sub = 'Look at the main screen') { for (const r of STATIONS) tell(s, r, `%${head}|${sub}`); }

// ---- the map
// Scatter asteroids in a box, keeping gaps wide enough to fly through and clear of the given points.
export function debrisField(s, { count = 24, x = [-650, 650], y = [-1300, -320], r = [22, 58], gap = 110, clear = [] } = {}) {
  s.debris = s.debris || [];
  const start = s.debris.length; let tries = 0;
  while (s.debris.length - start < count && tries++ < 3000) {
    const d = { id: 'D' + s.debris.length, x: Math.round(rand(x[0], x[1])), y: Math.round(rand(y[0], y[1])), r: Math.round(rand(r[0], r[1])) };
    if (clear.some((c) => Math.hypot(d.x - c.x, d.y - c.y) < (c.r || 0) + d.r)) continue;
    if (s.debris.some((o) => Math.hypot(o.x - d.x, o.y - d.y) < o.r + d.r + gap)) continue;
    s.debris.push(d);
  }
}
// A dockable station (the relay slot: the 3D view draws it as the Accord Hub).
export function station(s, { x, y, name, r = 45, lifeSigns = 0, ...rest }) {
  s.relay = { x, y, r, name, scanned: false, scanProg: 0, lifeSigns, ...rest };
  return s.relay;
}
// Put the ship somewhere new (after a jump).
export function placeShip(s, x = 0, y = 0, h = -Math.PI / 2, v = 20) { Object.assign(s.ship, { x, y, h, v }); }

// ---- enemies
// Spawn a hidden group that waits until wake() is called. specs: [{ type, x, y, ...extra }]
export function lurk(s, specs) { return specs.map((sp) => spawnEnemy(s, sp.type, { dormant: true, hidden: true, ...sp }).id); }
export function wake(s, ids, delay = [3, 6]) {
  for (const e of byIds(s, ids)) { e.dormant = false; e.hidden = false; e.cloaked = false; e.fireAt = s.t + rand(delay[0], delay[1]); e.beamAt = Math.max(e.beamAt || 0, e.fireAt); }
}
export const byId = (s, id) => s.enemies.find((e) => e.id === id);
export const byIds = (s, ids) => (ids || []).map((id) => byId(s, id)).filter(Boolean);
// Ships still in the fight (not destroyed, fled or surrendered and held).
export const fighting = (s, ids) => byIds(s, ids).filter((e) => !e.dead && !e.fleeing && !e.held);

// ---- docking: call each step during a docking beat. Returns true the moment the transfer completes.
// secs: how long the transfer takes while docked. label: what's being transferred, for the objective line.
export function dockTransfer(s, dt, { secs = 45, label = 'Transferring', threat = null } = {}) {
  const m = s.mission; m.dockAllowed = true; m.dockLabel = label;
  if (s.dock.docked) {
    s.dock.transfer = Math.min(1, s.dock.transfer + dt / secs);
    const pct = Math.round(s.dock.transfer * 100);
    m.objective = threat ? `${label}: ${pct}%. Stay docked and take the hits, or break off and fight. Progress is kept.` : `Hold position. ${label}: ${pct}%`;
    if (s.dock.transfer >= 1) { s.dock.docked = false; s.dock.prog = 0; m.dockAllowed = false; return true; }
  } else if (s.dock.transfer > 0) {
    m.objective = threat ? `${label} paused at ${Math.round(s.dock.transfer * 100)}%. Deal with the threat or redock (shields down, speed under 5).`
      : `Dock again to finish (${Math.round(s.dock.transfer * 100)}% done). Shields down, speed under 5.`;
  }
  return false;
}

// ---- jumping out
// Open the jump: Science gets a fresh plot to solve. scramble: seconds of sensor scramble first.
export function allowJump(s, { scramble = 0 } = {}) {
  s.mission.jumpAllowed = true; s.sci.plot = newPlot();
  if (scramble) s.sci.scrambleUntil = s.t + scramble;
}
export function win(s, logText) {
  s.over = { result: 'won', at: s.t }; s.deb = 'pending'; // the host plays the debrief next
  if (logText) addLog(s, logText);
  flash(s, 'MISSION COMPLETE', 10);
}
export function lose(s, logText) {
  s.over = { result: 'lost', at: s.t };
  if (logText) addLog(s, logText);
}

// ---- friendly ships and boarders
export { spawnFriendly, liveFriendly, damageFriendly, addSite, whisper, jumpIn } from '../sim.js';
// Boarding shuttles from an enemy ship, aimed at us (or a friendly ship's id). Tactical can lock and beam them.
export function launchPods(s, from, count = 1, target = null) {
  const ids = [];
  for (let i = 0; i < count; i++) {
    const p = spawnEnemy(s, 'pod', { x: from.x + rand(-25, 25), y: from.y + rand(-25, 25) });
    p.scanned = true; if (target) p.target = target; ids.push(p.id);
  }
  addLog(s, `${from.name || 'Enemy'} launched ${count > 1 ? count + ' boarding shuttles' : 'a boarding shuttle'}!`);
  tell(s, 'tactical', '!BOARDERS: lock and beam them');
  return ids;
}
