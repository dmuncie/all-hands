// Mission 1: "Silent Relay". trail -> (crew vote) -> brief [or hold -> brief] -> arrive -> ambush -> surrender (optional)
// -> rescue -> escape -> won. The vote: answer the relay's call, or follow Vasko's order to stand down
// (flag answeredCall = 'answer' | 'follow'). Following orders means arriving late: 4 survivors instead of 12.
// Ends with the debrief vote on Captain Kesh (campaign flag: kesh = 'handover' | 'release').
import { jumpIn } from './kit.js';
import { setBeat, flash, outcome, hail, alarmAll, debrisField, station, placeShip, lurk, wake, byId, byIds, fighting, dockTransfer,
  allowJump, win, spawnEnemy, addLog, startFire, dist, rand } from './kit.js';

const RELAY = { x: 0, y: -2100 }; // 800 past the far edge of the asteroid field: open space to approach and fight

export default {
  id: 'mission1', num: 1, title: 'Silent Relay',
  blurb: "Follow the freighter's trail toward Kessa Relay.",

  start(s) {
    s.mission.jumpAllowed = false;
    setBeat(s, 'trail', "Following the freighter's jump trail.");
    flash(s, 'MISSION 1: SILENT RELAY', 5);
    addLog(s, "Science: Following the freighter's jump trail toward Kessa. Next jump plotted.");
    // Practice runs can skip the vote and play a branch straight away.
    if (s.flags.practiceCall) { s.mission.callAt = -1; this.onVote(s, 'answeredCall', s.flags.practiceCall); }
  },

  // The crew's vote (host scene): answer the distress call now, or hold as Vasko orders and arrive late.
  onVote(s, id, choice) {
    if (id !== 'answeredCall') return;
    const m = s.mission;
    m.late = choice === 'follow';
    s.flags.answeredCall = choice;
    if (!m.late) {
      addLog(s, 'Plotting a jump to Kessa.');
      return toBrief(s);
    }
    setBeat(s, 'hold', 'Fleet orders: hold position.');
    addLog(s, 'Holding position. Fleet orders.');
  },

  onComms(s, c, choice) {
    const m = s.mission;
    if (c.id === 'plea' || c.id === 'rell') return; // the relay's calls while we hold need no answer
    if (c.id !== 'surrender') return;
    const e = s.enemies.find((x) => x.id === c.enemy && !x.dead);
    if (choice === 'accept') {
      s.stats.surrendered = true; m.warned = true;
      if (e) { e.held = true; e.passive = true; e.surrender = true; e.v = 0; s.shuttle = { x: e.x, y: e.y }; }
      addLog(s, "Their cruiser has powered down. Captain Kesh's shuttle is on its way over");
      outcome(s, c.from, 'Surrender ACCEPTED. Their cruiser has powered down. Captain Kesh is flying over by shuttle to give herself up.');
      flash(s, 'SURRENDER ACCEPTED');
    } else {
      s.stats.surrendered = false;
      if (e) { e.passive = false; e.surrender = false; }
      addLog(s, 'Ironwake captain: "Then we go down fighting!"');
      outcome(s, c.from, c.timedOut ? 'No answer in time. The cruiser opened fire again.' : 'Surrender REFUSED. The cruiser is fighting on.');
      flash(s, c.timedOut ? 'NO ANSWER: THEY OPEN FIRE' : 'SURRENDER REFUSED');
    }
    setBeat(s, 'ambush', 'Finish the fight. Take out or drive off the remaining Ironwake ships.');
  },

  onJump(s) {
    const m = s.mission;
    if (m.beat === 'brief') return arrive(s);
    if (m.beat === 'escape') win(s, `Jump complete. ${s.stats.survivors} survivors safe.`);
  },

  step(s, dt) {
    shuttleStep(s, dt);
    const m = s.mission, since = s.t - m.beatAt;
    const ambushers = m.ambushers || [], active = fighting(s, ambushers);
    switch (m.beat) {
      case 'trail':
        // 10 seconds in, the relay's distress call, then Vasko's order, then the crew votes.
        if (since > 10 && !m.callAt) {
          m.callAt = s.t;
          s.vote = { id: 'm1-call', lines: [
            { who: 'rell', text: 'Mayday, mayday, mayday, this is Kessa Relay. Ironwake raiders have attacked. There are 12 of us here. Please, anyone.' },
            { who: 'vasko', text: "Stand down. A patrol is already on its way to Kessa. Don't ask questions and follow your orders, Captain!" }],
            vote: { id: 'answeredCall', q: "Answer the distress call, or follow Vasko's orders?", fallback: 'answer', secs: 30,
              opts: [{ id: 'answer', label: 'Answer the call' }, { id: 'follow', label: 'Follow orders' }] },
            after: {
              answer: [{ who: 'vasko', text: 'You are disobeying a direct order, Captain. This goes in my report.' }],
              follow: [{ who: 'vasko', text: 'Good. Hold position, Captain.' }],
            } };
        }
        break;
      case 'hold':
        // The relay's calls get worse, then stop. A minute later Rell gets one message out from the pods.
        if (since > 20 && !m.plea) {
          m.plea = true;
          hail(s, { id: 'plea', from: 'Kessa Relay', who: 'rell', expires: 12, text: "They're inside the station! Where is the patrol? Please!", options: [{ id: 'ack', label: 'Holding position' }] });
        }
        if (since > 40 && !m.silent) { m.silent = true; s.comms = null; addLog(s, 'Kessa Relay has gone silent.'); flash(s, 'KESSA RELAY SILENT'); }
        if (since > 60 && !m.rellCall) {
          m.rellCall = true;
          hail(s, { id: 'rell', from: 'Chief Rell, open channel', who: 'rell', expires: 14,
            text: 'This is Chief Rell. Nobody has responded to our call for help. Four of us are still alive. If anyone is out there, please.', options: [{ id: 'ack', label: 'We are coming' }] });
          addLog(s, 'No patrol on sensors. Plotting a jump to Kessa.');
          toBrief(s);
        }
        break;
      case 'arrive': {
        // Spring the trap once the ship is out of the debris (or someone shoots first, or the crew stalls).
        const clear = s.ship.y < -1330 || dist(s.ship, s.relay) < 320;
        if (clear || since > 300 || ambushers.some((id) => !byId(s, id).dormant)) {
          wake(s, ambushers);
          setBeat(s, 'ambush', 'Survive the ambush. Take out or drive off the Ironwake ships.');
          m.ambushAt = s.t; flash(s, 'AMBUSH!');
          addLog(s, 'Ironwake ships coming out of the debris! It was a trap!');
        }
        break;
      }
      case 'ambush': {
        // The spec's scripted fire: if nothing has burned yet, a conduit ruptures 25 seconds in.
        if (!m.scriptedFire && s.t - m.ambushAt > 25) { m.scriptedFire = true; if (!s.stats.fires) { startFire(s, 'weapons'); addLog(s, 'Power conduit ruptured in Weapons!'); } }
        if (!m.offered && active.length) {
          const hurt = active.find((e) => e.type === 'destroyer' && e.hull <= e.maxHull * 0.4); // only the cruiser's captain offers to surrender
          if (hurt) { offerSurrender(s, hurt); break; }
        }
        if (!active.length) startRescue(s);
        break;
      }
      case 'surrender': {
        const pending = s.comms && s.comms.id === 'surrender' ? s.comms : null;
        if (pending && (!byId(s, pending.enemy) || byId(s, pending.enemy).dead)) {
          s.comms = null; s.stats.surrendered = false;
          addLog(s, 'The surrendering cruiser was destroyed before we answered');
          outcome(s, pending.from, 'The surrendering cruiser was destroyed before we could answer.');
          setBeat(s, 'ambush', 'Finish the fight. Take out or drive off the remaining Ironwake ships.');
          break;
        }
        if (pending && pending.expires && s.t > pending.expires) {
          const c = { ...pending, timedOut: true }; s.comms = null;
          addLog(s, 'No answer. The cruiser opens fire again!');
          this.onComms(s, c, 'refuse');
        }
        if (!active.length) { s.comms = null; startRescue(s); }
        break;
      }
      case 'rescue': {
        const plat = byId(s, m.platform);
        if (!m.platformAwake && (s.dock.prog > 0 || s.dock.docked)) {
          m.platformAwake = true;
          if (plat && !plat.dead) { wake(s, [m.platform], [1.5, 1.5]); addLog(s, 'Stealth sentry decloaking behind the relay!'); flash(s, 'STEALTH SENTRY DECLOAKING'); }
        }
        const sentryUp = plat && !plat.dead && m.platformAwake;
        if (dockTransfer(s, dt, { secs: m.late ? 22 : 35, label: 'Transferring survivors', threat: sentryUp })) {
          s.stats.survivors = s.relay.lifeSigns;
          addLog(s, `All ${s.relay.lifeSigns} survivors aboard. Undocking`);
          startEscape(s);
        }
        break;
      }
    }
  },

  // Rows for the end screen. Only what the crew actually reached, so a loss doesn't spoil what comes later.
  endRows(game) {
    const rows = [];
    if (game.mission.late) rows.push(['Distress call', 'Followed orders, arrived late']);
    if (game.relay && game.relay.scanned) rows.push(['Survivors saved', `${game.stats.survivors} of ${game.mission.late ? 12 : game.relay.lifeSigns}`]);
    if (game.mission.offered) rows.push(['Ironwake surrender', game.stats.surrendered ? 'Accepted' : 'Refused']);
    return rows;
  },

  debrief(game) {
    if (game.over.result !== 'won') return null;
    const fate = keshFate(game), late = !!game.mission.late;
    const rell = [
      ...(late ? [
        { who: 'rell', text: 'Four of us made it. We called for an hour, Captain. Where were you?' },
        { who: 'vasko', text: 'You followed orders, Captain. That is what I need from my officers.' }]
        : [{ who: 'rell', text: `You came for us, Captain. ${game.stats.survivors || 12} of us made it off that station because of you.` }]),
      { who: 'rell', text: "One more thing. Those raiders went straight for our log archive. They didn't want the relay, Captain. They wanted what it heard." },
    ];
    if (fate === 'escaped') {
      return { id: 'm1-debrief', fate, flags: { answeredCall: late ? 'follow' : 'answer' }, lines: [...rell,
        { who: 'vasko', text: 'Good work bringing those people home. But the Ironwake cruiser got away, and its captain with it.' },
        { who: 'vasko', text: 'Next time, Captain, finish the job. Stand by for orders.' }] };
    }
    return {
      id: 'm1-debrief', fate, flags: { answeredCall: late ? 'follow' : 'answer' },
      lines: [...rell,
        { who: 'vasko', text: fate === 'prisoner' ? 'Good work out there. And you brought me something we can use: an Ironwake captain, alive.'
          : 'Good work out there. A victory and your crew pulled Captain Kesh out of an escape pod. An Ironwake captain, alive.' },
        { who: 'vasko', text: 'She will stand trial at Bastion Station, in public. The fringe worlds need to see what rebellion costs. Bring her in.' },
        { who: 'kesh', text: fate === 'prisoner' ? 'A show trial. You know what happens to me and my crew once the cameras are off.' : 'You already destroyed my ship. Now he wants to put me on display, that’s what happens when you stand up for freedom.' },
        { who: 'kesh', text: fate === 'prisoner' ? 'I surrendered to you, Captain, not to him. Give me a shuttle and a head start, and I will pull my crew out of this war.'
          : 'I tried to surrender, Captain. You destroyed my ship anyway, and my crew with it. Give me a shuttle and a head start, and I will find out who sent us here to die.' }],
      vote: { id: 'kesh', q: 'What do we do with Captain Kesh?', fallback: 'handover',
        opts: [{ id: 'handover', label: 'Hand her over at Bastion Station' }, { id: 'release', label: 'Give her a shuttle and let her go' }] },
      after: {
        handover: [
          { who: 'vasko', text: 'The right call, Captain. Bring her to Bastion. Your orders will follow.' },
          { who: 'kesh', text: 'We will find out how the Accord treats an enemy who surrenders. Watch closely, Captain.' }],
        release: [
          { who: 'kesh', text: "A shuttle and a head start. I won't forget this, Captain. Neither will the Ironwake." },
          { who: 'vasko', text: 'Escaped? An Ironwake captain walked out of your brig and flew off in one of your shuttles? I want a full report, Captain. Commander Ven will be reading it.' }],
      },
    };
  },
};

