// Mission 1: "Silent Relay". Beats follow the Station Design Spec v0.1.
// brief -> arrive -> ambush -> surrender (optional) -> rescue -> escape -> won
import { spawnEnemy, addLog, startFire, newPlot, dist, rand, tell } from './sim.js';

const RELAY = { x: 0, y: -1500 };

function setBeat(s, beat, objective) {
  const m = s.mission;
  m.beat = beat; m.beatAt = s.t; m.objective = objective;
}
function flash(s, text, secs = 4) { s.mission.flash = text; s.mission.flashUntil = s.t + secs; }
// What happened to the last hail, shown on Science's comms panel for a while after it closes.
function outcome(s, from, text) { s.lastComms = { from, text, until: s.t + 20 }; }

export function missionStart(s) {
  s.mission = { title: 'Silent Relay', beat: 'brief', beatAt: 0, objective: '', flash: null, flashUntil: 0, jumpAllowed: true, dockAllowed: false, warned: false, offered: false };
  setBeat(s, 'brief', 'Science: plot the jump to Kessa Relay. Engineering: Engines 3+. Helm: jump.');
  flash(s, 'MISSION 1: SILENT RELAY', 5);
  s.comms = {
    id: 'brief', from: 'Fleet Command', who: 'vasko',
    text: 'Kessa Relay went silent 40 minutes ago. Its last message mentioned Ironwake raiders. Find out what happened and bring back any survivors.',
    options: [{ id: 'ack', label: 'Acknowledged. On our way' }],
  };
  addLog(s, 'Incoming hail from Fleet Command');
}

export function missionOnComms(s, c, choice) {
  const m = s.mission; if (!m) return;
  if (c.id === 'brief') { addLog(s, 'Science: orders acknowledged'); return; }
  if (c.id === 'surrender') {
    const e = s.enemies.find((x) => x.id === c.enemy && !x.dead);
    if (choice === 'accept') {
      s.stats.surrendered = true; m.warned = true;
      if (e) { e.held = true; e.passive = true; e.v = 0; s.shuttle = { x: e.x, y: e.y }; }
      addLog(s, "Their cruiser has powered down. Captain Kesh's shuttle is on its way over");
      outcome(s, c.from, "Surrender ACCEPTED. Their cruiser has powered down. Captain Kesh is flying over by shuttle to give herself up.");
      flash(s, 'SURRENDER ACCEPTED');
    } else {
      s.stats.surrendered = false;
      if (e) e.passive = false;
      addLog(s, 'Ironwake captain: "Then we go down fighting!"');
      outcome(s, c.from, c.timedOut ? 'No answer in time. The cruiser opened fire again.' : 'Surrender REFUSED. The cruiser is fighting on.');
      flash(s, c.timedOut ? 'NO ANSWER: THEY OPEN FIRE' : 'SURRENDER REFUSED');
    }
    setBeat(s, 'ambush', 'Finish the fight. Take out or drive off the remaining Ironwake ships.');
  }
}

export function missionOnJump(s) {
  const m = s.mission;
  if (m.beat === 'brief') return arrive(s);
  if (m.beat === 'escape') {
    s.over = { result: 'won', at: s.t }; s.deb = 'pending'; // the host plays the debrief next
    addLog(s, `Jump complete. ${s.stats.survivors} survivors safe.`);
    flash(s, 'MISSION COMPLETE', 10);
  }
}

