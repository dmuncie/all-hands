// Mission 2b: "Inspection" (the crew let Kesh go). brief -> arrive -> boarding -> search -> choice -> fight -> won
// Commander Ven comes aboard to check the story that Kesh escaped. Science scans debris signals while
// she watches. Kesh privately tells Science where her shuttle is. A freighter turns up: report it or cover for it.
//   report: Varrek's frigates jump in to cover the freighter's escape and come for us.
//   cover:  the freighter slips away, then Varrek's frigates go for Ven's corvette anyway. Protect it.
// Debrief vote: tell Ven the truth about the shuttle, or stick to the story (flag shuttleTruth).
import { setBeat, flash, outcome, hail, alarmAll, debrisField, station, placeShip, byIds,
  win, lose, addLog, dist, spawnEnemy, spawnFriendly, liveFriendly, addSite, whisper, jumpIn } from './kit.js';

const WARDEN_AT = { x: 230, y: -250 };
const HAULER_AT = { x: 1450, y: -1250 };
// Five debris signals. Whichever one Science scans, the findings come in this order, so nobody skips part of
// the story: the 5th scan is always the drive trail that gives the game away.
const SITES = [
  { x: -380, y: -700, name: 'Debris signal A' }, { x: 420, y: -880, name: 'Debris signal B' }, { x: -720, y: -1150, name: 'Debris signal C' },
  { x: 780, y: -1350, name: 'Debris signal D' }, { x: 80, y: -1680, name: 'Debris signal E' },
];
const FINDINGS = [
  { found: 'Rock and ice. Nothing suspicious.', ven: 'Keep going.' },
  { found: 'Relay hull plating, burned in the ambush.', ven: "That's from the relay. Expected." },
  { found: 'Dozens of torpedo casings from the Dreadnought.', ven: 'The Dreadnought came here to kill whoever answered that distress call, Captain. You were lucky to get out.' },
  { found: "A hull panel from Kesh's cruiser.", ven: "Her cruiser was hit here. We're looking for the shuttle, keep looking." },
  { found: 'A shuttle drive trail: a slow, steady burn out of the field. No sign anyone chased it.', ven: 'An escaping prisoner runs at full burn, Captain. This shuttle took its time, and nobody chased it.', key: true },
];