// What happened to Captain Kesh: taken prisoner (surrendered), pulled from an escape pod (her cruiser
// destroyed), or gone (her cruiser was still out there when we jumped).
export function keshFate(game) {
  const c = game.enemies.find((e) => e.type === 'destroyer');
  if (game.stats.surrendered || game.stats.prisonerAboard) return 'prisoner';
  if (!c || c.dead) return 'pod';
  return 'escaped';
}

function arrive(s) {
  const m = s.mission;
  placeShip(s, 0, 0);
  s.comms = null;
  station(s, { ...RELAY, name: 'Kessa Relay', lifeSigns: m.late ? 4 : 12 });
  // A debris field between the arrival point and the relay, with gaps wide enough to fly through.
  // The field is wide, so going around it is the long way.
  debrisField(s, { count: 50, x: [-1300, 1300], y: [-1300, -320], clear: [{ x: 0, y: 0, r: 300 }, { ...RELAY, r: 260 }] });
  // Ambushers wait past the debris, so the fight starts in open space once Helm clears the rocks.
  // A cloaked sentry waits behind the relay and only shows itself once we dock.
  m.ambushers = lurk(s, [{ type: 'frigate', x: -520, y: -1880 }, { type: 'destroyer', x: 300, y: -2380 }, { type: 'frigate', x: 560, y: -1820 }]);
  for (const e of byIds(s, m.ambushers)) if (e.type === 'destroyer') e.holdAt = 0.4; // Kesh always gets to offer her surrender
  m.platform = spawnEnemy(s, 'platform', { x: 320, y: -2000, dormant: true, cloaked: true }).id;
  m.jumpAllowed = false;
  setBeat(s, 'arrive', 'Reach Kessa Relay through the debris. Science: scan the relay for survivors.');
  flash(s, 'ARRIVED: KESSA RELAY');
  addLog(s, 'Jump complete. Debris field ahead. The relay has stopped answering');
}

