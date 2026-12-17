// Mission 2a: "Bastion Run" (Kesh was handed over). brief -> arrive -> parley -> fight -> dock -> won
// Varrek's jammers cut us off from Bastion. Scanning or killing both jammers lets the call through and
// Bastion's patrol launches. Varrek's cruiser keeps sending boarding shuttles: three aboard and Kesh is gone.
// Debrief vote: what the captain tells the tribunal (flag testimony = 'honest' | 'command').
import { setBeat, flash, outcome, hail, alarmAll, debrisField, station, placeShip, lurk, wake, byId, byIds, dockTransfer,
  win, lose, addLog, dist, spawnFriendly, liveFriendly, launchPods } from './kit.js';

const BASTION = { x: 0, y: -2100 };
const BOARD_LIMIT = 3;

export default {
  id: 'mission2a', num: 2, title: 'Bastion Run',
  blurb: 'Deliver Captain Kesh to Bastion Station to stand trial.',

  start(s) {
    s.balance = { tough: 1.35, dmg: 1.45 }; // tuned with tests/balance.mjs
    s.stats.prisonerAboard = true;
    setBeat(s, 'brief', 'Science: plot the jump to Bastion. Engineering: Engines 3+. Helm: jump.');
    flash(s, 'MISSION 2: BASTION RUN', 5);
    hail(s, { id: 'brief', from: 'Fleet Command', who: 'vasko',
      text: 'Captain Kesh will stand trial at Bastion Station. Get her there in one piece. The Ironwake will want her back, so expect company.',
      options: [{ id: 'ack', label: 'Understood. Jumping to Bastion' }] });
  },

  onComms(s, c, choice) {
    const m = s.mission;
    if (c.id === 'brief') { addLog(s, 'Science: orders acknowledged'); return; }
    if (c.id === 'varrek') {
      if (choice === 'stall' && !c.timedOut) {
        m.stallUntil = s.t + 30; m.holdFire = true;
        outcome(s, c.from, 'Stalling. Varrek is listening for now. Science: scan both jammers to get a call through to Bastion.');
        addLog(s, 'Varrek: "Take your time, Captain. I have all day. You have one prisoner."');
        setBeat(s, 'stall', 'Stalling Varrek. Science: scan both jammers so Bastion hears us. Tactical: hold fire.');
        flash(s, 'STALLING');
      } else {
        outcome(s, c.from, c.timedOut ? 'No answer. Varrek is coming for her.' : 'Refused. Varrek is coming for her.');
        startFight(s, c.timedOut ? 'You had your chance.' : 'Then we take her the hard way.');
      }
    }
  },

  onJump(s) {
    const m = s.mission;
    if (m.beat === 'brief') return arrive(s);
  },

  step(s, dt) {
    const m = s.mission, since = s.t - m.beatAt;
    jamming(s);
    if (m.patrolUp) escort(s);
    if (m.fightOn) boarding(s);
    if (s.over) return;
    switch (m.beat) {
      case 'arrive': {
        // Varrek shows himself once we start the run in, or if the crew sits still too long.
        if (dist(s.ship, { x: 0, y: 0 }) > 260 || since > 20) parley(s);
        break;
      }
      case 'parley': {
        if (s.comms && s.comms.id === 'varrek' && s.comms.expires && s.t > s.comms.expires) {
          const c = { ...s.comms, timedOut: true }; s.comms = null; this.onComms(s, c, 'refuse');
        }
        break;
      }
      case 'stall': {
        const hit = byIds(s, m.foes).some((e) => e.shotAt > m.beatAt); // our weapons only: a bump doesn't end the stall
        if (hit) { addLog(s, 'We fired first. Varrek drops the act'); startFight(s, 'So much for talking.'); }
        else if (s.t > m.stallUntil) startFight(s, "Clever, Captain. Too clever. I know a stall when I hear one.");
        break;
      }
      case 'fight': {
        const left = byIds(s, m.foes).filter((e) => !e.dead && !e.fleeing);
        const pods = s.enemies.filter((e) => e.type === 'pod' && !e.dead);
        if (!left.length && !pods.length) startDock(s);
        break;
      }
      case 'dock': {
        if (dockTransfer(s, dt, { secs: 20, label: 'Handing over the prisoner' })) {
          s.stats.prisonerAboard = false; s.stats.delivered = true;
          addLog(s, 'Captain Kesh is in Bastion custody');
          win(s, 'Prisoner delivered to Bastion Station.');
        }
        break;
      }
    }
  },

  endRows(game) {
    const rows = [];
    if (game.mission.fightOn) rows.push(['Boarding parties aboard', `${game.stats.boarded || 0} of ${BOARD_LIMIT}`]);
    if (game.mission.patrolUp) rows.push(['Bastion patrol', game.mission.calledBy || 'Launched']);
    if (game.stats.delivered) rows.push(['Captain Kesh', 'Delivered to Bastion']);
    return rows;
  },

  debrief(game) {
    if (game.over.result !== 'won') return null;
    const boarded = game.stats.boarded || 0;
    const pod = (game.flags || {}).keshFate === 'pod'; // how Kesh came aboard in Mission 1
    return {
      id: 'm2a-debrief', flags: { varrekTalk: game.mission.stallUntil ? 'stall' : 'refuse', patrol: game.mission.calledBy || 'none' },
      lines: [
        { who: 'vasko', text: boarded ? `Varrek got ${boarded > 1 ? 'two boarding parties' : 'a boarding party'} onto your ship and still left empty-handed. Well flown, Captain.` : 'Varrek threw everything he had at you and went home empty-handed. Well flown, Captain.' },
        { who: 'ven', text: 'The tribunal sits tomorrow. They want a statement from the officer who captured Captain Kesh. That is you, Captain.' },
        { who: 'ven', text: pod // pulled from an escape pod after her surrender was refused, versus surrendered outright
          ? 'Command would like the statement to describe a dangerous war criminal who was captured, not one who tried to give up. Choose your words carefully.'
          : 'Command would like the statement to describe a dangerous war criminal who was captured, not one who gave up. Choose your words carefully.' },
        { who: 'kesh', text: pod // from the pod she never got to give her warning; she only offered to
          ? 'I tried to surrender, Captain. I was trying to warn you about the Dreadnought. Just tell them what happened.'
          : 'I ordered my crew to stand down, Captain. I warned you about the Dreadnought. Just tell them what happened.' },
      ],
      vote: { id: 'testimony', q: 'What does the captain tell the tribunal?', fallback: 'honest',
        opts: [{ id: 'honest', label: pod ? 'The truth: she tried to surrender' : 'The truth: she surrendered and warned us' }, { id: 'command', label: 'What Command wants: a captured war criminal' }] },
      after: {
        honest: [
          { who: 'ven', text: 'Noted. The tribunal will hear it. Command will hear about it too.' },
          { who: 'kesh', text: 'Thank you, Captain. That was not the safe answer.' }],
        command: [
          { who: 'ven', text: 'A sensible statement. Command appreciates officers who understand the bigger picture.' },
          { who: 'kesh', text: "You're just like the rest of them. Peace at any cost, huh Captain? Even if that cost is the lives of good people?" }],
      },
    };
  },
};

