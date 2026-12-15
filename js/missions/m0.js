// Mission 0: "Off the Books". The tutorial, and the start of the mystery: Accord weapons in Ironwake hands.
// brief -> patrol -> contact (Captain: investigate or stay on route) -> fight -> jump home -> won
// Each station gets a short how-to prompt as its job comes up. Whatever the Captain picks, the raiders fight us.
// Flags: brokeCourse ('yes' | 'no', saved at the debrief), keptScans ('send' | 'keep', the debrief vote).
import { setBeat, flash, outcome, hail, placeShip, byId, byIds, fighting, allowJump, win, addLog, dist, tell,
  spawnEnemy, spawnFriendly, liveFriendly } from './kit.js';

const CARGO = 'Accord torpedoes. Military serial numbers, fleet stock.';

// How-to prompts, one per station, at the moment each job first matters.
const HOWTO = {
  patrol: {
    helm: 'Set a throttle, then steer with Port and Starboard. Hold this heading for the patrol.',
    engineering: 'You have spare power. Put it into Engines and Sensors for the patrol.',
    tactical: 'Shields are up. Watch the contacts and stay ready.',
    science: 'Your sensor screen shows contacts. Hails from other ships come to you on Comms.',
  },
  fight: {
    helm: 'Keep the raiders in front of us for the beams. Tap Evade when a torpedo is about to hit.',
    engineering: 'Power to Weapons and Shields now. If a fire starts, send a team to put it out.',
    tactical: 'Lock a raider, then fire beams and torpedoes. Match the shield frequency Science finds.',
    science: 'Scan the raiders for their shield frequency, and scan the freighter to see its cargo.',
  },
  jump: {
    helm: 'Jump when Science says the coordinates are ready.',
    engineering: 'Engines need 3 or more pips to jump.',
    tactical: 'Keep shields up until we jump.',
    science: 'Plot the jump: turn the three dials to match the coordinates.',
  },
};
const howto = (s, stage) => { for (const [r, t] of Object.entries(HOWTO[stage])) tell(s, r, '?' + t); };

export default {
  id: 'mission0', num: 0, title: 'Off the Books',
  blurb: 'A routine patrol on the Teyl border. Learn your stations.',

  start(s) {
    s.balance = { tough: 1, dmg: 1 }; // the tutorial stays gentle
    s.mission.jumpAllowed = false;
    setBeat(s, 'brief', 'Science: answer the hail from Fleet Command.');
    flash(s, 'MISSION 0: OFF THE BOOKS', 5);
    hail(s, { id: 'brief', from: 'Fleet Command', who: 'vasko',
      text: 'New ship, new crew, Captain. Fly the patrol route along the Teyl border and get your people working together. Nothing exciting out there.',
      options: [{ id: 'ack', label: 'Acknowledged. Starting patrol' }] });
  },

  onComms(s, c, choice) {
    const m = s.mission;
    if (c.id === 'brief') {
      addLog(s, 'Science: orders acknowledged');
      setBeat(s, 'patrol', 'Patrol the border. Helm: fly ahead. Engineering: spare power to Engines and Sensors.');
      howto(s, 'patrol');
      return;
    }
    if (c.id === 'contact') {
      const go = choice === 'investigate' && !c.timedOut;
      m.brokeCourse = go;
      if (go) {
        outcome(s, c.from, 'Course changed. Helm, take us in.');
        addLog(s, 'Course changed. Helm, take us in.');
        m.navTo = { x: m.spot.x, y: m.spot.y };
        setBeat(s, 'approach', 'Helm: fly to the freighter. Science: scan it once it is in sensor range.');
      } else {
        outcome(s, c.from, "Holding our route. The freighter's escort has spotted us anyway. Two raiders inbound.");
        addLog(s, "Holding our route. The freighter's escort has spotted us anyway. Two raiders inbound.");
        startFight(s, false);
      }
      return;
    }
    if (c.id === 'runner') return; // the freighter captain's taunt needs no answer
  },

  onJump(s) { if (s.mission.beat === 'home') win(s, 'Jump complete. Patrol over.'); },

  step(s, dt) {
    const m = s.mission, since = s.t - m.beatAt;
    const fr = m.freighter && s.friendlies.find((f) => f.id === m.freighter);
    if (fr && fr.scanned && !m.cargoSeen) {
      m.cargoSeen = true; s.stats.cargoScanned = true;
      addLog(s, 'Science: Cargo scan done. Those crates are Accord torpedoes. Military serial numbers, fleet stock.');
      flash(s, 'ACCORD WEAPONS ON IRONWAKE SHIPS');
    }
    runnerStep(s, fr);
    switch (m.beat) {
      case 'patrol':
        if (since > 30) contact(s);
        break;
      case 'approach': {
        const raiders = byIds(s, m.raiders);
        if (dist(s.ship, m.spot) < 900 || raiders.some((e) => !e.dormant)) {
          addLog(s, 'The freighter is moving cargo to two Ironwake raiders.');
          hail(s, { id: 'runner', from: 'Freighter captain', text: 'You should have minded your own business.', expires: 8,
            options: [{ id: 'ack', label: 'Weapons ready' }] });
          startFight(s, true);
        }
        break;
      }
      case 'fight': {
        const left = fighting(s, m.raiders);
        if (!m.spooling && left.length < m.raiders.length) {
          m.spooling = true; m.spoolAt = s.t;
          addLog(s, 'The freighter is spooling its jump drive!'); flash(s, 'FREIGHTER SPOOLING');
          if (!m.cargoSeen) tell(s, 'science', '!Scan the freighter before it jumps');
          m.objective = m.cargoSeen ? 'Finish the raiders.' : 'Science: scan the freighter before it jumps! Tactical: finish the raiders.';
        }
        if (!left.length && m.runnerGone) startHome(s);
        break;
      }
    }
  },

  endRows(game) {
    const m = game.mission, rows = [];
    if (m.brokeCourse != null) rows.push(['Course', m.brokeCourse ? 'Broke course to investigate' : 'Held the patrol route']);
    if (m.freighter) rows.push(['Freighter cargo', game.stats.cargoScanned === 'partial' ? 'Partial scan: Accord markings' : game.stats.cargoScanned ? 'Scanned: Accord torpedoes' : 'Not scanned']);
    return rows;
  },

  debrief(game) {
    if (game.over.result !== 'won') return null;
    const broke = !!game.mission.brokeCourse;
    const trail = { who: 'Science/Ops', text: "One more thing. The freighter's jump trail points toward the Kessa Relay." };
    return {
      id: 'm0-debrief', flags: { brokeCourse: broke ? 'yes' : 'no' },
      lines: [
        broke ? { who: 'vasko', text: "You left your patrol route without orders, Captain. I'll let it pass this once." }
          : { who: 'vasko', text: 'Good. You held your route and handled the trouble when it came to you.' },
        { who: 'vasko', text: 'Accord weapons on Ironwake ships are a matter for Fleet Intelligence. Send me a copy of your scans, delete any other copies, and leave it alone. Return to your patrol route.' }],
      vote: { id: 'keptScans', q: 'Vasko wants every copy of the scans. What do we do?', fallback: 'send',
        opts: [{ id: 'send', label: 'Send him everything' }, { id: 'keep', label: 'Send them, but keep a copy' }] },
      after: {
        send: [{ who: 'vasko', text: 'Thank you, Captain. That will be all.' }, trail],
        keep: [{ who: 'Science/Ops', text: 'Copy stored in my personal files, Captain. Off the books.' }, trail],
      },
    };
  },
};