export default {
  id: 'mission2b', num: 2, title: 'Inspection',
  blurb: "Commander Ven is coming to check the story about Kesh's shuttle.",

  start(s) {
    s.balance = { tough: 1.5, dmg: 2.5 }; // three frigates and a friendly gunboat: they hit harder to make it a fight
    setBeat(s, 'brief', 'Science: plot the jump to Kessa. Engineering: Engines 3+. Helm: jump.');
    flash(s, 'MISSION 2: INSPECTION', 5);
    hail(s, { id: 'brief', from: 'Fleet Command', who: 'vasko',
      text: "Commander Ven is reviewing your report on Captain Kesh's escape. She wants to search the Kessa debris field for any trace of the shuttle Kesh escaped in. Meet her corvette there and give her whatever she asks for.",
      options: [{ id: 'ack', label: 'Understood. Jumping to Kessa' }] });
  },

  onComms(s, c, choice) {
    const m = s.mission;
    if (c.id === 'brief') { addLog(s, 'Science: orders acknowledged'); return; }
    if (c.id === 'ven-aboard') return sendShuttle(s);
    if (c.id !== 'inspect') return;
    const cover = choice === 'cover' && !c.timedOut;
    m.choice = cover ? 'cover' : 'report';
    if (cover) {
      outcome(s, c.from, 'Ven: "A fringe hauler. Log it and move on." The freighter is slipping away.');
      addLog(s, 'Ven: "Log it as a fringe hauler, then."');
      const h = liveFriendly(s, m.hauler); if (h) h.route = [{ x: HAULER_AT.x + 1600, y: HAULER_AT.y - 300 }];
      m.raidAt = s.t + 15;
      setBeat(s, 'quiet', 'Hold position with the Warden while Ven finishes the inspection.');
    } else {
      outcome(s, c.from, c.timedOut ? 'Ven saw it on the main screen anyway: an Ironwake freighter with an Accord shuttle on its hull.' : 'Ven: "An Ironwake freighter. With an Accord shuttle docked on it. Thank you, Captain. Late as that is."');
      addLog(s, 'Ven: "She did not escape, did she?"');
      raid(s, 'report');
    }
  },

  onJump(s) { if (s.mission.beat === 'brief') arrive(s); },

  step(s, dt) {
    const m = s.mission;
    if (m.warden) {
      if (!liveFriendly(s, m.warden) && !s.over) { lose(s, "The Warden was destroyed with Ven's crew aboard."); flash(s, 'WARDEN DESTROYED', 10); return; }
    }
    if (s.over) return;
    shuttleStep(s, dt);
    switch (m.beat) {
      case 'search': {
        const done = s.sites.filter((x) => x.scanned);
        for (const st of done) if (!m.heard.includes(st.id)) {
          m.heard.push(st.id);
          if (st.tag && st.tag.ven) addLog(s, `Ven: "${st.tag.ven}"`);
        }
        if (done.length >= 2 && !m.whispered) {
          m.whispered = true;
          whisper(s, 'science', 'Kesh',
            "It's Kesh. That drive trail leads to a freighter running dark at the far edge of the field. Ironwake families leaving the war, with my shuttle docked to its hull. If Ven finds it, the Accord will destroy it. Steer her search away from it, if you can.");
        }
        const keyFound = s.sites.some((x) => x.scanned && x.tag && x.tag.key);
        if (keyFound || s.t - m.beatAt > 200) reveal(s); // the drive trail, or Ven spots the freighter herself
        else m.objective = `Science: scan the debris signals (${done.length} of ${SITES.length}). Commander Ven is watching.`;
        break;
      }
      case 'choice':
        if (s.comms && s.comms.id === 'inspect' && s.comms.expires && s.t > s.comms.expires) {
          const c = { ...s.comms, timedOut: true }; s.comms = null; this.onComms(s, c, 'report');
        }
        break;
      case 'quiet': {
        const h = liveFriendly(s, m.hauler);
        if (h && dist(h, HAULER_AT) > 900) h.hidden = true; // gone into the dark
        if (s.t >= m.raidAt) raid(s, 'cover');
        break;
      }
      case 'fight': {
        const h = liveFriendly(s, m.hauler);
        if (h && !h.hidden && dist(h, HAULER_AT) > 900) { h.hidden = true; addLog(s, 'The freighter has slipped away'); }
        const left = byIds(s, m.foes).filter((e) => !e.dead && !e.fleeing);
        if (!left.length) {
          addLog(s, "Varrek's frigates are gone. Ven is heading back to the Warden");
          win(s, m.choice === 'cover' ? 'The Warden survived. The freighter got away.' : "Varrek's frigates driven off.");
        } else if (m.choice === 'cover') {
          const w = liveFriendly(s, m.warden);
          m.objective = `Protect the Warden (hull ${Math.round((w.hull / w.maxHull) * 100)}%). Varrek's frigates are going for it.`;
        }
        break;
      }
    }
  },

  endRows(game) {
    const m = game.mission, rows = [];
    rows.push(['Debris signals scanned', `${(game.sites || []).filter((x) => x.scanned).length} of ${SITES.length}`]);
    if (m.choice) rows.push(['The freighter', m.choice === 'cover' ? 'Covered for it' : 'Reported it']);
    const w = (game.friendlies || []).find((f) => f.id === m.warden);
    if (w) rows.push(['The Warden', w.dead ? 'Destroyed' : `Hull ${Math.round((w.hull / w.maxHull) * 100)}%`]);
    return rows;
  },

  debrief(game) {
    if (game.over.result !== 'won') return null;
    const cover = game.mission.choice === 'cover';
    return {
      id: 'm2b-debrief', flags: { inspection: cover ? 'cover' : 'report' },
      lines: cover ? [
        { who: 'ven', text: "Varrek's frigates came straight for my ship. Someone told them I was here." },
        { who: 'ven', text: 'Your report says Kesh escaped. I found a shuttle that left at an easy burn, and no record that anyone chased it.' },
        { who: 'kesh', text: '(private channel) We got clear, Captain. The families are safe. I owe you twice now.' },
        { who: 'ven', text: 'I am going to ask you once, Captain. What happened to that shuttle?' },
      ] : [
        { who: 'ven', text: 'You reported that freighter, Captain. Thank you. You also wrote that Kesh escaped. A prisoner does not escape to a freighter that was already waiting for her.' },
        { who: 'kesh', text: "(private channel) Varrek's frigates got the families out. No thanks to you, Captain." },
        { who: 'ven', text: 'I am going to ask you once. What happened to that shuttle?' },
      ],
      vote: { id: 'shuttleTruth', q: 'What do we tell Commander Ven?', fallback: 'deny',
        opts: [{ id: 'confess', label: 'The truth: we let Kesh go' }, { id: 'deny', label: 'Stick to the story: she escaped' }] },
      after: {
        confess: [
          { who: 'ven', text: 'Thank you. I will write it as a judgment call made under fire. Command will not like it, and I will make sure they read it anyway.' },
          { who: 'vasko', text: 'Captain. Report to my office, when you are back. Until then, you have new orders: the Teyl border.' }],
        deny: [
          { who: 'ven', text: 'Then that is what my report will say. For now.' },
          { who: 'vasko', text: 'Inspection closed. You have new orders, Captain: the Teyl border.' }],
      },
    };
  },
};