function arrive(s) {
  const m = s.mission;
  placeShip(s, 0, 0);
  s.comms = null;
  station(s, { ...BASTION, name: 'Bastion Station', model: 'bastion', r: 270, lifeSigns: 2400, scanned: true, scanProg: 1 });
  // Open space: no asteroids here (Mission 1 already had a field). The fight is about jammers and boarders.
  // Two jammers sit off our bow, Varrek's cruiser behind them. All hidden until Varrek opens the channel.
  m.jammers = lurk(s, [{ type: 'frigate', x: -420, y: -760, name: 'Ironwake Jammer' }, { type: 'frigate', x: 460, y: -820, name: 'Ironwake Jammer' }]);
  m.varrek = lurk(s, [{ type: 'destroyer', x: 60, y: -1150, name: "Varrek's Cruiser" }])[0];
  byId(s, m.varrek).escapeAt = 0.25; // Varrek runs when badly hurt; he never dies here
  m.escorts = lurk(s, [{ type: 'frigate', x: -200, y: -1250 }]);
  m.foes = [...m.jammers, m.varrek, ...m.escorts];
  for (const e of byIds(s, m.jammers)) e.jammer = true;
  m.jumpAllowed = false;
  setBeat(s, 'arrive', 'Fly to Bastion Station and dock. Prisoner aboard.');
  flash(s, 'ARRIVED: BASTION APPROACH');
  addLog(s, 'Jump complete. Bastion Station dead ahead');
}

function parley(s) {
  const m = s.mission;
  // They drop out of hiding well ahead of us (1100 to 1650 out), not on top of us.
  const at = [[-480, -1150], [520, -1200], [60, -1550], [-260, -1650]];
  byIds(s, m.foes).forEach((e, i) => { const [dx, dy] = at[i] || [0, -1300]; e.x = s.ship.x + dx; e.y = s.ship.y + dy; });
  wake(s, m.foes, [1, 2]);
  for (const e of byIds(s, m.foes)) e.passive = true; // they hold fire while Varrek talks
  m.jamming = true;
  alarmAll(s, 'IRONWAKE SHIPS', 'Look at the main screen');
  addLog(s, 'Four Ironwake ships dropping out of hiding. Our signal to Bastion is being jammed!');
  hail(s, { id: 'varrek', from: "Varrek's Cruiser", who: 'varrek', expires: 30,
    text: 'Captain. You have something of ours. Put Captain Kesh in a shuttle, and we all go home alive. Your friends at Bastion cannot hear you, so take your time.',
    options: [{ id: 'refuse', label: 'Refuse: she stands trial' }, { id: 'stall', label: 'Stall: keep him talking' }] });
  setBeat(s, 'parley', 'Varrek is hailing. Captain decides. Science answers the hail.');
  flash(s, 'INCOMING HAIL');
}