// The jump to Kessa opens: Science plots, Engineering powers the engines, Helm jumps.
function toBrief(s) {
  s.mission.jumpAllowed = true;
  setBeat(s, 'brief', 'Science: plot the jump to Kessa Relay. Engineering: Engines 3+. Helm: jump.');
}

function offerSurrender(s, hurt) {
  const m = s.mission;
  m.offered = true; hurt.passive = true; hurt.surrender = true;
  const stood = s.torps.filter((p) => p.owner === 'ship' && p.target === hurt.id);
  for (const p of stood) p.life = 0;
  if (stood.length) addLog(s, `${stood.length} torpedo${stood.length > 1 ? 'es' : ''} stood down: target is surrendering`);
  hail(s, { id: 'surrender', enemy: hurt.id, from: hurt.name, who: 'kesh', expires: 30,
    text: "We yield! We'll power down, and I'll come over to you by shuttle. Hold your fire and I'll tell you what's coming.",
    options: [{ id: 'accept', label: 'Accept: they stand down' }, { id: 'refuse', label: 'Refuse: keep fighting' }] });
  setBeat(s, 'surrender', 'The Ironwake cruiser is surrendering. Captain decides. Science answers the hail.');
  flash(s, 'INCOMING HAIL');
  addLog(s, `${hurt.name} wants to surrender`);
}

