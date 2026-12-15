// Mission 2c: "Kessa Hope" (Kesh escaped at Kessa). brief -> arrive -> raid -> escort -> won
// After Mission 1 the survivors were left at an Accord outpost for medical care; now a medical freighter carries
// them to Bastion to testify, and we escort it. Kesh comes back for revenge and sends boarding
// shuttles at the freighter. Her hail: stand and fight, or plead for the civilians (flag plea).
// Debrief vote: hunt Kesh down as ordered, or quietly warn her off (flag keshDebt = 'hunt' | 'warn').
import { setBeat, flash, outcome, hail, alarmAll, debrisField, station, placeShip, byId, byIds,
  win, lose, addLog, dist, spawnEnemy, spawnFriendly, liveFriendly, launchPods, jumpIn } from './kit.js';

const BASTION = { x: 0, y: -3000 };
const SAFE_R = 420; // the freighter is safe once it's this close to Bastion's center (inside the station's shields)

export default {
  id: 'mission2c', num: 2, title: 'Kessa Hope',
  blurb: 'Escort the Kessa survivors to Bastion Station.',

  start(s) {
    setBeat(s, 'brief', 'Science: plot the jump to the Kessa Hope. Engineering: Engines 3+. Helm: jump.');
    flash(s, 'MISSION 2: KESSA HOPE', 5);
    hail(s, { id: 'brief', from: 'Fleet Command', who: 'vasko',
      text: "The Kessa survivors are cleared to travel. They're on a medical freighter, the Kessa Hope, bound for Bastion to testify about the ambush. That cruiser you let get away is still out there, and Kesh knows what they saw. Escort them in.",
      options: [{ id: 'ack', label: 'Understood. Joining the escort' }] });
  },

  onComms(s, c, choice) {
    const m = s.mission;
    if (c.id === 'brief') { addLog(s, 'Science: orders acknowledged'); return; }
    if (c.id !== 'kesh') return;
    const k = byId(s, m.kesh);
    if (choice === 'plea' && !c.timedOut) {
      s.stats.plea = true;
      outcome(s, c.from, 'Kesh: "Then come and stop me yourself, Captain." Her cruiser is coming for us, not the freighter.');
      addLog(s, 'Kesh: "Fine. Then it\'s you and me, Captain."');
      if (k) k.target = null; // her cruiser goes after us; her frigates still go for the freighter
      m.podTarget = 'ship';
    } else {
      outcome(s, c.from, c.timedOut ? 'No answer. Kesh is going for the freighter.' : 'Kesh: "Then we do this the hard way."');
      addLog(s, 'Kesh: "Every one of those witnesses, Captain."');
      m.podTarget = 'freighter';
    }
    startFight(s);
  },

  onJump(s) { if (s.mission.beat === 'brief') arrive(s); },

  step(s, dt) {
    const m = s.mission, since = s.t - m.beatAt;
    if (!m.hope) return; // still at the briefing; the freighter appears when we jump in
    const hope = liveFriendly(s, m.hope);
    if (!hope && !s.over) { lose(s, 'The Kessa Hope was destroyed with everyone aboard.'); flash(s, 'KESSA HOPE DESTROYED', 10); return; }
    if (s.over) return;
    if (dist(hope, BASTION) < SAFE_R) {
      s.stats.survivors = m.n;
      addLog(s, 'The Kessa Hope is inside Bastion\'s shields');
      win(s, `All ${m.n} survivors are safe at Bastion.`);
      return;
    }
    switch (m.beat) {
      case 'arrive':
        if (since > 10) raid(s);
        break;
      case 'raid':
        if (s.comms && s.comms.id === 'kesh' && s.comms.expires && s.t > s.comms.expires) {
          const c = { ...s.comms, timedOut: true }; s.comms = null; this.onComms(s, c, 'defy');
        }
        break;
      case 'fight': {
        boarding(s);
        const left = byIds(s, m.foes).filter((e) => !e.dead && !e.fleeing);
        if (!left.length && !s.enemies.some((e) => e.type === 'pod' && !e.dead)) {
          setBeat(s, 'escort', 'Raiders gone. Stay with the Kessa Hope until it reaches Bastion.');
          flash(s, 'AREA CLEAR');
        } else {
          const pct = Math.round((hope.hull / hope.maxHull) * 100);
          m.objective = `Protect the Kessa Hope (hull ${pct}%). Tactical: beam down the boarding shuttles before they reach it.`;
        }
        break;
      }
      case 'escort':
        m.objective = `Stay with the Kessa Hope. ${Math.round(dist(hope, BASTION) / 100) / 10}k to Bastion.`;
        break;
    }
  },

  endRows(game) {
    const rows = [], hope = game.friendlies.find((f) => f.id === game.mission.hope);
    if (hope) rows.push(['Kessa Hope', hope.dead ? 'Destroyed' : `Hull ${Math.round((hope.hull / hope.maxHull) * 100)}%`]);
    if (game.mission.fightOn) rows.push(["Kesh's answer", game.stats.plea ? 'Came for us instead' : 'Went for the freighter']);
    return rows;
  },

  debrief(game) {
    if (game.over.result !== 'won') return null;
    const plea = !!game.stats.plea;
    return {
      id: 'm2c-debrief', flags: { plea: plea ? 'plea' : 'defy' },
      lines: [
        { who: 'rell', text: 'Twelve of us, Captain. Twice now. I keep running out of ways to say thank you.' },
        { who: 'vasko', text: 'The survivors will testify about Kessa. That cruiser is the problem now. Kesh knows our routes, our ships and our people.' },
        { who: 'vasko', text: 'Find her and finish it. No surrender this time.' },
        { who: 'kesh', text: plea
          ? '(private channel) You asked me to spare them, and I did. The Accord will send you after me now. Will you come?'
          : '(private channel) You protected them well, Captain. The Accord will send you after me now. Will you come?' },
      ],
      vote: { id: 'keshDebt', q: 'Vasko wants Kesh hunted down. What do we do?', fallback: 'hunt',
        opts: [{ id: 'hunt', label: 'Follow orders: hunt her down' }, { id: 'warn', label: 'Warn her quietly that we are coming' }] },
      after: {
        hunt: [
          { who: 'vasko', text: 'Good. Your orders will follow.' },
          { who: 'kesh', text: '(private channel) Then I will see you out there, Captain.' }],
        warn: [
          { who: 'kesh', text: '(private channel) A warning. From an Accord captain. I will remember that.' },
          { who: 'vasko', text: 'Command is sending you to the Teyl border, Captain. Keep your eyes open.' }],
      },
    };
  },
};