function startFight(s, line) {
  const m = s.mission;
  m.holdFire = false;
  for (const e of byIds(s, m.foes)) { e.passive = false; e.fireAt = Math.min(e.fireAt, s.t + 3); }
  m.fightOn = true; m.podsAt = s.t + 8;
  if (line) addLog(s, `Varrek: "${line}"`);
  setBeat(s, 'fight', `Beam down the boarding shuttles. ${m.patrolUp ? 'Fight alongside the Bastion patrol.' : 'Scan or destroy both jammers so Bastion hears us.'}`);
  flash(s, 'THEY OPEN FIRE');
}

// While both jammers are working, Bastion can't hear us (and our jump plot is scrambled).
// Scanning both (Science finds a gap in the noise) or destroying both lets the call through.
function jamming(s) {
  const m = s.mission; if (!m.jamming || m.patrolUp) return;
  const js = byIds(s, m.jammers), working = js.filter((e) => !e.dead && !e.fleeing);
  if (!working.length) return callPatrol(s, 'Jammers destroyed');
  if (js.every((e) => e.scanned)) return callPatrol(s, 'Science broke the jamming');
  s.sci.scrambleUntil = s.t + 1;
}

function callPatrol(s, how) {
  const m = s.mission; m.patrolUp = true; m.jamming = false; m.calledBy = how;
  const from = { x: BASTION.x, y: BASTION.y + 330 }; // launch from the end of Bastion's southern arm
  m.patrol = [
    spawnFriendly(s, 'corvette', { ...from, x: from.x - 60, h: Math.PI / 2, name: 'ACS Vigil', armed: true, dmg: 8, rate: 2.2, cargo: 'Bastion patrol. 40 crew' }).id,
    spawnFriendly(s, 'gunboat', { ...from, x: from.x + 60, h: Math.PI / 2, name: 'ACS Lancer', armed: true, dmg: 12, rate: 3, cargo: 'Bastion patrol. 65 crew' }).id,
  ];
  addLog(s, `${how}. Bastion hears us: patrol launching!`);
  if (!s.comms) hail(s, { id: 'patrol', from: 'Bastion Station', who: 'vasko', text: 'We hear you, Captain. Two patrol ships are on their way. Hold on.', options: [{ id: 'ack', label: 'Acknowledged' }] });
  flash(s, 'BASTION PATROL LAUNCHING');
  if (m.beat === 'fight') m.objective = 'Beam down the boarding shuttles. The Bastion patrol is coming to help.';
}

// The patrol flies to us and stays close; once it's in the fight, Varrek splits his fire.
function escort(s) {
  const m = s.mission;
  for (const id of m.patrol) {
    const f = liveFriendly(s, id); if (!f) continue;
    if (dist(f, s.ship) > 220) f.route = [{ x: s.ship.x + (f.type === 'corvette' ? -140 : 140), y: s.ship.y - 60 }];
  }
  if (!m.splitFire && m.fightOn && m.patrol.some((id) => { const f = liveFriendly(s, id); return f && dist(f, s.ship) < 500; })) {
    m.splitFire = true;
    const jam = byIds(s, m.jammers).find((e) => !e.dead); if (jam) jam.target = m.patrol[0];
    addLog(s, 'The patrol is drawing fire');
  }
}

// Varrek's cruiser sends a boarding shuttle at us every 12.5 seconds while it's in the fight.
function boarding(s) {
  const m = s.mission;
  if ((s.stats.boarded || 0) >= BOARD_LIMIT && !s.over) {
    addLog(s, 'Boarders reached the brig. Captain Kesh is gone');
    lose(s, 'The Ironwake took Captain Kesh back.');
    flash(s, 'PRISONER LOST', 10);
    return;
  }
  const v = byId(s, m.varrek);
  if (!v || v.dead || m.varrekGone) return;
  if (v.fleeing) {
    m.varrekGone = true;
    addLog(s, "Varrek's cruiser is breaking off!");
    outcome(s, "Varrek's Cruiser", 'Varrek: "Keep her, Captain. For now."');
    flash(s, 'VARREK IS RUNNING');
    return;
  }
  if (s.t >= m.podsAt && m.beat === 'fight') {
    m.podsAt = s.t + 12.5; // one at a time, so Tactical can deal with each
    launchPods(s, v, 1);
    flash(s, 'BOARDING SHUTTLE INBOUND');
  }
  if (m.beat === 'fight') {
    const n = s.stats.boarded || 0;
    const base = m.patrolUp ? 'Beam down the boarding shuttles. Fight alongside the Bastion patrol.' : 'Beam down the boarding shuttles. Scan or destroy both jammers so Bastion hears us.';
    m.objective = n ? `${base} Boarders aboard: ${n} of ${BOARD_LIMIT}.` : base;
  }
}

function startDock(s) {
  const m = s.mission;
  m.dockAllowed = true;
  setBeat(s, 'dock', 'Dock at Bastion Station: Tactical drops shields, Helm gets close at speed under 5.');
  flash(s, 'AREA CLEAR');
  addLog(s, 'Bastion Station is clearing us to dock');
}