function arrive(s) {
  const m = s.mission, ship = s.ship;
  ship.x = 0; ship.y = 0; ship.h = -Math.PI / 2; ship.v = 20;
  s.comms = null;
  s.relay = { ...RELAY, r: 45, name: 'Kessa Relay', scanned: false, scanProg: 0, lifeSigns: 12 };
  // A debris field between the arrival point and the relay, with gaps wide enough to fly through.
  s.debris = [];
  let tries = 0;
  while (s.debris.length < 26 && tries++ < 2000) {
    const d = { id: 'D' + s.debris.length, x: Math.round(rand(-650, 650)), y: Math.round(rand(-1300, -320)), r: Math.round(rand(22, 58)) };
    if (Math.hypot(d.x - ship.x, d.y - ship.y) < 300) continue;
    if (Math.hypot(d.x - RELAY.x, d.y - RELAY.y) < 260) continue;
    if (s.debris.some((o) => Math.hypot(o.x - d.x, o.y - d.y) < o.r + d.r + 110)) continue;
    s.debris.push(d);
  }
  // Ambushers hide in the debris near the relay; a cloaked sentry waits behind it and only shows itself once we dock.
  // They wait past the debris, so the fight starts in open space once Helm clears the rocks.
  m.ambushers = [
    spawnEnemy(s, 'frigate', { x: -460, y: -1680, dormant: true, hidden: true }).id,
    spawnEnemy(s, 'destroyer', { x: 320, y: -1920, dormant: true, hidden: true }).id,
    spawnEnemy(s, 'frigate', { x: 520, y: -1520, dormant: true, hidden: true }).id,
  ];
  m.platform = spawnEnemy(s, 'platform', { x: 300, y: -1720, dormant: true, cloaked: true }).id;
  m.jumpAllowed = false;
  setBeat(s, 'arrive', 'Reach Kessa Relay through the debris. Science: scan the relay for survivors.');
  flash(s, 'ARRIVED: KESSA RELAY');
  addLog(s, 'Jump complete. Debris field ahead. The relay is not answering hails');
}

// Kesh's shuttle flies from her cruiser to our ship. When it docks, she's our prisoner and gives her warning.
function shuttleStep(s, dt) {
  const p = s.shuttle; if (!p) return;
  const dx = s.ship.x - p.x, dy = s.ship.y - p.y, d = Math.hypot(dx, dy), v = 55 + Math.abs(s.ship.v); // slow enough to watch it cross, fast enough to catch a moving ship
  if (d < 26 || s.over) {
    s.shuttle = null; s.stats.prisonerAboard = true;
    addLog(s, "Kesh's shuttle has docked. She's in the brig");
    addLog(s, 'Kesh: "Our Dreadnought is on its way. When it shows up, run."');
    outcome(s, 'Captain Kesh', 'Shuttle docked. Captain Kesh is in our brig. She warned us: their Dreadnought is on its way. When it shows up, run.');
    return;
  }
  p.x += (dx / d) * v * dt; p.y += (dy / d) * v * dt; p.h = Math.atan2(dy, dx);
}