function arrive(s) {
  const m = s.mission;
  m.n = s.flags.answeredCall === 'follow' ? 4 : 12; // the crew that held position at Kessa saved only four
  placeShip(s, 0, 0);
  s.comms = null;
  station(s, { ...BASTION, name: 'Bastion Station', model: 'bastion', r: 270, lifeSigns: 2400, scanned: true, scanProg: 1 });
  // Open space: no asteroids (Mission 1 already had a field). The threat is the raid on the freighter.
  // The freighter is slow: about two minutes to Bastion, which is the window Kesh has.
  m.hope = spawnFriendly(s, 'freighter', { x: 90, y: -120, h: -Math.PI / 2, name: 'Kessa Hope', speed: 20, shield: 120, hull: 330,
    cargo: `${m.n} Kessa survivors and a medical team`, route: [{ x: 120, y: -1400 }, { x: 40, y: -2600 }, { x: BASTION.x, y: BASTION.y + 300 }] }).id;
  m.escortId = m.hope; // the autopilot Helm keeps station on this ship
  m.jumpAllowed = false;
  setBeat(s, 'arrive', 'Escort the Kessa Hope to Bastion Station. Stay close to it.');
  flash(s, 'ESCORT THE KESSA HOPE');
  addLog(s, 'Jump complete. The Kessa Hope is on our starboard side');
}

function raid(s) {
  const m = s.mission, hope = liveFriendly(s, m.hope);
  const at = (dx, dy) => ({ x: hope.x + dx, y: hope.y + dy });
  const k = spawnEnemy(s, 'destroyer', { ...at(-1100, -600), name: "Kesh's Cruiser" });
  const f1 = spawnEnemy(s, 'frigate', at(1050, -800)), f2 = spawnEnemy(s, 'frigate', at(-700, -1150));
  for (const e of [k, f1, f2]) { e.h = Math.atan2(hope.y - e.y, hope.x - e.x); jumpIn(s, e); }
  for (const e of [k, f1, f2]) e.passive = true;
  k.target = m.hope; f1.target = m.hope; // the second frigate comes for us
  m.kesh = k.id; m.foes = [k.id, f1.id, f2.id];
  k.escapeAt = 0.3; // Kesh runs when badly hurt; she never dies here
  alarmAll(s, 'KESH IS BACK');
  addLog(s, "Jump signatures! It's Kesh's cruiser, with two frigates");
  hail(s, { id: 'kesh', from: "Kesh's Cruiser", who: 'kesh', expires: 25,
    text: 'You let me walk away at Kessa, Captain. That was a mistake. The people on that freighter saw what we did. They do not reach Bastion.',
    options: [{ id: 'defy', label: 'Defy her: stand and fight' }, { id: 'plea', label: 'Plead: they are civilians, take us instead' }] });
  setBeat(s, 'raid', 'Kesh is hailing. Captain decides. Science answers the hail.');
  flash(s, 'INCOMING HAIL');
}

function startFight(s) {
  const m = s.mission;
  for (const e of byIds(s, m.foes)) { e.passive = false; e.fireAt = Math.min(e.fireAt, s.t + 3); }
  m.fightOn = true; m.podsAt = s.t + 6;
  setBeat(s, 'fight', 'Protect the Kessa Hope. Tactical: beam down the boarding shuttles before they reach it.');
  flash(s, 'PROTECT THE KESSA HOPE');
}

// Kesh's cruiser sends a boarding shuttle every 10 seconds: at the freighter, or at us if the captain pleaded.
// She breaks off when her cruiser is badly hurt; she'll be back.
function boarding(s) {
  const m = s.mission, k = byId(s, m.kesh);
  if (!k || k.dead || m.keshGone) return;
  if (k.fleeing) {
    m.keshGone = true;
    addLog(s, "Kesh's cruiser is breaking off!");
    outcome(s, "Kesh's Cruiser", 'Kesh: "This is not over, Captain."');
    flash(s, 'KESH IS RUNNING');
    return;
  }
  if (s.t >= m.podsAt) {
    m.podsAt = s.t + 10; // one at a time
    launchPods(s, k, 1, m.podTarget === 'ship' ? null : m.hope);
    flash(s, m.podTarget === 'ship' ? 'BOARDING SHUTTLE INBOUND' : 'SHUTTLE HEADING FOR THE FREIGHTER');
  }
}
