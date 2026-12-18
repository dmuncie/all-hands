// Host: runs the simulation, draws the main viewscreen, relays state to stations.
import { hostRoom, transportName } from './net.js';
import { newGame, step, applyInput, snapshot, SYSTEMS, BEAM_RANGE } from './sim.js';
import { fitCanvas, drawTactical, drawForward, drawStars } from './draw.js';
import { createAutopilot } from './autopilot.js';
import * as Camp from './campaign.js';
import { createHail } from './hail.js';
import { debriefFor } from './scenes.js';
import { MISSIONS, nextMission } from './missions/index.js';

const ROLES = ['helm', 'tactical', 'engineering', 'science'];
const ROLE_NAMES = { helm: 'Helm', tactical: 'Tactical', engineering: 'Engineering', science: 'Science/Ops', captain: 'Captain' };
const TICK = 1 / 30, SEND_MS = 100;

export function startHost(app) {
  app.innerHTML = `
    <div class="host" id="host">
      <div class="hud">
        <div class="stat ship-name" id="h-ship"></div>
        <div class="stat"><b>Hull</b><span id="h-hull" class="band">OK</span></div>
        <div class="stat"><b>Shields</b><span id="h-sh">UP</span></div>
        <div class="stat inc" id="h-inc"></div>
        <div class="stat" id="h-alert"></div>
        <div class="code">Room <b id="h-code">····</b> · <span id="h-players">0</span>/4 aboard · <span id="h-time">0:00</span></div>
      </div>
      <div class="view" id="view">
        <div class="stage" id="stage"><canvas id="bg"></canvas><canvas id="gl"></canvas><canvas id="screen"></canvas></div>
        <div class="vframe" id="vframe"><i></i><i></i><i></i><i></i></div>
        <div class="log" id="log"></div>
        <div class="crewpanel hidden" id="crew"></div>
        <div class="lobby" id="lobby"><div class="lobby-inner">
          <div class="qr" id="qr"></div>
          <div>
            <div class="small">Join on your phone, room code</div>
            <div class="big-code" id="big-code">····</div>
            <div class="join-url" id="join-url">Connecting…</div>
            <div class="camp" id="camp">
              <label class="small" for="ship-in">Ship</label><input id="ship-in" maxlength="24" spellcheck="false" autocomplete="off">
              <span class="small">Campaign <b id="camp-code"></b> · <span id="camp-info"></span></span>
              <button class="link" id="camp-load-btn">Continue another</button><button class="link" id="camp-new">New campaign</button>
              <span class="camp-load hidden" id="camp-load"><input id="camp-code-in" placeholder="VEGA-7K2" maxlength="12" autocomplete="off"><button class="link" id="camp-go">Load</button><span class="small" id="camp-err"></span></span>
            </div>
            <div class="slots" id="slots"></div>
            <div class="row" style="gap:8px;margin:0 0 4px"><button class="secondary" id="auto" style="width:auto;margin:0;padding:10px 16px">Autopilot for empty stations: ON</button><button class="secondary" id="frame-btn" style="width:auto;margin:0;padding:10px 16px">Viewscreen frame: ON</button></div>
            <p class="small" style="margin:0 0 8px">Bots crew any station nobody picked. Players can join mid-game and take over.</p>
            <div class="row"><button class="primary" id="launch">Launch Mission 1: Silent Relay</button><button class="secondary hidden" id="replay1" style="width:auto;margin-top:18px;padding:16px 24px">Replay Mission 1</button><button class="secondary" id="free" style="width:auto;margin-top:18px;padding:16px 24px">Free play</button></div>
            <p class="small hidden" id="next-note" style="margin-top:8px"></p>
            <p style="margin-top:10px"><a href="#" id="pick-toggle" class="small">Practice a mission</a></p>
            <div id="mission-pick" class="mission-pick hidden"><div class="pick-box">
              <div class="pick-head"><h3>Practice a mission</h3><button class="secondary" id="pick-close">Close</button></div>
              <p class="small">Jump straight into any story branch. Practice runs don't change your campaign.</p>
              <div class="pick-grid">
                <button class="secondary" data-pick="mission0">Mission 0: Off the Books <span>Tutorial</span></button>
                <button class="secondary" data-pick="mission1">Mission 1: Silent Relay <span>Crew votes at the start</span></button>
                <button class="secondary" data-pick="1-late">Mission 1: Silent Relay <span>Followed orders, arrived late</span></button>
                <button class="secondary" data-pick="2a">2a: Bastion Run <span>Kesh surrendered, handed over</span></button>
                <button class="secondary" data-pick="2a-pod">2a: Bastion Run <span>Kesh from an escape pod, handed over</span></button>
                <button class="secondary" data-pick="2b">2b: Inspection <span>Kesh surrendered, let go</span></button>
                <button class="secondary" data-pick="2b-pod">2b: Inspection <span>Kesh from an escape pod, let go</span></button>
                <button class="secondary" data-pick="2c">2c: Kessa Hope <span>Kesh's cruiser got away</span></button>
              </div>
            </div></div>
            <p class="small">Press D on this screen for connection stats. Keep this tab visible during play.</p>
          </div>
          <div class="sc-wrap lobby-sc"><canvas id="lobby-sc"></canvas><div class="sc-labels" id="lobby-labels"></div></div>
        </div></div>
        <div class="objective hidden" id="objective"><span class="small" id="obj-title"></span><div id="obj-text"></div></div>
        <div class="flash hidden" id="flash"></div>
        <div class="tv-comms hidden" id="tv-comms"><div id="tvc-hail"></div></div>
        <div class="over hidden" id="over"><div class="over-card"><h2 id="over-title">SHIP DESTROYED</h2><div class="sc-wrap over-sc"><canvas id="over-sc"></canvas><div class="sc-labels" id="over-labels"></div></div><table class="over-stats" id="over-stats"></table><div class="row" style="gap:12px;justify-content:center"><button class="primary hidden" id="debrief-btn">Debrief</button><button class="primary" id="restart">Back to lobby</button></div></div></div>
        <div class="scene hidden" id="scene"><div class="scene-card"><div id="scene-hail"></div><div class="scene-vote hidden" id="scene-vote"></div><div class="small scene-hint" id="scene-hint"></div></div></div>
        <div class="debug hidden" id="debug"></div>
        <div class="corner hidden" id="corner"><div class="qr-sm" id="qr-sm"></div><div><div class="small">Join or rejoin</div><b id="c-code"></b><div id="c-open" class="small"></div></div></div>
      </div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  let game = newGame(), running = false, startedAt = 0, autopilotOn = true, ap = createAutopilot();
  const autoRoles = () => (autopilotOn && running ? ROLES.filter((r) => !holders[r]) : []);
  const clients = new Map(); // conn.id -> { conn, role, clientId, rtt, inCount, joinedAt, reconnects }
  const holders = {}; // role -> clientId
  const reconnects = {};
  const net = { sent: 0, bytes: 0, rate: 0, bytesRate: 0, lastCalc: performance.now() };
  let code = null;

  const room = hostRoom({
    onOpen(c) {
      code = c;
      const url = `${location.origin}${location.pathname}?room=${c}${transportName() === 'local' ? '&net=local' : ''}`;
      $('h-code').textContent = c; $('big-code').textContent = c; $('join-url').textContent = url.replace(/^https?:\/\//, '');
      $('c-code').textContent = c;
      try {
        const q = window.qrcode(0, 'M'); q.addData(url); q.make();
        const svg = q.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
        $('qr').innerHTML = svg; $('qr-sm').innerHTML = svg;
      } catch (e) { $('qr').textContent = c; }
    },
    onConnect(conn) { clients.set(conn.id, { conn, role: null, clientId: null, rtt: null, inCount: 0, joinedAt: performance.now(), lastSeen: performance.now() }); },
    onData(conn, m) {
      const cl = clients.get(conn.id); if (!cl || !m) return;
      cl.inCount++; cl.lastSeen = performance.now();
      if (m.t === 'hello') return hello(cl, m);
      if (m.t === 'ping') return conn.send({ t: 'pong', ts: m.ts });
      if (m.t === 'rtt') { cl.rtt = m.ms; cl.fps = m.fps; return; }
      if (m.t === 'in' && cl.role && running) applyInput(game, cl.role, m.a, m.v);
      if (m.t === 'char' && cl.role) return pickChar(cl, m);
      if ((m.t === 'vote' || m.t === 'decide' || m.t === 'next') && cl.role) return sceneMsg(cl, m);
    },
    onClose(conn) { dropClient(conn.id); },
    onError(err) { $('join-url').textContent = 'Network error: ' + (err.message || err.type) + '. Reload to try again.'; },
  });

  // A phone that is swiped away or loses signal may never send a clean "close".
  // Stations ping every 2 seconds, so 6 seconds of silence means it is gone.
  const SILENT_MS = 6000;
  function dropClient(id) {
    const cl = clients.get(id); if (!cl) return;
    clients.delete(id);
    try { cl.conn.close(); } catch (e) {}
    if (cl.role && holders[cl.role] === cl.clientId) {
      delete holders[cl.role];
      ap.reset(cl.role); // autopilot picks the seat back up
      if (cl.role === 'helm') applyInput(game, 'helm', 'turn', 0); // never leave the ship spinning
      if (cl.role === 'science') applyInput(game, 'science', 'scan', null);
    }
    renderSlots();
    if (cl.char) for (const c of clients.values()) if (c.role) c.conn.send({ t: 'camp', camp: campInfo() });
  }
  setInterval(() => {
    const now = performance.now();
    for (const [id, c] of clients) if (now - c.lastSeen > SILENT_MS) dropClient(id);
  }, 1000);

  function hello(cl, m) {
    if (!ROLES.includes(m.role) && m.role !== 'captain') return cl.conn.send({ t: 'reject', reason: 'Unknown station' });
    const holder = holders[m.role];
    const holderLive = holder && [...clients.values()].some((c) => c !== cl && c.clientId === holder && c.role === m.role && performance.now() - c.lastSeen < SILENT_MS);
    if (holderLive && holder !== m.clientId) return cl.conn.send({ t: 'reject', reason: `${ROLE_NAMES[m.role]} is taken. Pick another station` });
    // Same device coming back: drop its stale connection.
    for (const [id, c] of clients) if (c !== cl && c.clientId === m.clientId) { clients.delete(id); try { c.conn.close(); } catch (e) {} }
    if (holder === m.clientId) reconnects[m.role] = (reconnects[m.role] || 0) + 1;
    if (running && autopilotOn && !holders[m.role] && m.role === 'helm') applyInput(game, 'helm', 'turn', 0); // taking the wheel from the bot
    cl.role = m.role; cl.clientId = m.clientId; holders[m.role] = m.clientId;
    cl.conn.send({ t: 'welcome', role: m.role, code, running, camp: campInfo() });
    renderSlots();
    if (scene) sendScene();
  }

  // ---- Campaign: ship name, crew roster, missions flown. Saved here and on the server under its code.
  let camp = Camp.loadLocal() || Camp.newCampaign();
  Camp.save(camp);
  const charOf = (role) => { const id = holders[role] && [...clients.values()].find((c) => c.clientId === holders[role] && c.role === role)?.char; return id && camp.crew[id] ? id : null; };
  const nameOf = (role) => { const id = charOf(role); return id ? camp.crew[id].name : null; };
  const activeChars = () => new Set([...clients.values()].map((c) => c.char).filter(Boolean));
  const campInfo = () => ({ code: camp.code, ship: camp.ship, crew: Camp.roster(camp, activeChars()) });
  function campChanged() {
    Camp.save(camp); renderCamp(); renderSlots();
    for (const c of clients.values()) if (c.role) c.conn.send({ t: 'camp', camp: campInfo() });
  }
  function renderCamp() {
    if (document.activeElement !== $('ship-in')) $('ship-in').value = camp.ship;
    $('camp-code').textContent = camp.code;
    const n = camp.missions.length, crew = Object.keys(camp.crew).length;
    $('camp-info').textContent = `${n ? n + (n === 1 ? ' mission' : ' missions') + ' flown' : 'new'}${crew ? ` · ${crew} crew` : ''}`;
    $('h-ship').textContent = camp.ship;
    // The launch button follows the story: the next mission on this campaign's branch.
    const M = launchTarget();
    $('launch').textContent = `Launch Mission ${M.num}: ${M.title}`;
    $('replay1').classList.toggle('hidden', M.id === 'mission1');
    const built = nextMission(camp);
    $('next-note').classList.toggle('hidden', !!built);
    $('next-note').textContent = built ? '' : "Your crew's next mission is still being written. Replay Mission 1 or try another branch with a new campaign.";
  }
  function launchTarget() {
    const want = new URLSearchParams(location.search).get('m'); // testing: ?m=mission2a
    return (want && MISSIONS[want]) || nextMission(camp) || MISSIONS.mission1;
  }
  // A phone picks a character (existing id) or names a new one.
  function pickChar(cl, m) {
    let id = m.id && camp.crew[m.id] ? m.id : null;
    const taken = id && [...clients.values()].some((c) => c !== cl && c.char === id);
    if (taken) return cl.conn.send({ t: 'charno', reason: `${camp.crew[id].name} is already at another station` });
    if (!id) {
      const name = Camp.cleanName(m.name); if (!name) return cl.conn.send({ t: 'charno', reason: 'Type a name' });
      id = 'p' + Math.random().toString(36).slice(2, 8); camp.crew[id] = { name, since: Date.now() };
    }
    cl.char = id; camp.crew[id].role = cl.role; camp.crew[id].last = Date.now();
    cl.conn.send({ t: 'charok', id, name: camp.crew[id].name });
    campChanged();
  }
  $('ship-in').addEventListener('input', () => { const n = Camp.cleanName($('ship-in').value, 24); if (n) { camp.ship = n; Camp.save(camp); $('h-ship').textContent = n; } });
  $('ship-in').addEventListener('change', () => { if (!Camp.cleanName($('ship-in').value, 24)) $('ship-in').value = camp.ship; campChanged(); });
  $('camp-load-btn').addEventListener('click', () => { $('camp-load').classList.toggle('hidden'); $('camp-code-in').focus(); });
  $('camp-new').addEventListener('click', () => {
    if ((camp.missions.length || Object.keys(camp.crew).length) && !confirmNew()) return;
    camp = Camp.newCampaign(); for (const c of clients.values()) c.char = null; campChanged();
  });
  // Two taps to start over, so one stray click can't drop the current campaign (it stays saved under its code either way).
  let newArmed = 0;
  function confirmNew() {
    if (performance.now() - newArmed < 4000) return true;
    newArmed = performance.now(); $('camp-new').textContent = 'Tap again to start a new campaign';
    setTimeout(() => { $('camp-new').textContent = 'New campaign'; }, 4000);
    return false;
  }
  async function loadCode() {
    $('camp-err').textContent = 'Loading…';
    const r = await Camp.fetchCampaign($('camp-code-in').value);
    if (!r.ok) { $('camp-err').textContent = r.error; return; }
    camp = { ...Camp.newCampaign(), ...r.campaign }; for (const c of clients.values()) c.char = null;
    $('camp-err').textContent = ''; $('camp-load').classList.add('hidden'); campChanged();
  }
  $('camp-go').addEventListener('click', loadCode);
  $('camp-code-in').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadCode(); });
  // Viewscreen frame: the bulkhead around the main screen. On by default; remembered per screen.
  let frameOn = true; try { frameOn = localStorage.getItem('ah-frame') !== 'off'; } catch (e) {}
  function renderFrame() { $('host').classList.toggle('framed', frameOn); $('frame-btn').textContent = `Viewscreen frame: ${frameOn ? 'ON' : 'OFF'}`; }
  $('frame-btn').addEventListener('click', () => { frameOn = !frameOn; try { localStorage.setItem('ah-frame', frameOn ? 'on' : 'off'); } catch (e) {} renderFrame(); });
  renderFrame();

  function renderSlots() {
    const aboard = ROLES.filter((r) => holders[r]);
    $('slots').innerHTML = ROLES.map((r) => { const who = nameOf(r);
      return `<div class="slot ${holders[r] ? 'on' : ''} ${!holders[r] && autopilotOn ? 'auto' : ''}" data-role="${r}"><b>${ROLE_NAMES[r]}</b>${holders[r] ? (who ? escapeHtml(who) : 'Joining…') : autopilotOn ? 'Autopilot' : 'Open'}</div>`; }).join('')
      + `<div class="slot captain ${holders.captain ? 'on' : ''}" data-role="captain"><b>Captain</b>${holders.captain ? (nameOf('captain') ? escapeHtml(nameOf('captain')) : 'Joining…') : 'Optional'}</div>`;
    $('h-players').textContent = aboard.length;
    const open = ROLES.filter((r) => !holders[r]).map((r) => ROLE_NAMES[r]);
    $('c-open').textContent = !open.length ? 'All stations crewed' : autopilotOn ? `Autopilot: ${open.join(', ')}. Scan to take over` : `Open: ${open.join(', ')}`;
    $('corner').classList.toggle('alert', open.length > 0 && !autopilotOn);
    $('auto').textContent = `Autopilot for empty stations: ${autopilotOn ? 'ON' : 'OFF'}`;
  }
  renderSlots(); renderCamp();

  $('auto').addEventListener('click', () => { autopilotOn = !autopilotOn; renderSlots(); });
  // Practice runs: any mission, with the story flags its branch needs. Nothing they do is saved to the campaign.
  const PRACTICE = {
    mission0: { mode: 'mission0', flags: {} },
    mission1: { mode: 'mission1', flags: {} },
    '1-late': { mode: 'mission1', flags: { practiceCall: 'follow' } }, // skips the vote and arrives late
    '2a': { mode: 'mission2a', flags: { kesh: 'handover', keshFate: 'prisoner' } },
    '2a-pod': { mode: 'mission2a', flags: { kesh: 'handover', keshFate: 'pod' } },
    '2b': { mode: 'mission2b', flags: { kesh: 'release', keshFate: 'prisoner' } },
    '2b-pod': { mode: 'mission2b', flags: { kesh: 'release', keshFate: 'pod' } },
    '2c': { mode: 'mission2c', flags: { keshFate: 'escaped' } },
  };
  $('pick-toggle').addEventListener('click', (ev) => { ev.preventDefault(); $('mission-pick').classList.remove('hidden'); });
  $('pick-close').addEventListener('click', () => $('mission-pick').classList.add('hidden'));
  $('mission-pick').addEventListener('click', (ev) => { if (ev.target.id === 'mission-pick') $('mission-pick').classList.add('hidden'); }); // click outside closes
  for (const b of document.querySelectorAll('[data-pick]')) b.addEventListener('click', () => { $('mission-pick').classList.add('hidden'); const p = PRACTICE[b.dataset.pick]; launch(p.mode, { practice: true, flags: p.flags }); });
  function launch(mode, opts = {}) {
    game = newGame(mode, { flags: opts.flags || camp.flags }); game.practice = !!opts.practice; ap = createAutopilot(); running = true; startedAt = performance.now();
    $('lobby').classList.add('hidden'); $('over').classList.add('hidden'); $('corner').classList.remove('hidden');
    hideLobbyShip(); hideLineup();
    broadcastAll({ t: 'start' });
  }
  $('launch').addEventListener('click', () => launch(launchTarget().id));
  $('replay1').addEventListener('click', () => launch('mission1'));
  $('free').addEventListener('click', () => launch('free'));
  $('debrief-btn').addEventListener('click', () => startScene());
  $('restart').addEventListener('click', () => {
    running = false; game = newGame('free'); prev = null;
    $('over').classList.add('hidden'); $('corner').classList.add('hidden'); $('lobby').classList.remove('hidden');
    hideLineup(); showLobbyShip(); clearTimeout(sceneTimer); pendingScene = null;
    broadcastAll({ t: 'lobby' });
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'd' || e.key === 'D') $('debug').classList.toggle('hidden');
    if (e.key === 'l' || e.key === 'L') $('lobby').classList.toggle('hidden'); // show the code again mid-game
  });

  // The relay can fan one message out to every phone; other transports loop.
  function broadcastAll(m) {
    if (room.broadcast) { room.broadcast(m); return 1; }
    let n = 0; for (const c of clients.values()) if (c.role) { c.conn.send(m); n++; } return n;
  }

  // ---- simulation loop (setInterval keeps ticking if the tab loses focus briefly)
  let last = performance.now(), acc = 0;
  // Where things were one tick ago, so the 3D view can glide between ticks instead of jumping 30 times a second.
  let prev = null;
  const capture = () => ({ x: game.ship.x, y: game.ship.y, h: game.ship.h, e: new Map(game.enemies.map((e) => [e.id, [e.x, e.y, e.h]])) });
  setInterval(() => {
    const now = performance.now(); acc += Math.min(0.25, (now - last) / 1000); last = now;
    while (acc >= TICK) {
      if (running && game.vote && !scene && !game.over) startMidScene();
      if (running && !(scene && scene.def.mid)) { prev = capture(); const bots = autoRoles(); game.botSci = bots.includes('science'); ap(game, bots, ROLES.filter((r) => holders[r])); step(game, TICK); }
      acc -= TICK;
    }
  }, 1000 / 60);

  // ---- state broadcast
  setInterval(() => {
    if (!clients.size) { game.events = []; return; }
    const snap = snapshot(game), evs = game.events; game.events = [];
    // One message for everyone; each phone picks out its own station's notices.
    let ev;
    for (const e of evs) { ev = ev || {}; (ev[e.role] = ev[e.role] || []).push(e.text); }
    const msg = { t: 's', s: snap, ev, run: running, hum: ROLES.filter((r) => holders[r]).length };
    const copies = broadcastAll(msg);
    net.sent += copies; net.bytes += JSON.stringify(msg).length * copies;
    const now = performance.now();
    if (now - net.lastCalc > 1000) {
      const sec = (now - net.lastCalc) / 1000;
      net.rate = net.sent / sec; net.bytesRate = net.bytes / sec; net.sent = 0; net.bytes = 0; net.lastCalc = now;
      for (const c of clients.values()) { c.inRate = c.inCount / sec; c.inCount = 0; }
      renderDebug();
    }
  }, SEND_MS);

  function renderDebug() {
    if ($('debug').classList.contains('hidden')) return;
    const up = running ? (performance.now() - startedAt) / 1000 : 0;
    const rows = [...clients.values()].map((c) => `<tr><td>${c.role ? ROLE_NAMES[c.role] : 'joining'}</td><td>${c.rtt == null ? '…' : c.rtt + ' ms'}</td><td${c.fps != null && c.fps < 15 ? ' style="color:var(--bad)"' : ''}>${c.fps == null ? '' : c.fps + ' fps'}</td><td>${(c.inRate || 0).toFixed(1)}/s in</td><td>${reconnects[c.role] || 0} rejoin</td></tr>`).join('');
    $('debug').innerHTML = `<b>Network</b> (${transportName()})<br>Session ${fmt(up)} · ${net.rate.toFixed(0)} msg/s out · ${(net.bytesRate / 1024).toFixed(1)} KB/s<table>${rows || '<tr><td>No stations</td></tr>'}</table>`;
  }

  // ---- render loop
  const canvas = $('screen');
  let crewHtml = '', lastHull = null;
  // 3D models on the main screen. Loads in the background; until then (or if WebGL fails, or ?2d=1) the 2D art is used.
  let view3d = null;
  if (!new URLSearchParams(location.search).has('2d')) {
    import('./view3d.js').then((m) => m.createView3D($('gl'))).then((v) => { view3d = v; }).catch((e) => console.warn('3D view unavailable, using 2D', e));
  }
  // Ship turntables: the hero in the lobby, and the after-action lineup when a game ends.
  // Only on the host, and only once the 3D models can load (2D fallback skips them).
  const want3d = !new URLSearchParams(location.search).has('2d');
  let lobbySc = null, overSc = null;
  function showLobbyShip() {
    if (!want3d || lobbySc) return;
    lobbySc = import('./showcase.js').then((m) => m.createShowcase($('lobby-sc'), [{ type: 'player', label: camp.ship, sub: 'Accord cruiser' }], { labels: $('lobby-labels'), spin: 0.3 })).catch(() => null);
  }
  function hideLobbyShip() { if (lobbySc) { lobbySc.then((s) => s && s.stop()); lobbySc = null; } }
  function showLineup(won) {
    if (!want3d) return;
    hideLineup();
    const seen = game.enemies.filter((e) => e.dead || !e.hidden);
    const order = { destroyer: 0, frigate: 1, cruiser: 2, platform: 3 };
    seen.sort((a, b) => (order[a.type] ?? 9) - (order[b.type] ?? 9));
    const fate = (e) => e.dead ? ['Destroyed', won ? 'good' : 'mute']
      : (e.passive && game.stats.surrendered) ? ['Surrendered', 'good']
      : won ? ['Left behind', 'mute'] : ['Undefeated', 'bad'];
    const items = [{ type: 'player', label: camp.ship, sub: won ? `Hull ${Math.round(game.hull)}%` : 'Destroyed', tone: won ? 'good' : 'bad', dark: !won },
      ...seen.slice(0, 6).map((e) => { const [sub, tone] = fate(e); return { type: e.type, label: (e.name || '').replace(/^Ironwake /, ''), sub, tone, dark: e.dead }; })];
    overSc = import('./showcase.js').then((m) => m.createShowcase($('over-sc'), items, { labels: $('over-labels'), spin: 0.4 })).catch(() => null);
  }
  function hideLineup() { if (overSc) { overSc.then((s) => s && s.stop()); overSc = null; } }
  showLobbyShip();

  // ---- Scenes: debrief hails on the main screen, then a crew vote and the Captain's call.
  // Phones vote; the Captain's phone (if anyone is Captain) makes the final decision.
  // With no Captain, the majority decides once everyone has voted or time runs out.
  const tvHail = createHail($('tvc-hail'), { compact: true });
  const sceneHail = createHail($('scene-hail'));
  const VOTE_SECS = 45;
  let scene = null, pendingScene = null, sceneTimer = null;
  const voters = () => [...clients.values()].filter((c) => ROLES.includes(c.role));
  function tally() {
    const n = Object.fromEntries(scene.def.vote.opts.map((o) => [o.id, 0]));
    for (const c of voters()) { const v = scene.votes.get(c.clientId); if (v in n) n[v]++; }
    return n;
  }
  // A crew vote in the middle of a mission (the mission sets game.vote): the sim pauses while the scene plays.
  function startMidScene() { pendingScene = { ...game.vote, mid: true }; startScene(); }
  function startScene() {
    clearTimeout(sceneTimer);
    if (!pendingScene || scene) return;
    scene = { def: pendingScene, lines: [...pendingScene.lines], i: 0, phase: 'lines', votes: new Map(), decided: null };
    if (!scene.def.mid) game.deb = 'running';
    pendingScene = null;
    $('debrief-btn').classList.add('hidden');
    $('scene').classList.remove('hidden');
    showLine();
  }
  function showLine() {
    const l = scene.lines[scene.i];
    sceneHail.say(l.who, l.text); $('scene-vote').classList.add('hidden');
    $('scene-hint').textContent = holders.captain ? 'Captain: tap Next on your phone' : 'Press Space or click to continue';
    sendScene();
  }
  function nextLine() {
    if (!scene || scene.phase === 'vote' || scene.phase === 'decided') return;
    if (sceneHail.readFor() === 0) { sceneHail.skip(); return; }   // first tap finishes the line, second moves on
    scene.i++;
    if (scene.i < scene.lines.length) return showLine();
    if (scene.phase === 'lines' && scene.def.vote) return startVote();
    endScene();
  }
  function startVote() {
    scene.phase = 'vote'; scene.voteEnds = performance.now() + (scene.def.vote.secs || VOTE_SECS) * 1000;
    $('scene-vote').classList.remove('hidden');
    renderVote(); sendScene();
  }
  function renderVote() {
    const v = scene.def.vote, n = tally(), total = voters().length, cast = Object.values(n).reduce((a, b) => a + b, 0);
    const left = Math.max(0, Math.ceil((scene.voteEnds - performance.now()) / 1000));
    $('scene-vote').innerHTML = `<h3>${escapeHtml(v.q)}</h3>` + v.opts.map((o) => `<div class="vopt"><span>${escapeHtml(o.label)}</span><b>${n[o.id]}</b><i style="width:${total ? (n[o.id] / total) * 100 : 0}%"></i></div>`).join('')
      + `<p class="small">${cast} of ${total} crew voted · ${holders.captain ? 'The Captain decides' : `Majority decides in ${left}s`}</p>`;
    $('scene-hint').textContent = 'Crew: vote on your phones';
  }
  function decide(opt, byCaptain) {
    if (!scene || scene.phase !== 'vote') return;
    const v = scene.def.vote, n = tally();
    const top = Math.max(...Object.values(n)), leaders = Object.keys(n).filter((k) => n[k] === top);
    const crewPick = top > 0 && leaders.length === 1 ? leaders[0] : null;
    scene.decided = opt; scene.phase = 'decided'; // a short pause on the result before the follow-up hails
    const label = v.opts.find((o) => o.id === opt).label;
    const overruled = byCaptain && crewPick && crewPick !== opt;
    game.flags[v.id] = opt; // the mission reads its own choices from here
    if (!game.practice) { // practice runs leave the campaign alone
      camp.flags[v.id] = opt;
      camp.decisions = camp.decisions || [];
      camp.decisions.push({ id: scene.def.id + ':' + v.id, choice: opt, votes: n, byCaptain: !!byCaptain, overruled: !!overruled, captain: charOf('captain'), at: new Date().toISOString() });
      campChanged();
    }
    $('scene-vote').innerHTML = `<h3>${escapeHtml(v.q)}</h3><p class="decided">${byCaptain ? 'The Captain orders' : 'The crew decides'}: <b>${escapeHtml(label)}</b></p>${overruled ? '<p class="small">The Captain went against the crew.</p>' : ''}`;
    sendScene();
    setTimeout(() => { if (!scene) return; scene.phase = 'after'; scene.lines = (scene.def.after && scene.def.after[opt]) || []; scene.i = 0; if (scene.lines.length) showLine(); else endScene(); }, 3500);
  }
  function endScene() {
    if (scene && scene.def.mid) { // back to the mission: it hears the decision, then the sim runs again
      const M = MISSIONS[game.mode], v = scene.def.vote, opt = scene.decided;
      game.vote = null; scene = null; Camp.save(camp);
      if (M && M.onVote && v) M.onVote(game, v.id, opt);
      $('scene').classList.add('hidden'); broadcastAll({ t: 'scene', s: null });
      return;
    }
    if (scene && !game.practice) {
      if (scene.def.fate) camp.flags.keshFate = scene.def.fate;
      if (scene.def.flags) Object.assign(camp.flags, scene.def.flags); // choices made during the mission
    }
    scene = null; Camp.save(camp); game.deb = 'done';
    $('scene').classList.add('hidden'); $('restart').classList.remove('hidden');
    broadcastAll({ t: 'scene', s: null });
  }
  function sendScene() {
    if (!scene) return;
    const l = scene.lines[scene.i], v = scene.def.vote, n = scene.phase === 'vote' ? tally() : null;
    for (const c of clients.values()) {
      if (!c.role) continue;
      c.conn.send({ t: 'scene', s: {
        phase: scene.phase, who: l && l.who, text: l && (scene.phase === 'lines' || scene.phase === 'after') ? l.text : '',
        vote: v && (scene.phase === 'vote' || scene.phase === 'decided' || scene.phase === 'after') ? { q: v.q, opts: v.opts, tally: n, mine: scene.votes.get(c.clientId) || null, decided: scene.decided, ends: scene.phase === 'vote' ? Math.max(0, Math.round((scene.voteEnds - performance.now()) / 1000)) : 0 } : null,
        captain: !!holders.captain } });
    }
  }
  function sceneMsg(cl, m) {
    if (!scene) return;
    if (m.t === 'next' && cl.role === 'captain') return nextLine();
    if (m.t === 'vote' && ROLES.includes(cl.role) && scene.phase === 'vote' && scene.def.vote.opts.some((o) => o.id === m.opt)) {
      scene.votes.set(cl.clientId, m.opt); renderVote(); sendScene(); return;
    }
    if (m.t === 'decide' && cl.role === 'captain' && scene.phase === 'vote' && scene.def.vote.opts.some((o) => o.id === m.opt)) decide(m.opt, true);
  }
  $('scene').addEventListener('click', () => nextLine());
  window.addEventListener('keydown', (e) => { if (scene && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); nextLine(); } });
  setInterval(() => {
    if (!scene) return;
    if (scene.phase === 'lines' || scene.phase === 'after') {
      // Lines move on by themselves once read (unless a Captain is pacing them from their phone).
      const read = sceneHail.readFor();
      if (read > (holders.captain ? 15000 : Math.max(2600, sceneHail.length * 45))) nextLine();
    } else if (scene.phase === 'vote') {
      renderVote();
      const n = tally(), cast = Object.values(n).reduce((a, b) => a + b, 0), all = voters().length;
      const timeUp = performance.now() > scene.voteEnds;
      if (!holders.captain && (timeUp || (all && cast >= all))) {
        const top = Math.max(...Object.values(n)), leaders = Object.keys(n).filter((k) => n[k] === top);
        decide(top > 0 && leaders.length === 1 ? leaders[0] : scene.def.vote.fallback, false);
      }
    }
  }, 250);

  function frame() {
    const { ctx, W, H } = fitCanvas(canvas);
    const v = snapshot(game);
    v.fx = game.fx; // full-precision effects on the TV
    const mode = game.sci.screen, now = performance.now() / 1000;
    // Full precision and interpolated: the phone data is rounded, which made close ships twitch.
    // How far we are between the last two sim steps: the time left in the accumulator plus time since it was topped up.
    const a = Math.max(0, Math.min(1, (acc + (performance.now() - last) / 1000) / TICK));
    const L = (p, c) => p + (c - p) * a, LA = (p, c) => p + Math.atan2(Math.sin(c - p), Math.cos(c - p)) * a;
    const g = game.ship, P = (running && prev) || capture(); // a stale capture from the last game made the lobby ship twitch
    const rv = { ...v, ship: { ...v.ship, x: L(P.x, g.x), y: L(P.y, g.y), h: LA(P.h, g.h) },
      enemies: v.enemies.map((e) => { const ge = game.enemies.find((q) => q.id === e.id), pe = P.e.get(e.id) || [ge.x, ge.y, ge.h];
        return { ...e, x: L(pe[0], ge.x), y: L(pe[1], ge.y), h: LA(pe[2], ge.h) }; }) };

    const scale = mode === 'long' ? Math.min(W, H) / 3600 : Math.min(W, H) / 1250;
    if (view3d) {
      const bg = fitCanvas($('bg'));
      if (mode === 'forward') drawForward(bg.ctx, W, H, rv, now, 'stars'); else drawStars(bg.ctx, W, H, rv.ship, scale);
      try { view3d.render(rv, mode, W, H, scale, now); } catch (e) { console.warn('3D render failed, back to 2D', e); view3d = null; $('gl').style.display = 'none'; }
    }
    if (mode === 'forward') drawForward(ctx, W, H, rv, now, view3d ? 'overlay' : undefined);
    else {
      // panels over the screen: off-screen arrows steer clear of them
      const base = $('screen').getBoundingClientRect(), edge = [];
      for (const el of document.querySelectorAll('#host .hud, #objective, #crew, #log, #corner, #tv-comms')) {
        if (el.classList.contains('hidden')) continue;
        const r = el.getBoundingClientRect(); if (r.width && r.height) edge.push({ x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
      }
      drawTactical(ctx, W, H, rv, { simT: game.t, scale, three: !!view3d, labels: true, grid: true, hideEnemyTorps: true, arc: mode === 'tactical' ? BEAM_RANGE : 0, edge });
    }
    // Torpedoes are Science's to call, so the main screen only says they're coming, not when they'll land.
    const inc = v.torps.filter((p) => p.o === 'e').length;
    $('h-inc').textContent = inc ? `INCOMING TORPEDO${inc > 1 ? 'S x' + inc : ''}` : '';
    // Crew panel: the last thing each station did. Fixed rows, so nothing jumps around.
    $('crew').classList.toggle('hidden', !running || !!game.over);
    if (running) {
      const bots = autoRoles();
      const html = ROLES.map((r) => { const c = game.crew[r], old = !c || game.t - c.t > 8;
        const who = bots.includes(r) ? ' (bot)' : nameOf(r) ? ` · ${escapeHtml(nameOf(r))}` : '';
        return `<div class="cr ${old ? 'old' : ''}" style="--rc:var(--${r})"><b>${ROLE_NAMES[r]}${who}</b><span>${c ? escapeHtml(c.text) : '…'}</span></div>`; }).join('');
      if (html !== crewHtml) { crewHtml = html; $('crew').innerHTML = html; }
    }
    // Coarse states only. Exact numbers live on the stations, so the Captain has to ask for them.
    const band = v.hull > 66 ? 'ok' : v.hull > 33 ? 'warn' : 'bad';
    if ($('h-hull').dataset.b !== band) { $('h-hull').dataset.b = band; $('h-hull').className = 'band ' + band; $('h-hull').textContent = { ok: 'OK', warn: 'DAMAGED', bad: 'CRITICAL' }[band]; }
    $('h-sh').textContent = v.shields.up ? 'UP' : 'DOWN'; $('h-sh').className = v.shields.up ? 'band ok' : 'band bad';
    const stage = $('stage');
    if (lastHull != null && v.hull < lastHull && running) { stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake'); }
    lastHull = v.hull;
    $('h-alert').textContent = v.ship.spool ? `JUMP IN ${Math.ceil(v.ship.spool)}` : '';
    $('h-time').textContent = fmt(running ? (performance.now() - startedAt) / 1000 : 0);
    $('log').innerHTML = v.log.slice(-5).map((l) => `<div>${escapeHtml(l.text)}</div>`).join('');
    // objective, banner, hail
    const m = v.mission;
    $('objective').classList.toggle('hidden', !m || !running || !!game.over);
    if (m) { $('obj-title').textContent = `Mission ${m.num ?? 1}: ${m.title}`; $('obj-text').textContent = m.objective; }
    $('flash').classList.toggle('hidden', !(m && m.flash) || !!game.over); if (m && m.flash) $('flash').textContent = m.flash;
    $('tv-comms').classList.toggle('hidden', !v.comms);
    if (v.comms) { tvHail.say(v.comms.who || v.comms.from, v.comms.text, { title: v.comms.who ? null : 'Incoming hail' }); tvHail.extra.textContent = 'Science/Ops: answer the hail'; }
    if (game.over && $('over').classList.contains('hidden')) {
      const won = game.over.result === 'won', st = game.stats;
      $('over').classList.remove('hidden'); $('over').classList.toggle('won', won);
      $('over-title').textContent = won ? 'MISSION COMPLETE' : 'SHIP DESTROYED';
      const rows = [['Time', fmt(game.over.at)], ['Hull remaining', Math.round(game.hull) + '%']];
      // Only show mission rows the crew actually reached, so a loss doesn't spoil what comes later.
      const M = MISSIONS[game.mode];
      if (M && M.endRows) rows.push(...M.endRows(game));
      rows.push(['Enemies destroyed', st.kills], ...(st.podKills ? [['Boarding shuttles shot down', st.podKills]] : []), ['Torpedoes dodged', st.dodged], ['Torpedoes left', game.tac.torps + game.tac.tubes.filter((t) => t.state !== 'empty').length], ['Fires started', st.fires], ['Hits taken', st.hits]);
      $('over-stats').innerHTML = rows.map(([k, x]) => `<tr><td>${k}</td><td>${x}</td></tr>`).join('');
      showLineup(won);
      // Debrief: hails, and sometimes a crew vote. It starts by itself after a moment on the lineup.
      const deb = debriefFor(game);
      $('debrief-btn').classList.toggle('hidden', !deb); $('restart').classList.toggle('hidden', !!deb);
      if (!deb) game.deb = 'done';
      if (deb) { pendingScene = deb; clearTimeout(sceneTimer); sceneTimer = setTimeout(() => startScene(), 9000); }
      // Service record: every finished mission goes into the campaign (free play doesn't count).
      if (game.mode !== 'free' && !game.practice && !game.recorded) {
        game.recorded = true;
        const crew = Object.fromEntries(ROLES.map((r) => [r, charOf(r)]).filter(([, id]) => id));
        camp.missions.push({ id: game.mode, result: won ? 'won' : 'lost', at: new Date().toISOString(), secs: Math.round(game.t), hull: Math.round(game.hull),
          surrendered: !!game.stats.surrendered, kills: game.stats.kills || 0, crew });
        campChanged();
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // Keep the TV awake.
  if ('wakeLock' in navigator) { const lock = () => navigator.wakeLock.request('screen').catch(() => {}); lock(); document.addEventListener('visibilitychange', () => { if (!document.hidden) lock(); }); }
  window.__host = { get game() { return game; }, clients, holders, room }; // for testing
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