export function missionStep(s, dt) {
  shuttleStep(s, dt);
  const m = s.mission, since = s.t - m.beatAt;
  if (m.flash && s.t > m.flashUntil) m.flash = null;
  const byId = (id) => s.enemies.find((e) => e.id === id);
  const ambushers = (m.ambushers || []).map(byId).filter(Boolean);
  const active = ambushers.filter((e) => !e.dead && !e.fleeing && !e.held);

  switch (m.beat) {
    case 'arrive': {
      // Spring the trap once the ship is out of the debris (or someone shoots first, or the crew stalls).
      const clear = s.ship.y < -1330 || dist(s.ship, s.relay) < 320;
      if (clear || since > 300 || ambushers.some((e) => !e.dormant)) {
        for (const e of ambushers) { e.dormant = false; e.hidden = false; e.fireAt = s.t + rand(3, 6); }
        setBeat(s, 'ambush', 'Survive the ambush. Take out or drive off the Ironwake ships.');
        m.ambushAt = s.t;
        flash(s, 'AMBUSH!');
        addLog(s, 'Ironwake ships coming out of the debris! It was a trap!');
      }
      break;
    }
    case 'ambush': {
      // The spec's scripted fire: if nothing has burned yet, a conduit ruptures 25 seconds in.
      if (!m.scriptedFire && s.t - m.ambushAt > 25) { m.scriptedFire = true; if (!s.stats.fires) { startFire(s, 'weapons'); addLog(s, 'Power conduit ruptured in Weapons!'); } }
      if (!m.offered && active.length) {
        const hurt = active.find((e) => e.type === 'destroyer' && e.hull <= e.maxHull * 0.4); // only the destroyer's captain offers to surrender
        if (hurt) {
          m.offered = true; hurt.passive = true;
          const stood = s.torps.filter((p) => p.owner === 'ship' && p.target === hurt.id);
          for (const p of stood) p.life = 0;
          if (stood.length) addLog(s, `${stood.length} torpedo${stood.length > 1 ? 'es' : ''} stood down: target is surrendering`);
          s.comms = { id: 'surrender', enemy: hurt.id, from: hurt.name, who: 'kesh', text: "We yield! We'll power down, and I'll come over to you by shuttle. Hold your fire and I'll tell you what's coming.",
            options: [{ id: 'accept', label: 'Accept: they stand down' }, { id: 'refuse', label: 'Refuse: keep fighting' }], expires: s.t + 30 };
          setBeat(s, 'surrender', 'The Ironwake cruiser is surrendering. Captain decides. Science answers the hail.');
          flash(s, 'INCOMING HAIL');
          addLog(s, `${hurt.name} is hailing us. They want to surrender`);
          break;
        }
      }
      if (!active.length) startRescue(s);
      break;
    }
    case 'surrender': {
      const pending = s.comms && s.comms.id === 'surrender' ? s.comms : null;
      if (pending && !byId(pending.enemy) || (pending && byId(pending.enemy).dead)) {
        s.comms = null; s.stats.surrendered = false;
        addLog(s, 'The surrendering cruiser was destroyed before we answered');
        outcome(s, pending.from, 'The surrendering cruiser was destroyed before we could answer.');
        setBeat(s, 'ambush', 'Finish the fight. Take out or drive off the remaining Ironwake ships.');
        break;
      }
      if (s.comms && s.comms.id === 'surrender' && s.t > s.comms.expires) {
        const c = { ...s.comms, timedOut: true }; s.comms = null;
        addLog(s, 'No answer. The cruiser opens fire again!');
        missionOnComms(s, c, 'refuse');
      }
      if (!active.length) { s.comms = null; startRescue(s); }
      break;
    }
    case 'rescue': {
      const plat = byId(m.platform);
      if (!m.platformAwake && (s.dock.prog > 0 || s.dock.docked)) {
        m.platformAwake = true;
        if (plat && !plat.dead) { plat.dormant = false; plat.hidden = false; plat.cloaked = false; plat.fireAt = s.t + 4; addLog(s, 'Stealth sentry decloaking behind the relay!'); flash(s, 'STEALTH SENTRY DECLOAKING'); }
      }
      if (s.dock.docked) {
        s.dock.transfer = Math.min(1, s.dock.transfer + dt / 45);
        // Spell out the choice: tank it docked with shields down, or break off and fight. Progress is kept.
        const sentryUp = plat && !plat.dead && m.platformAwake;
        m.objective = sentryUp
          ? `Transfer ${Math.round(s.dock.transfer * 100)}%. Stay docked and take the hits, or break off and fight. Progress is kept.`
          : `Hold position. Transferring survivors: ${Math.round(s.dock.transfer * 100)}%`;
        if (s.dock.transfer >= 1) {
          s.stats.survivors = s.relay.lifeSigns;
          s.dock.docked = false; s.dock.prog = 0;
          addLog(s, `All ${s.relay.lifeSigns} survivors aboard. Undocking`);
          startEscape(s);
        }
      } else if (s.dock.transfer > 0) m.objective = plat && !plat.dead && m.platformAwake
        ? `Transfer paused at ${Math.round(s.dock.transfer * 100)}%. Kill the sentry or redock (shields down, speed under 5).`
        : `Dock again to finish the transfer (${Math.round(s.dock.transfer * 100)}% done). Shields down, speed under 5.`;
      break;
    }
  }
}

function startRescue(s) {
  const m = s.mission;
  m.dockAllowed = true;
  setBeat(s, 'rescue', 'Dock with the relay: Tactical drops shields, Helm gets close at speed under 5.');
  flash(s, 'AREA CLEAR');
  addLog(s, 'Ambush over. Survivors are waiting at the relay');
}

function startEscape(s) {
  const m = s.mission;
  m.dockAllowed = false; m.jumpAllowed = true;
  s.sci.plot = newPlot();
  const a = Math.random() * Math.PI * 2;
  spawnEnemy(s, 'cruiser', { x: s.ship.x + Math.cos(a) * 1150, y: s.ship.y + Math.sin(a) * 1150 });
  for (const r of ['helm', 'tactical', 'engineering', 'science']) tell(s, r, '%DREADNOUGHT INCOMING|Look at the main screen');
  if (!m.warned) { s.sci.scrambleUntil = s.t + 20; addLog(s, 'Jump signature detected. Something big is here!'); }
  else addLog(s, 'The Ironwake captain was right. Their Dreadnought just jumped in!');
  setBeat(s, 'escape', "Get out! Plot a jump and go. Don't fight the Dreadnought.");
  flash(s, 'DREADNOUGHT INCOMING');
}