// The unregistered transponder: a freighter handing crates to two raiders, off to the side of our route.
function contact(s) {
  const m = s.mission, sh = s.ship;
  const side = sh.h + Math.PI / 2, ahead = sh.h;
  m.spot = { x: Math.round(sh.x + Math.cos(side) * 1300 + Math.cos(ahead) * 500), y: Math.round(sh.y + Math.sin(side) * 1300 + Math.sin(ahead) * 500) };
  const toUs = Math.atan2(sh.y - m.spot.y, sh.x - m.spot.x);
  m.freighter = spawnFriendly(s, 'freighter', { x: m.spot.x, y: m.spot.y, h: toUs + 1.4, name: 'Unregistered freighter', side: 'fringe', cargo: CARGO }).id;
  m.raiders = [-1, 1].map((k) => {
    const e = spawnEnemy(s, 'frigate', { x: m.spot.x + Math.cos(toUs + k * 1.2) * 110, y: m.spot.y + Math.sin(toUs + k * 1.2) * 110, dormant: true, name: 'Ironwake Raider' });
    e.h = toUs; return e.id;
  });
  addLog(s, 'Science: Unregistered transponder off our route. A small freighter, operating without clearance.');
  flash(s, 'UNREGISTERED CONTACT');
  hail(s, { id: 'contact', from: 'Science/Ops', text: 'Unregistered transponder off our route. Break course to take a look?', expires: 30,
    options: [{ id: 'investigate', label: 'Investigate' }, { id: 'stay', label: 'Stay on our route' }] });
  setBeat(s, 'contact', 'Captain decides: break course to investigate, or stay on the patrol route. Science answers.');
}

function startFight(s, approached) {
  const m = s.mission;
  for (const e of byIds(s, m.raiders)) { e.dormant = false; e.fireAt = s.t + (approached ? 3 : 6); }
  m.navTo = null;
  addLog(s, 'Raiders breaking off from the freighter. Weapons hot!');
  flash(s, 'RAIDERS ATTACKING');
  setBeat(s, 'fight', 'Fight off the raiders. Science: scan the freighter to see what it carries.');
  howto(s, 'fight');
}

// The freighter holds still while its escort fights. Once a raider is down it spools up, and it jumps as soon as
// Science has its cargo scan (or after a minute and a half, scan or no scan, so the mission can't stall).
function runnerStep(s, fr) {
  const m = s.mission;
  if (!fr || m.runnerGone || !m.spooling) return;
  const ready = (m.cargoSeen && s.t - m.spoolAt > 8) || s.t - m.spoolAt > 90;
  if (!ready) return;
  m.runnerGone = true;
  s.fx.push({ k: 'jumpout', x: fr.x, y: fr.y, h: fr.h, type: 'freighter', until: s.t + 1.1, d: 1.1 });
  fr.hidden = true; fr.dead = true;
  if (!m.cargoSeen) { // the story needs the crates seen: a partial scan still caught the markings
    s.stats.cargoScanned = 'partial';
    addLog(s, 'Science: Partial scan before it jumped. Accord military markings on those crates.');
  }
  addLog(s, 'Science: The freighter jumped. I logged its jump trail.');
}

function startHome(s) {
  const m = s.mission;
  allowJump(s);
  setBeat(s, 'home', 'Area clear. Science: plot the jump home. Engineering: Engines 3+. Helm: jump.');
  flash(s, 'AREA CLEAR');
  howto(s, 'jump');
}