function arrive(s) {
  const m = s.mission;
  placeShip(s, 0, 0);
  s.comms = null;
  station(s, { x: -650, y: -1500, name: 'Kessa Relay', lifeSigns: 0, scanned: true, scanProg: 1 });
  debrisField(s, { count: 18, x: [-1150, 1150], y: [-1950, -380], gap: 150,
    clear: [{ x: 0, y: 0, r: 320 }, { x: -650, y: -1500, r: 260 }, { ...WARDEN_AT, r: 160 }, ...SITES.map((p) => ({ x: p.x, y: p.y, r: 110 }))] });
  for (const p of SITES) addSite(s, { ...p, found: null });
  s.siteQueue = FINDINGS.map((f) => ({ ...f }));
  m.warden = spawnFriendly(s, 'corvette', { ...WARDEN_AT, h: -Math.PI / 2, name: 'ACS Warden', armed: true, dmg: 8, rate: 2.2, shield: 50, hull: 150, cargo: "Commander Ven's corvette. 40 crew" }).id;
  m.hauler = spawnFriendly(s, 'freighter', { ...HAULER_AT, h: 0, name: 'Dark freighter', side: 'fringe', tint: '#b07a5c', hidden: true, speed: 30,
    cargo: 'Ironwake families, about 60. An Accord shuttle is docked on the hull.' }).id;
  m.heard = [];
  m.jumpAllowed = false;
  setBeat(s, 'arrive', "Commander Ven's corvette, the Warden, is alongside. She's sending her shuttle over.");
  flash(s, 'ARRIVED: KESSA DEBRIS FIELD');
  addLog(s, 'Jump complete. The Warden is off our starboard bow');
  hail(s, { id: 'ven-aboard', from: 'ACS Warden', who: 'ven',
    text: 'Captain. I will run this inspection from your bridge, where I can see what your crew sees. My shuttle is on its way.',
    options: [{ id: 'ack', label: 'Welcome aboard, Commander' }] });
}

function sendShuttle(s) {
  const m = s.mission, w = liveFriendly(s, m.warden);
  if (m.shuttleSent || !w) return;
  m.shuttleSent = true;
  s.shuttle = { x: w.x, y: w.y, label: "Ven's shuttle", kind: 'ac' };
}

// Ven's shuttle flies across to us. When it docks, she's on the bridge and the search begins.
function shuttleStep(s, dt) {
  const p = s.shuttle; if (!p) return;
  const dx = s.ship.x - p.x, dy = s.ship.y - p.y, d = Math.hypot(dx, dy), v = 60 + Math.abs(s.ship.v);
  if (d < 26) {
    s.shuttle = null;
    addLog(s, 'Commander Ven is on the bridge');
    outcome(s, 'Commander Ven', 'Ven is aboard and watching the main screen. Science: scan the debris signals.');
    setBeat(s, 'search', `Science: scan the debris signals (0 of ${SITES.length}). Commander Ven is watching.`);
    flash(s, 'SEARCH THE DEBRIS FIELD');
    return;
  }
  p.x += (dx / d) * v * dt; p.y += (dy / d) * v * dt; p.h = Math.atan2(dy, dx);
}

function reveal(s) {
  const m = s.mission, h = liveFriendly(s, m.hauler);
  if (h) { h.hidden = false; h.scanned = false; h.route = [{ x: HAULER_AT.x + 200, y: HAULER_AT.y - 40 }]; }
  addLog(s, 'Contact at the far edge of the field, running dark');
  hail(s, { id: 'inspect', from: 'Commander Ven', who: 'ven', expires: 35,
    text: 'There. A freighter at the far edge of the field, running dark, with something docked on its hull. Your Science officer has the better sensors, Captain. What is it?',
    options: [{ id: 'report', label: "Report it: Ironwake freighter, Kesh's shuttle aboard" }, { id: 'cover', label: 'Cover for it: a fringe hauler, nothing to see' }] });
  setBeat(s, 'choice', 'Ven wants to know what that freighter is. Captain decides. Science answers.');
  flash(s, 'CONTACT: DARK FREIGHTER');
}

// Varrek's frigates jump in. Reported: they shield the freighter's escape and come for us. Covered: they go for the Warden.
function raid(s, why) {
  const m = s.mission, w = liveFriendly(s, m.warden);
  const near = why === 'cover' && w ? w : liveFriendly(s, m.hauler) || HAULER_AT;
  const spots = [[-1000, -700], [950, -750], [100, 1100]]; // jump in well clear, then close in
  m.foes = spots.map(([dx, dy]) => { const e = spawnEnemy(s, 'frigate', { x: near.x + dx, y: near.y + dy }); e.h = Math.atan2(-dy, -dx); jumpIn(s, e); return e.id; });
  if (why === 'cover') for (const e of byIds(s, m.foes)) e.target = m.warden;
  else { const h = liveFriendly(s, m.hauler); if (h) h.route = [{ x: HAULER_AT.x + 1600, y: HAULER_AT.y - 300 }]; }
  alarmAll(s, 'IRONWAKE FRIGATES', 'Look at the main screen');
  addLog(s, why === 'cover' ? "Three of Varrek's frigates jumping in. They're going for the Warden!" : "Three of Varrek's frigates jumping in to cover the freighter!");
  setBeat(s, 'fight', why === 'cover' ? "Protect the Warden. Varrek's frigates are going for it." : "Drive off Varrek's frigates. The Warden will help.");
  flash(s, why === 'cover' ? 'PROTECT THE WARDEN' : 'IRONWAKE FRIGATES');
}