// Kesh's shuttle flies from her cruiser to our ship. When it docks, she's our prisoner and gives her warning.
function shuttleStep(s, dt) {
  const p = s.shuttle; if (!p) return;
  const dx = s.ship.x - p.x, dy = s.ship.y - p.y, d = Math.hypot(dx, dy), v = 55 + Math.abs(s.ship.v); // slow enough to watch, fast enough to catch a moving ship
  if (d < 26 || s.over) {
    s.shuttle = null; s.stats.prisonerAboard = true;
    addLog(s, "Kesh's shuttle has docked. She's in the brig");
    addLog(s, 'Kesh: "Our Dreadnought is on its way. When it shows up, run."');
    outcome(s, 'Captain Kesh', 'Shuttle docked. Captain Kesh is in our brig. She warned us: their Dreadnought is on its way. When it shows up, run.');
    return;
  }
  p.x += (dx / d) * v * dt; p.y += (dy / d) * v * dt; p.h = Math.atan2(dy, dx);
}

function startRescue(s) {
  setBeat(s, 'rescue', 'Dock with the relay: Tactical drops shields, Helm gets close at speed under 5.');
  s.mission.dockAllowed = true;
  flash(s, 'AREA CLEAR');
  addLog(s, 'Ambush over. Survivors are waiting at the relay');
}

function startEscape(s) {
  const m = s.mission;
  allowJump(s, { scramble: m.warned ? 0 : 20 });
  const a = Math.random() * Math.PI * 2;
  const dn = spawnEnemy(s, 'cruiser', { x: s.ship.x + Math.cos(a) * 1150, y: s.ship.y + Math.sin(a) * 1150 });
  dn.h = a + Math.PI; jumpIn(s, dn); // arrives pointed at us
  alarmAll(s, 'DREADNOUGHT INCOMING');
  addLog(s, m.warned ? 'The Ironwake captain was right. Their Dreadnought just jumped in!' : 'Jump signature detected. Something big is here!');
  setBeat(s, 'escape', "Get out! Plot a jump and go. Don't fight the Dreadnought.");
  flash(s, 'DREADNOUGHT INCOMING');
}
