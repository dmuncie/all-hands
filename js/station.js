// Station: one player's phone. Sends inputs, draws its own slice of the ship.
import { joinRoom, transportName } from './net.js';
import { torpEta, HULL_PATCH } from './sim.js';
import { fitCanvas, drawTactical, blend } from './draw.js';
import { CAST, portrait } from './cast.js';

// A softer alert than the full-screen alarm: three purple pulses round the screen edge, a label and a short buzz.
function msgFlash(text) {
  const el = document.createElement('div'); el.className = 'msgflash';
  const span = document.createElement('span'); span.textContent = `${text}: open Comms`; el.appendChild(span);
  document.body.appendChild(el); setTimeout(() => el.remove(), 2600);
  if (navigator.vibrate) navigator.vibrate([90, 70, 90]);
}

export const ROLE_INFO = {
  helm: { name: 'Helm', blurb: 'Steer, dodge, jump', color: 'var(--helm)' },
  tactical: { name: 'Tactical', blurb: 'Lock, fire, shields', color: 'var(--tactical)' },
  engineering: { name: 'Engineering', blurb: 'Power, heat, repairs', color: 'var(--engineering)' },
  science: { name: 'Science/Ops', blurb: 'Scan, warn, plot jumps', color: 'var(--science)' },
  captain: { name: 'Captain', blurb: 'Give orders, make the calls', color: 'var(--captain)' },
};
const SYSTEMS = ['engines', 'weapons', 'shields', 'sensors'];
const WRENCH = '<svg class="wr" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M22.7 19.3l-7.4-7.4a6 6 0 0 0-7.6-7.6l3.6 3.6-2.8 2.8-3.6-3.6a6 6 0 0 0 7.6 7.6l7.4 7.4a1 1 0 0 0 1.4 0l1.4-1.4a1 1 0 0 0 0-1.4z"/></svg>';

const HOWTO = {
  captain: ['You give the orders. You see what the main screen shows, and nothing more: ask your crew for the details.',
    'When a hail comes in, Science answers it, but you decide what they say.',
    'Between missions, the crew votes on big decisions. Their votes show up on your phone, and you make the final call. You can go against them.'],
  helm: ['You fly the ship. Hold Port or Starboard to turn, slide the throttle for speed.',
    'You only see blips and debris, and you can\'t see torpedoes at all. Science counts them in: "3, 2, 1". Hit Evade on "1". Too early and it wears off before the hit. If Science is a bot, the countdown shows on your screen, and after each torpedo you see DODGED or HIT.',
    'Jumping needs coordinates from Science and Engines at 3+ from Engineering. To dock: get close, speed under 5, shields down.'],
  tactical: ['You fight. Lock a target, then fire beams. Beams only hit inside the red cone in front of the ship, so tell Helm where to point.',
    'Science can scan an enemy to reveal its shield frequency. Match it and your beams do double damage, and locks are 4 times faster.',
    'Load and fire torpedoes from 2 tubes. You run the shields: raise and drop them (down to dock), and call out their strength. The main screen doesn\'t show the numbers, so the Captain is counting on you.'],
  engineering: ['You split 12 power units across Engines, Weapons, Shields, and Sensors. Everything starts at 2, with 4 spare: decide where they go. Tap + and −, or tap a box.',
    'Each row shows what its power does right now. Sensors set how early Science sees torpedoes coming: starve them and the warning drops to a second. Boxes 5 and 6 are overcharge: big boost, but heat builds. At 100% heat the system shuts down for 10 seconds. Coolant clears heat instantly.',
    "You have 2 repair teams. Tap Fix 1 or Fix 2 on a system (or the Hull) to send a team there; tap again to call it back. Teams patch the hull only between hits, and only up to 75%. Fires first: a fire keeps heating the system until a team puts it out. You can't see outside the ship, so make the crew tell you what's coming."],
  science: ['You are the eyes. Tap Scan on a contact to learn its type and shield frequency, then tell Tactical. Switching targets pauses the first scan; its progress is kept. Torpedoes show up sooner with more sensor power: if your warning is short, ask Engineering.',
    'Helm can\'t see torpedoes, only you can. When the strip turns red, count it down out loud: "Torpedo! 3, 2, 1!" Helm hits Evade on "1". The strip shows EVADE NOW at the right moment. Answer hails when they come in.',
    'Plot jumps by matching the 3 dials to the sensor readings. You also choose what the main screen shows.'],
};

// One id per browser tab. sessionStorage survives a reload (so a player who
// refreshes gets their station back) but is not shared between tabs.
function clientId() {
  try {
    let id = sessionStorage.getItem('ah-client');
    if (!id) { id = 'c' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('ah-client', id); }
    return id;
  } catch (e) { return window.__ahId || (window.__ahId = 'c' + Math.random().toString(36).slice(2, 10)); }
}

export function startStation(app, code, role, onExit) {
  const info = ROLE_INFO[role];
  const myId = clientId();
  // Every station fits exactly one screen: no scrolling, because a tap during a scroll is lost on iPhones.
  const fitHeight = () => document.documentElement.style.setProperty('--vh', window.innerHeight + 'px');
  fitHeight(); window.addEventListener('resize', fitHeight); window.addEventListener('orientationchange', () => setTimeout(fitHeight, 300));
  document.body.classList.add('in-station');
  // Remember the seat so a player who closed the tab can rejoin in one tap.
  try { localStorage.setItem('ah-last', JSON.stringify({ room: code.toUpperCase(), role, at: Date.now() })); } catch (e) {}
  let lastFps = null;
  let link = null, welcomed = false, ui = null, prev = null, cur = null, recvAt = 0, retry = 0, pingTimer = null, exited = false;

  app.innerHTML = `<div class="station" style="--role:${info.color}" id="st">
    <div class="st-head"><h2>${info.name}</h2><button class="who" id="who" hidden></button><span class="small">Room ${code}</span>
      <div class="net"><span class="dot" id="dot"></span><span id="ping">…</span></div><button class="help" id="help" aria-label="How to play this station">?</button></div>
    <div class="obj" id="obj">Waiting for orders</div>
    <div id="body"><div class="panel">Connecting to room ${code}…</div></div>
  </div>
  <div class="cover hidden" id="cover"></div>`;
  const $ = (id) => document.getElementById(id);
  const send = (a, v) => link && link.send({ t: 'in', a, v });

  // kind: 'wait' (before launch), 'help', 'lost', 'over', 'error'. Only wait and over clear themselves.
  let coverKind = null;
  function cover(text, buttons, kind = 'error') {
    const c = $('cover');
    if (!text) { c.classList.add('hidden'); coverKind = null; return; }
    c.innerHTML = `<div class="cover-card">${text}${buttons || ''}</div>`; c.classList.remove('hidden'); c.classList.toggle('form', kind === 'feedback'); coverKind = kind;
    const back = c.querySelector('[data-back]'); if (back) back.onclick = leave;
    const ok = c.querySelector('[data-ok]'); if (ok) ok.onclick = () => cover(null);
  }
  const howto = (footer) => `<h2 style="color:${info.color}">${info.name}</h2><ul class="howto">${HOWTO[role].map((h) => `<li>${h}</li>`).join('')}</ul><p class="small">${footer}</p>`;
  const waiting = () => { if (coverKind !== 'feedback' && coverKind !== 'char') cover(howto('Waiting for the host to launch…'), '', 'wait'); };

  // ---- Who are you? Each phone picks a crew member from the campaign roster (or adds one).
  // The choice is remembered per campaign, so the same person can come back at any station.
  let camp = null, me = null, afterPick = null;
  const charKey = () => camp && `ah-char-${camp.code}`;
  const savedChar = () => { try { return localStorage.getItem(charKey()); } catch (e) { return null; } };
  function setWho() { const w = $('who'); w.hidden = !camp; w.textContent = me ? me.name : 'Set name'; }
  function pickCharacter(err) {
    if (!camp) return;
    const free = camp.crew.filter((c) => !c.busy || (me && c.id === me.id));
    const list = free.length ? `<div class="charlist">${free.map((c) => `<button class="secondary" data-char="${esc(c.id)}"><b>${esc(c.name)}</b>${c.role ? `<span>last: ${esc(ROLE_INFO[c.role] ? ROLE_INFO[c.role].name : c.role)}</span>` : ''}</button>`).join('')}</div><p class="small" style="margin:10px 0 6px">Or a new crew member</p>` : '';
    cover(`<h2 style="color:${info.color}">Who's at ${info.name}?</h2><p class="small" style="margin-top:-4px">Aboard the ${esc(camp.ship)}</p>${list}
      <div class="row" style="gap:8px"><input id="char-name" maxlength="20" placeholder="Your character's name" autocomplete="off" spellcheck="false"><button class="primary" id="char-new" style="width:auto;margin:0;padding:12px 18px">Join</button></div>
      ${err ? `<p class="err">${esc(err)}</p>` : ''}<button class="link" id="char-skip" style="margin-top:10px">Skip for now</button>`, '', 'char');
    const c = $('cover');
    for (const b of c.querySelectorAll('[data-char]')) b.onclick = () => link && link.send({ t: 'char', id: b.dataset.char });
    const go = () => { const n = $('char-name').value.trim(); if (n) link && link.send({ t: 'char', name: n }); else $('char-name').focus(); };
    $('char-skip').onclick = () => { if (lastRun) cover(null); else { coverKind = null; waiting(); } }; // play unnamed; tap the header button later to pick
    $('char-new').onclick = go; $('char-name').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }
  $('who').onclick = () => pickCharacter();
  function onCamp(c, fresh) {
    camp = c;
    const mine = me ? c.crew.find((x) => x.id === me.id) : null;
    if (mine) me = { id: mine.id, name: mine.name };
    setWho();
    if (fresh) {
      const id = savedChar(), known = id && c.crew.find((x) => x.id === id && !x.busy);
      if (known) link.send({ t: 'char', id });           // same person, same campaign: straight back in
      else if (!me) pickCharacter();
      else link.send({ t: 'char', id: me.id });
    } else if (coverKind === 'char') pickCharacter();
  }

  // ---- Debrief on the phones: who's talking, then the vote. The Captain paces the hails and makes the call.
  function sceneCover(sc) {
    if (!sc) { if (coverKind === 'scene') cover(null); return; }
    const c = sc.who && CAST[sc.who];
    const head = c && sc.text ? `<div class="sc-who"><img src="${portrait(sc.who)}" alt=""><div><b>${esc(c.name)}</b><span>${esc(c.title)}</span></div></div><p class="sc-line">${esc(sc.text)}</p>` : '';
    let body = '';
    const v = sc.vote;
    if (v && !v.decided) {
      const n = v.tally || {};
      body = `<h2>${esc(v.q)}</h2>` + (role === 'captain'
        ? `<p class="small">The crew's votes so far. Your call is final.</p><div class="vbtns">${v.opts.map((o) => `<button class="secondary" data-decide="${esc(o.id)}"><span>${esc(o.label)}</span><b>${n[o.id] || 0}</b></button>`).join('')}</div>`
        : `<div class="vbtns">${v.opts.map((o) => `<button class="${v.mine === o.id ? 'primary' : 'secondary'}" data-vote="${esc(o.id)}"><span>${esc(o.label)}</span><b>${n[o.id] || 0}</b></button>`).join('')}</div>
           <p class="small">${v.mine ? 'Vote cast. You can still change it. ' : ''}${sc.captain ? 'The Captain makes the final call.' : `Majority decides in ${v.ends}s.`}</p>`);
    } else if (v && v.decided && !sc.text) {
      body = `<h2>${esc(v.q)}</h2><p class="decided">Decision: <b>${esc((v.opts.find((o) => o.id === v.decided) || {}).label || '')}</b></p>`;
    } else body = `${head}<p class="small">On the main screen.</p>`;
    const next = role === 'captain' && sc.text ? '<button class="primary" id="sc-next">Next ▶</button>' : '';
    cover(`<div class="scene-ph">${v && !v.decided ? '' : ''}${body}</div>`, next, 'scene');
    const cv = $('cover');
    for (const b of cv.querySelectorAll('[data-vote]')) b.onclick = () => link && link.send({ t: 'vote', opt: b.dataset.vote });
    for (const b of cv.querySelectorAll('[data-decide]')) b.onclick = () => link && link.send({ t: 'decide', opt: b.dataset.decide });
    const nx = cv.querySelector('#sc-next'); if (nx) nx.onclick = () => link && link.send({ t: 'next' });
  }

  // ---- after-mission feedback: shown once per game on each phone, never closed by the game itself
  const fbDone = new Set();
  let lastRun = false, hum = 0;
  const canSend = transportName() === 'ws' || transportName() === 'local';
  const QUICK = [
    ['again', 'Would you play again?', [['definitely', 'Definitely'], ['maybe', 'Maybe'], ['no', 'No']]],
    ['busy', 'How busy was your station?', [['bored', 'Bored'], ['right', 'Just right'], ['overwhelmed', 'Overwhelmed']]],
    ['talk', 'How much did you talk with your crew?', [['hardly', 'Hardly'], ['some', 'Some'], ['constantly', 'Constantly']]],
  ];
  const OPEN = [['idle', 'Was there a stretch with nothing to do? When?'], ['confusing', 'Anything confusing?'], ['best', 'Best moment? (optional)'],
    ['bugs', 'Any bugs? (optional)'], ['contact', 'Want an invite to the next playtest? Email or Discord name (optional)']];
  function settle() {
    if (!cur || !lastRun) { coverKind = null; waiting(); }
    else if (cur.over) cover(`<h2>Thanks!</h2><p>Waiting for the host to start the next game.</p>`, '', 'over');
    else cover(null);
  }
  function showFeedback(s) {
    const won = s.over.result === 'won', mins = Math.round(s.over.at / 60);
    cover(`<h2>${won ? 'Mission complete' : 'Ship destroyed'}</h2>
      <p class="small">2 quick minutes to help shape the game. You played ${info.name}${mins ? `, about ${mins} min` : ''}.</p>
      <form class="fb" id="fb">${QUICK.map(([k, q, opts]) => `<div class="q">${q}</div><div class="seg" data-q="${k}">${opts.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join('')}</div>`).join('')}
      ${OPEN.map(([k, q]) => `<label class="q" for="fb-${k}">${q}</label><input id="fb-${k}" name="${k}" maxlength="500" autocomplete="off">`).join('')}
      <p class="err" id="fb-err"></p>
      <div class="grid2"><button type="button" class="secondary" id="fb-skip">Skip</button><button type="submit" class="primary" id="fb-send">Send</button></div></form>`, '', 'feedback');
    const form = document.getElementById('fb'), picks = {};
    form.querySelectorAll('[data-q]').forEach((seg) => seg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      picks[seg.dataset.q] = b.dataset.v; seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    }));
    document.getElementById('fb-skip').onclick = () => { fbDone.add(s.gid); settle(); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = { ...picks, role, outcome: s.over.result, mode: s.mode, room: code, secs: Math.round(s.over.at), humans: hum, fps: lastFps,
        device: `${navigator.userAgent.slice(0, 140)} ${screen.width}x${screen.height}`, dedupe: s.gid + ':' + myId };
      for (const [k] of OPEN) body[k] = form.elements[k].value.trim();
      if (!body.again && !body.busy && !OPEN.some(([k]) => body[k])) { document.getElementById('fb-err').textContent = 'Tap at least one answer, or Skip.'; return; }
      const btn = document.getElementById('fb-send'); btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const r = await fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || 'Could not send');
        fbDone.add(s.gid); settle();
      } catch (err) { btn.disabled = false; btn.textContent = 'Send'; document.getElementById('fb-err').textContent = `${err.message}. Try again, or Skip.`; }
    };
  }
  $('help').addEventListener('click', () => cover(howto('Tap ? any time to see this again.'), '<button class="primary" data-ok>Got it</button>', 'help'));
  function leave() { exited = true; clearInterval(pingTimer); if (link) link.close(); onExit(); }

  // Only the newest connection counts. Coming back from another app can leave an old socket half alive; when the
  // host kicks it, its close must not trigger another reconnect (that loop made the screen flash "Connection lost").
  let linkGen = 0, retryTimer = null, hiddenAt = 0;
  function connect() {
    clearTimeout(retryTimer); retryTimer = null;
    const gen = ++linkGen, old = link;
    if (old) { link = null; try { old.close(); } catch (e) {} }
    const live = () => gen === linkGen && !exited;
    link = joinRoom(code, {
      onOpen() { if (!live()) return; retry = 0; link.send({ t: 'hello', role, clientId: myId }); },
      onData(m) {
        if (!live()) return;
        if (m.t === 'reject') { cover(`<p>${esc(m.reason)}</p>`, '<button class="primary" data-back>Back</button>'); exited = true; link.close(); return; }
        if (m.t === 'welcome') {
          welcomed = true; $('dot').classList.remove('bad');
          if (m.running) cover(null); else waiting();
          if (!ui) { ui = BUILD[role]($('body'), send); }
          if (m.camp) onCamp(m.camp, true);
          return;
        }
        if (m.t === 'camp') { onCamp(m.camp, false); return; }
        if (m.t === 'scene') { sceneCover(m.s); return; }
        if (m.t === 'charok') {
          me = { id: m.id, name: m.name }; setWho();
          try { localStorage.setItem(charKey(), m.id); } catch (e) {}
          if (coverKind === 'char') { if (lastRun) cover(null); else { coverKind = null; waiting(); } }
          return;
        }
        if (m.t === 'charno') { pickCharacter(m.reason); return; }
        if (m.t === '_hostlost') { cover('<p>The main screen lost its connection. Waiting for it to come back…</p>', '<button class="secondary" data-back>Leave</button>', 'lost'); return; }
        if (m.t === '_hostback') { link.send({ t: 'hello', role, clientId: myId }); return; }
        if (m.t === '_hostgone') { cover('<p>The main screen left the game.</p>', '<button class="primary" data-back>Back</button>'); exited = true; return; }
        if (m.t === 'start') { if (coverKind !== 'help' && coverKind !== 'feedback' && coverKind !== 'char') cover(null); return; }
        if (m.t === 'lobby') { waiting(); return; }
        if (m.t === 'pong') { const ms = Math.round(performance.now() - m.ts); $('ping').textContent = ms + ' ms'; link.send({ t: 'rtt', ms, fps }); return; }
        if (m.t === 's') {
          prev = cur; cur = m.s; recvAt = performance.now(); lastRun = !!m.run; hum = m.hum || hum;
          if (coverKind === 'feedback') { /* let them finish: the form only closes on Send or Skip */ }
          else if (coverKind === 'scene') { /* the debrief owns the screen until it ends */ }
          else if (cur.over && cur.deb && cur.deb !== 'done') { if (coverKind !== 'debwait') cover('<h2>Mission complete</h2><p>Debrief coming up on the main screen.</p>', '', 'debwait'); }
          else if (cur.over && canSend && !fbDone.has(cur.gid)) showFeedback(cur);
          else if (cur.over && coverKind !== 'over') cover(`<h2>${cur.over.result === 'won' ? 'Mission complete' : 'Ship destroyed'}</h2><p>Check the main screen for your crew's stats.</p>`, '', 'over');
          else if (!cur.over && m.run && (coverKind === 'wait' || coverKind === 'over' || coverKind === 'lost' || coverKind === 'debwait')) cover(null);
          else if (!m.run && !coverKind) waiting();
          $('obj').textContent = !m.run ? 'Waiting for the host to launch' : cur.mission ? cur.mission.objective : 'Free play: one Ironwake ship at a time, forever. Practice the basics.';
          if (ui) ui.update(cur);
          if (m.ev && m.ev[role]) for (const t of m.ev[role]) toast(t);
        }
      },
      onClose() { if (live()) lost(); },
      onError(err) {
        if (!live()) return;
        if (!welcomed) { cover(`<p>${esc((err && err.message) || 'Could not connect')}</p>`, '<button class="primary" data-back>Back</button>'); exited = true; return; }
        lost();
      },
    });
  }
  function lost() {
    if (exited) return;
    $('dot').classList.add('bad'); $('ping').textContent = 'lost';
    cover('<p>Connection lost. Reconnecting…</p>', '<button class="secondary" data-back>Leave</button>', 'lost');
    if (retryTimer) return; // a reconnect is already on its way
    const wait = Math.min(5000, 800 * ++retry);
    retryTimer = setTimeout(() => { retryTimer = null; if (!exited) connect(); }, wait);
  }
  connect();
  pingTimer = setInterval(() => link && link.send({ t: 'ping', ts: performance.now() }), 2000);
  // If the main screen goes quiet without a clean disconnect, say so instead of freezing silently.
  setInterval(() => {
    if (exited || !welcomed || !recvAt || coverKind || document.hidden) return;
    if (performance.now() - recvAt > 3000) cover('<p>The main screen is not responding. Waiting for it…</p>', '<button class="secondary" data-back>Leave</button>', 'lost');
  }, 1000);

  // Reconnect fast when the phone wakes up.
  // iOS freezes the page in the background and often kills the socket without telling us. Coming back after more
  // than a couple of seconds, start one clean connection right away instead of waiting to notice.
  document.addEventListener('visibilitychange', () => {
    if (exited) return;
    if (document.hidden) { hiddenAt = performance.now(); return; }
    recvAt = performance.now(); // don't flash "not responding" for time spent in the other app
    if ($('dot').classList.contains('bad') || (hiddenAt && performance.now() - hiddenAt > 2000)) {
      if (coverKind === 'lost' || !coverKind) cover('<p>Reconnecting…</p>', '', 'lost'); // clears on the first update
      connect();
    }
  });

  // Keep the screen awake once the player touches it.
  let wake = null;
  const askWake = () => { if ('wakeLock' in navigator && !wake) navigator.wakeLock.request('screen').then((w) => { wake = w; w.addEventListener('release', () => { wake = null; }); }).catch(() => {}); };
  document.addEventListener('pointerdown', askWake);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) askWake(); });

  // Full-screen alarm on every phone (the Dreadnought's arrival): flashes red, then clears.
  let alarmTimer = null;
  // Objectives are cut to two lines; tap one to read it in full (tap again to fold it).
  document.addEventListener('click', (ev) => { const o = ev.target.closest && ev.target.closest('.obj'); if (o) o.classList.toggle('open'); });
  function alarm(text) {
    const [head, sub] = text.split('|');
    let el = document.querySelector('.alarm');
    if (!el) { el = document.createElement('div'); el.className = 'alarm'; document.body.appendChild(el); }
    el.innerHTML = `<b>${esc(head)}</b><span>${esc(sub || '')}</span>`; el.classList.remove('hidden');
    clearTimeout(alarmTimer); alarmTimer = setTimeout(() => el.classList.add('hidden'), 3500);
    if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 300]);
  }
  let toastTimer = null;
  function toast(text) {
    // '@' = Helm's evade result banner, '%' = full-screen alarm on every phone.
    if (text[0] === '@') { window.dispatchEvent(new CustomEvent('helmresult', { detail: text.slice(1) })); if (navigator.vibrate) navigator.vibrate(text.startsWith('@ok') ? 40 : [120, 60, 120]); return; }
    if (text[0] === '%') { alarm(text.slice(1)); return; }
    if (text[0] === '?') { tip(text.slice(1)); return; }
    let el = document.querySelector('.toast');
    if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
    // A leading '!' marks a split-second cue: big, loud, short.
    const urgent = text[0] === '!'; if (urgent) text = text.slice(1);
    el.textContent = text; el.style.setProperty('--role', info.color); el.classList.remove('hidden'); el.classList.toggle('urgent', urgent);
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), urgent ? 1100 : 2200);
    if (navigator.vibrate) navigator.vibrate(60);
  }

  // '?' = a how-to tip (Mission 0): stays up long enough to read, tap to close.
  let tipTimer = null;
  function tip(text) {
    let el = document.querySelector('.tip');
    if (!el) { el = document.createElement('div'); el.className = 'tip'; document.body.appendChild(el); el.onclick = () => el.classList.add('hidden'); }
    el.innerHTML = `<b>How to</b><span>${esc(text)}</span><i>Tap to close</i>`;
    el.style.setProperty('--role', info.color); el.classList.remove('hidden');
    clearTimeout(tipTimer); tipTimer = setTimeout(() => el.classList.add('hidden'), 16000);
    if (navigator.vibrate) navigator.vibrate(60);
  }

  // Smooth canvas drawing between 10Hz updates.
  // Radar at up to 30 frames a second; count real frames so the main screen can show phone performance.
  let lastDraw = 0, frames = 0, fps = 0, fpsAt = performance.now();
  function frame(now) {
    if (exited) return;
    if (now - lastDraw >= 32 && !document.hidden) {
      lastDraw = now; frames++;
      if (ui && ui.draw && cur) ui.draw(blend(prev, cur, Math.min(1, (performance.now() - recvAt) / 100)));
    }
    if (now - fpsAt >= 2000) { fps = Math.round(frames * 1000 / (now - fpsAt)); lastFps = fps; frames = 0; fpsAt = now; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  window.__station = { get state() { return cur; }, send, role };
}

// Press-and-hold helper that works for touch and mouse.
function hold(el, down, up) {
  const on = (e) => { e.preventDefault(); el.setPointerCapture && el.setPointerCapture(e.pointerId); el.classList.add('on'); down(); };
  const off = () => { if (!el.classList.contains('on')) return; el.classList.remove('on'); up(); };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
const range = (s, e) => Math.round(Math.hypot(e.x - s.ship.x, e.y - s.ship.y));
const inArc = (s, e) => { let d = Math.atan2(e.y - s.ship.y, e.x - s.ship.x) - s.ship.h; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d) <= Math.PI / 4; };
const deg = (h) => Math.round(((h * 180) / Math.PI + 90 + 360) % 360);
// Replace a list's HTML only when it changed, so the phone isn't re-laying out the page 10 times a second.
const setHTML = (el, html) => { if (el.__html !== html) { el.__html = html; el.innerHTML = html; } };
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ------------------------------------------------------------------ roles
const BUILD = {
  helm(body, send) {
    body.innerHTML = `
      <div class="panel grow col" style="position:relative"><canvas class="radar fill" id="radar"></canvas>
        <div class="hwarn hidden" id="hwarn"></div>
        <div class="kv"><span>Heading <b id="hd">0</b>°</span><span>Speed <b id="spd">0</b></span><span>Coords <b id="coords">none</b></span></div>
        <div class="dockline" id="dockline"></div></div>
      <div class="grid2"><button class="btn role big" id="left">◀ Port</button><button class="btn role big" id="right">Starboard ▶</button></div>
      <div class="panel tight"><h3>Throttle <b id="thr">30</b>%</h3><input type="range" class="slider" id="throttle" min="0" max="100" value="30"></div>
      <div class="grid2"><button class="btn big" id="evade">Evade</button><button class="btn big" id="jump">Jump</button></div>`;
    const $ = (id) => body.querySelector('#' + id);
    hold($('left'), () => send('turn', -1), () => send('turn', 0));
    hold($('right'), () => send('turn', 1), () => send('turn', 0));
    // The player's finger always wins: while they touch the slider (and briefly after),
    // incoming updates don't move it, and we send the value they actually chose.
    let thrTimer = null, thrTouchedAt = 0, thrHeld = false;
    const thr = $('throttle');
    thr.addEventListener('pointerdown', () => { thrHeld = true; thrTouchedAt = performance.now(); });
    window.addEventListener('pointerup', () => { if (thrHeld) { thrHeld = false; thrTouchedAt = performance.now(); } });
    thr.addEventListener('input', (e) => {
      const v = Number(e.target.value); thrTouchedAt = performance.now();
      $('thr').textContent = v; clearTimeout(thrTimer); thrTimer = setTimeout(() => send('throttle', v / 100), 40);
    });
    $('evade').addEventListener('click', () => send('evade'));
    $('jump').addEventListener('click', () => send('jump'));
    const cv = $('radar');
    // With a bot on Science, nobody calls torpedoes out loud, so Helm gets the countdown on screen.
    // After each torpedo, a result banner (DODGED / HIT / TOO LATE) shows whether the evade worked.
    let resultUntil = 0;
    window.addEventListener('helmresult', (ev) => {
      const [kind, head, sub] = ev.detail.split('|'), w = $('hwarn');
      w.className = 'hwarn result ' + kind; w.innerHTML = `<b>${esc(head)}</b><span>${esc(sub || '')}</span>`;
      resultUntil = performance.now() + 2200;
    });
    return {
      update(s) {
        const w = $('hwarn');
        if (performance.now() > resultUntil) {
          const incoming = s.k.botSci ? s.torps.filter((p) => p.o === 'e').map((p) => torpEta(s.ship, p, s.k.torpSpeed, s.k.hitR)).filter((t) => t != null).sort((a, b) => a - b) : [];
          if (incoming.length) {
            const now = incoming[0] <= s.k.evade;
            w.className = 'hwarn ' + (now ? 'now' : 'hot');
            setHTML(w, now ? '<b>1 · EVADE NOW!</b><span>Science (bot)</span>' : `<b>TORPEDO ${Math.ceil(incoming[0] - s.k.evade) + 1}</b><span>Science (bot): press Evade on "1"</span>`);
          } else if (!w.classList.contains('hidden')) w.className = 'hwarn hidden';
        }
        $('hd').textContent = deg(s.ship.h); $('spd').textContent = s.ship.v;
        $('coords').textContent = s.sci.plot.ready ? 'ready' : 'none';
        const d = s.dock;
        $('dockline').innerHTML = d.docked ? '<span class="ok">DOCKED. Hold still. Throttle up to break away.</span>'
          : d.allowed ? `Dock: <b>${Math.max(0, d.dist - 55)} m</b> out · speed <span class="${s.ship.v < 5 ? 'ok' : 'no'}">${s.ship.v}</span> (under 5) · shields <span class="${s.shields.up ? 'no' : 'ok'}">${s.shields.up ? 'UP' : 'down'}</span>${d.prog > 0 ? ` · clamps ${Math.round(d.prog * 100)}%` : ''}`
          : '';
        $('evade').textContent = s.ship.evading ? 'EVADING!' : (s.ship.evadeIn > 0 ? `Evade ${Math.ceil(s.ship.evadeIn)}s` : 'Evade');
        $('evade').classList.toggle('on', !!s.ship.evading);
        $('evade').disabled = s.ship.evadeIn > 0 && !s.ship.evading;
        $('jump').textContent = s.ship.spool ? `Jumping ${Math.ceil(s.ship.spool)}s` : 'Jump';
        if (!thrHeld && performance.now() - thrTouchedAt > 800) { thr.value = Math.round(s.ship.throttle * 100); $('thr').textContent = Math.round(s.ship.throttle * 100); }
      },
      draw(v) { const { ctx, W, H } = fitCanvas(cv, 1.5); drawTactical(ctx, W, H, v, { lite: true, scale: (Math.min(W, H) / 2) / 520, blipsOnly: true, hideEnemyTorps: true, grid: true, edge: true }); },
    };
  },

  tactical(body, send) {
    body.innerHTML = `
      <div class="panel grow col"><h3>Contacts</h3><div id="contacts" class="list-grow"></div></div>
      <div class="panel tight"><h3>Beams. Frequency</h3><div class="beamrow"><div class="grid3">${['A', 'B', 'C'].map((f) => `<button class="btn" data-freq="${f}">${f}</button>`).join('')}</div>
        <button class="btn role" id="beam">Fire beams</button></div><div class="bar" style="margin-top:6px"><i id="charge"></i></div></div>
      <div class="panel tight"><h3>Torpedoes: <b id="torps">0</b> in the magazine</h3><div class="grid2" id="tubes"></div></div>
      <div class="panel tight shieldsum" title="Our shields"><div class="shrow"><span>Front</span><div class="bar"><i id="shf"></i></div><b id="shfp">100%</b></div>
        <div class="shrow"><span>Aft</span><div class="bar"><i id="sha"></i></div><b id="shap">100%</b></div></div>
      <button class="btn" id="shields">Shields up</button>`;
    const $ = (id) => body.querySelector('#' + id);
    for (const b of body.querySelectorAll('[data-freq]')) b.addEventListener('click', () => send('freq', b.dataset.freq));
    $('beam').addEventListener('click', () => send('fireBeam'));
    let shieldsUp = true;
    $('shields').addEventListener('click', () => send('shields', !shieldsUp));
    // These lists re-render 10 times a second, so act on pointerdown; a click could be lost mid-redraw.
    $('contacts').addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-lock]'); if (b) { e.preventDefault(); send('lock', b.dataset.lock); } });
    $('tubes').addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-tube]'); if (b && !b.disabled) { e.preventDefault(); send(b.dataset.act, Number(b.dataset.tube)); } });
    return {
      update(s) {
        setHTML($('contacts'), s.enemies.filter((e) => range(s, e) <= 900).sort((a, b) => (b.type === 'pod') - (a.type === 'pod')).map((e) => { // boarding shuttles first: they're the emergency
          const locked = s.tac.lock === e.id, prog = locked ? s.tac.lockProg : 0;
          const label = locked ? (prog >= 1 ? 'Locked' : `Locking ${Math.round(prog * 100)}%`) : 'Lock';
          return `<div class="contact"><div><b>${e.scanned ? esc(e.name) : e.rescan ? `${esc(e.name)}, frequency ?` : 'Unknown contact'}${e.status ? ` (${e.status})` : ''}</b>
            <div class="small">${range(s, e)} m · ${inArc(s, e) ? '<span style="color:var(--good)">in arc</span>' : 'out of arc'} · shield ${e.shield}%</div></div>
            <button class="btn ${locked && prog >= 1 ? 'on' : 'role'}" data-lock="${e.id}">${label}</button></div>`;
        }).join('') || '<p class="small">No contacts in weapons range</p>');
        for (const b of body.querySelectorAll('[data-freq]')) b.classList.toggle('on', b.dataset.freq === s.tac.freq);
        $('charge').style.width = s.tac.beam + '%';
        $('beam').textContent = s.tac.beam >= 100 ? 'Fire beams' : `Charging ${s.tac.beam}%`;
        $('torps').textContent = s.tac.torps;
        setHTML($('tubes'), s.tac.tubes.map((t, i) => t.state === 'loaded'
          ? `<button class="btn on" data-tube="${i}" data-act="fireTube">Fire tube ${i + 1}</button>`
          : t.state === 'loading' ? `<button class="btn" disabled>Loading ${Math.round(t.prog * 100)}%</button>`
          : `<button class="btn role" data-tube="${i}" data-act="loadTube" ${s.tac.torps ? '' : 'disabled'}>Load tube ${i + 1}</button>`).join(''));
        shieldsUp = s.shields.up;
        // Our shields, as % of max. Tactical reads these out to the Captain.
        for (const [side, bar, txt] of [['front', 'shf', 'shfp'], ['aft', 'sha', 'shap']]) {
          const pct = shieldsUp ? Math.round((s.shields[side] / (s.shields.max || 70)) * 100) : 0;
          $(bar).style.width = pct + '%'; $(bar).className = pct < 30 ? 'lo' : pct < 60 ? 'mid' : '';
          $(txt).textContent = shieldsUp ? pct + '%' : 'down';
        }
        $('shields').textContent = shieldsUp ? 'Shields up' : 'Shields DOWN'; $('shields').classList.toggle('on', shieldsUp);
      },
    };
  },

  engineering(body, send) {
    body.innerHTML = `
      <div class="panel tight engsum"><div class="kv"><span>Spare <b id="spare">0</b></span><span>Cool <b id="cool">3</b><span class="small" id="coolnext"></span></span><span>Hull <b id="hull">100</b></span><span>Shld <b id="sh">70/70</b></span></div>
        <div class="teams" id="teams"></div></div>
      <div class="panel grow col" id="systems">
        <div class="sysrow hullrow" data-sys="hull">
          <div class="top"><div class="nm"><span class="name">Hull</span><span class="st" data-status></span></div></div>
          <div class="bot"><div class="mini wide">Hull <span data-hpv></span><div class="bar hp"><i data-hp></i></div></div>
            <button class="btn sm fix" data-team="0">Fix 1</button><button class="btn sm fix" data-team="1">Fix 2</button></div>
        </div>${SYSTEMS.map((k) => `
        <div class="sysrow" data-sys="${k}">
          <div class="top"><div class="nm"><span class="name">${k}</span><span class="st" data-status></span></div><button class="btn pm" data-pm="-1">−</button><div class="pips">${[0, 1, 2, 3, 4, 5].map((i) => `<i data-pip="${i}"></i>`).join('')}</div><button class="btn pm" data-pm="1">+</button></div>
          <div class="fx" data-fx></div>
          <div class="bot"><div class="mini">Heat <span data-heatv></span><div class="bar heat"><i data-heat></i></div></div><div class="mini">HP <span data-hpv></span><div class="bar hp"><i data-hp></i></div></div>
            <button class="btn sm fix" data-team="0">Fix 1</button><button class="btn sm fix" data-team="1">Fix 2</button><button class="btn sm" data-cool>Cool</button></div>
        </div>`).join('')}</div>`;
    const $ = (id) => body.querySelector('#' + id);
    let last = null;
    $('systems').addEventListener('click', (e) => {
      const row = e.target.closest('[data-sys]'); if (!row || !last) return; const k = row.dataset.sys;
      const pm = e.target.closest('[data-pm]'), pip = e.target.closest('[data-pip]'), team = e.target.closest('[data-team]');
      if (pm) send('power', { sys: k, delta: Number(pm.dataset.pm) });
      else if (pip) { const i = Number(pip.dataset.pip) + 1; send('power', { sys: k, value: last.power[k] === i ? i - 1 : i }); }
      else if (team) { const i = Number(team.dataset.team); send('team', { i, sys: last.teams[i] === k ? null : k }); }
      else if (e.target.closest('[data-cool]')) send('coolant', k);
    });
    return {
      update(s) {
        last = s;
        const used = SYSTEMS.reduce((n, k) => n + s.power[k], 0);
        $('spare').textContent = 12 - used; $('cool').textContent = s.coolant.charges + '/3';
        $('coolnext').textContent = s.coolant.next ? ` +1 in ${s.coolant.next}s` : '';
        // Where each repair team is, in words.
        const cap = (k) => k[0].toUpperCase() + k.slice(1);
        const job = (k) => !k ? 'idle' : k === 'hull' ? (s.hull >= HULL_PATCH ? 'Hull patched' : 'Hull') : s.sys[k].fire ? `${cap(k)} fire` : s.sys[k].dmg > 0 ? cap(k) : `${cap(k)} done`;
        setHTML($('teams'), [0, 1].map((i) => `<span class="${s.teams[i] ? 'busy' : ''}">${WRENCH}Team ${i + 1}: ${job(s.teams[i])}</span>`).join(''));
        $('hull').textContent = s.hull; $('sh').textContent = s.shields.up ? `${s.shields.front}/${s.shields.aft}` : 'DOWN';
        { // the hull: teams patch it between hits, up to HULL_PATCH
          const row = body.querySelector('.hullrow'), cap = s.hull >= HULL_PATCH;
          row.querySelector('[data-hp]').style.width = s.hull + '%'; row.querySelector('[data-hpv]').textContent = Math.round(s.hull) + '%';
          setHTML(row.querySelector('[data-status]'), s.hull < 25 ? '<span class="fire">CRITICAL</span>' : cap ? `<span class="small">patch limit ${HULL_PATCH}%</span>` : '');
          row.querySelectorAll('[data-team]').forEach((b) => {
            const here = s.teams[Number(b.dataset.team)] === 'hull';
            b.classList.toggle('on', here); b.classList.remove('need');
            b.style.setProperty('--p', here ? Math.round(Math.min(1, s.hull / HULL_PATCH) * 100) + '%' : '0%');
            const label = here ? (cap ? 'Done' : 'Patching') : `Fix ${Number(b.dataset.team) + 1}`;
            if (b.textContent !== label) b.textContent = label;
          });
        }
        for (const row of body.querySelectorAll('[data-sys]:not(.hullrow)')) {
          const k = row.dataset.sys, y = s.sys[k];
          const fx = row.querySelector('[data-fx]'); if (fx.textContent !== y.fx) fx.textContent = y.fx;
          row.querySelectorAll('[data-pip]').forEach((p, i) => { p.className = (i < s.power[k] ? 'on ' : '') + (i >= 4 ? 'oc ' : '') + (i >= y.max ? 'x' : ''); });
          row.querySelector('[data-heat]').style.width = y.heat + '%'; row.querySelector('[data-heatv]').textContent = y.heat + '%';
          row.querySelector('[data-hp]').style.width = (100 - y.dmg) + '%'; row.querySelector('[data-hpv]').textContent = (100 - y.dmg) + '%';
          const st = [];
          if (y.fire) st.push(`<span class="fire">FIRE</span>${y.fireProg ? ` ${Math.ceil((1 - y.fireProg) * 8)}s` : ''}`);
          if (y.off) st.push(`<span class="offline">OFF ${Math.ceil(y.off)}s</span>`);
          if (y.heat >= 75 && !y.off) st.push('<span class="offline">HOT</span>');
          setHTML(row.querySelector('[data-status]'), st.join(' '));
          // A team's button on the system it's working shows progress; fix buttons pulse on an unattended fire.
          const unattended = y.fire && s.teams[0] !== k && s.teams[1] !== k;
          row.querySelectorAll('[data-team]').forEach((b) => {
            const here = s.teams[Number(b.dataset.team)] === k;
            const prog = y.fire ? y.fireProg : (100 - y.dmg) / 100;
            b.classList.toggle('on', here); b.classList.toggle('need', unattended);
            b.style.setProperty('--p', here ? Math.round(prog * 100) + '%' : '0%');
            const label = here ? (y.fire || y.dmg > 0 ? 'Fixing' : 'Done') : `Fix ${Number(b.dataset.team) + 1}`;
            if (b.textContent !== label) b.textContent = label;
          });
        }
      },
    };
  },

  science(body, send) {
    body.innerHTML = `
      <div class="panel grow col"><canvas class="radar fill" id="lr"></canvas></div>
      <div class="warnbar" id="warn">No incoming fire</div>
      <div class="tabs" id="tabs"><button class="tab on" data-tab="contacts">Scan</button><button class="tab" data-tab="comms">Comms</button><button class="tab" data-tab="jump">Jump</button><button class="tab" data-tab="screen">Screen</button></div>
      <div class="panel tabpanel">
        <div class="pane" data-pane="contacts"><h3>Contacts. Tap to scan</h3><div id="contacts" class="list-grow"></div></div>
        <div class="pane comms hidden" data-pane="comms" id="comms"><h3><span id="c-from">Comms</span> <b id="c-left" class="c-left"></b></h3><div class="msg" id="c-msg">No hails</div><div class="opts" id="c-opts"></div></div>
        <div class="pane hidden" data-pane="jump"><h3>Match the sensor readings: <b id="reading"></b></h3>
          <div class="grid3">${[0, 1, 2].map((i) => `<div class="dial"><button class="btn" data-dial="${i}" data-d="1">▲</button><div class="val" id="dv${i}">0</div><button class="btn" data-dial="${i}" data-d="-1">▼</button></div>`).join('')}</div>
          <p class="small" id="plotted"></p></div>
        <div class="pane hidden" data-pane="screen"><h3>What the main screen shows</h3><div class="grid3">
          <button class="btn" data-screen="tactical">Tactical</button><button class="btn" data-screen="long">Long range</button><button class="btn" data-screen="forward">Forward</button></div></div>
      </div>`;
    const $ = (id) => body.querySelector('#' + id);
    let last = null, scanning = null, lastIncoming = 0, unread = false, heardKey = '';
    // Tabs switch only when the player taps one. A tab lights up when it needs attention.
    const showTab = (name) => {
      if (name === 'comms') { unread = false; body.querySelector('[data-tab="comms"]').classList.remove('unread'); }
      body.querySelectorAll('[data-tab]').forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
      body.querySelectorAll('[data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== name));
    };
    body.querySelectorAll('[data-tab]').forEach((t) => t.addEventListener('pointerdown', () => showTab(t.dataset.tab)));
    // React on touch-down: a tap still counts even if the page shifts before the finger lifts.
    body.querySelectorAll('[data-screen]').forEach((b) => b.addEventListener('pointerdown', () => send('screen', b.dataset.screen)));
    body.querySelectorAll('[data-dial]').forEach((b) => b.addEventListener('click', () => send('dial', { i: Number(b.dataset.dial), delta: Number(b.dataset.d) })));
    // Contacts re-render each update, so scan holding is tracked on the container.
    const list = $('contacts');
    // Tap to scan, tap again to pause. Picking another contact pauses this one (progress is kept per contact).
    list.addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-scan]'); if (!b || b.disabled) return; e.preventDefault();
      scanning = scanning === b.dataset.scan ? null : b.dataset.scan; send('scan', scanning); });
    list.addEventListener('contextmenu', (e) => e.preventDefault());
    $('c-opts').addEventListener('click', (e) => { const b = e.target.closest('[data-opt]'); if (b) send('comms', b.dataset.opt); });
    let commsKey = '';
    const cv = $('lr');
    return {
      update(s) {
        last = s;
        scanning = s.sci.scan == null ? null : String(s.sci.scan); // stay in step with the host (scan finished, target lost)
        // Live hail, or the outcome of the last one for 20 seconds, or nothing.
        const c = s.comms, wh = !c && s.whisper && s.whisper.to === 'science' ? s.whisper : null, done = !c && !wh && s.lastComms;
        const key = c ? c.id + c.text : wh ? 'wh' + wh.text : done ? 'done' + done.text : '';
        $('c-left').textContent = c && c.left != null ? `answer in ${c.left}s` : '';
        const flag = (name, on) => body.querySelector(`[data-tab="${name}"]`).classList.toggle('alert', !!on);
        flag('comms', c || wh);
        // A new hail or private message: flash the screen and keep the Comms tab pulsing until it's opened.
        const inKey = c ? 'c' + c.id + c.text : wh ? 'wh' + wh.text : '';
        if (inKey && inKey !== heardKey) {
          heardKey = inKey;
          if ($('comms').closest('[data-pane]').classList.contains('hidden')) { unread = true; msgFlash(wh ? 'PRIVATE MESSAGE' : 'INCOMING HAIL'); }
        }
        if (!inKey) heardKey = '';
        body.querySelector('[data-tab="comms"]').classList.toggle('unread', unread && !!inKey);
        flag('jump', s.mission && s.mission.jumpAllowed && !s.sci.plot.ready);
        flag('contacts', (s.relay && !s.relay.scanned && range(s, s.relay) <= s.sci.range) || s.enemies.some((e) => !e.scanned && range(s, e) <= s.sci.range));
        if (key !== commsKey) { // only rebuild when the hail changes, so buttons don't flicker under a finger
          commsKey = key;
          $('comms').classList.toggle('hot', !!c);
          $('comms').classList.toggle('after', !!done);
          $('comms').classList.toggle('whisper', !!wh);
          $('c-from').textContent = c ? `Hail from ${c.from}` : wh ? `Private message: ${wh.from}` : done ? `Last hail: ${done.from}` : 'Comms';
          $('c-msg').textContent = c ? c.text : wh ? `${wh.text}\n\nThis came to your station only. It's your call who else hears it.` : done ? done.text : 'No hails';
          $('c-opts').innerHTML = c ? c.options.map((o) => `<button class="btn role" data-opt="${esc(o.id)}">${esc(o.label)}</button>`).join('') : '';
          if (c && navigator.vibrate) navigator.vibrate(150);
        }
        const enemyTorps = s.torps.filter((p) => p.o === 'e');
        const incoming = enemyTorps.map((p) => torpEta(s.ship, p, s.k.torpSpeed, s.k.hitR)).filter((t) => t != null).sort((a, b) => a - b);
        const harmless = enemyTorps.length - incoming.length; // torpedoes that will miss or can't catch us
        const arming = s.enemies.filter((e) => e.arming);
        // Fixed-size strip: changes color and text, never height, so buttons below stay put.
        const w = $('warn');
        // Countdown for Science to read out loud. NOW lines up with Helm's evasive window.
        const now = incoming.length && incoming[0] <= s.k.evade;
        w.classList.toggle('hot', incoming.length > 0 && !now);
        w.classList.toggle('now', !!now);
        w.classList.toggle('warm', !incoming.length && (arming.length > 0 || harmless > 0));
        w.textContent = incoming.length ? (now ? '1 · EVADE NOW!' : `TORPEDO ${Math.ceil(incoming[0] - s.k.evade) + 1}`) + (incoming.length > 1 ? `  (+${incoming.length - 1} more)` : '')
          : harmless ? 'Torpedo can\'t reach us. Hold course and speed'
          : arming.length ? `${arming[0].scanned ? arming[0].name : 'Enemy'} arming torpedo…` : 'No incoming fire';
        if (incoming.length > lastIncoming && navigator.vibrate) navigator.vibrate([80, 60, 80]);
        lastIncoming = incoming.length;
        const rl = s.relay, relayRow = rl ? (() => { const r = range(s, rl), inR = r <= s.sci.range;
          return `<div class="contact"><div><b>${esc(rl.name)}${rl.scanned ? `: ${rl.lifeSigns} life signs` : ''}</b>
            <div class="small">${r} m · ${rl.scanned ? 'scanned' : inR ? `scan ${Math.round(rl.scanProg * 100)}%` : 'out of sensor range'}</div>
            <div class="bar" style="margin-top:4px"><i style="width:${Math.round(rl.scanProg * 100)}%"></i></div></div>
            <button class="btn ${scanning === 'RELAY' ? 'on' : 'role'}" data-scan="RELAY" ${rl.scanned ? 'disabled' : ''}>${rl.scanned ? 'Done' : scanning === 'RELAY' ? 'Pause' : rl.scanProg > 0 ? 'Resume' : 'Scan'}</button></div>`; })() : '';
        // Once scanned, Science sees the contact's damage (hull bar: green, amber, red).
        const pct = (v, m) => m ? Math.max(0, Math.round((v / m) * 100)) : 0, hpClass = (p) => p < 30 ? 'lo' : p < 60 ? 'mid' : 'hp';
        // Friendly ships can be scanned too (cargo, crew): what Science finds can change the mission.
        const friendRows = (s.friendlies || []).filter((fr) => !fr.dead).map((fr) => { const r = range(s, fr), inR = r <= s.sci.range;
          return `<div class="contact friend"><div><b>${esc(fr.name)}</b>
            <div class="small">${r} m · hull ${pct(fr.hull, fr.maxHull)}% · ${fr.scanned ? esc(fr.cargo || 'nothing unusual') : inR ? `scan ${Math.round(fr.scanProg * 100)}%` : 'out of sensor range'}</div>
            <div class="bar" style="margin-top:4px"><i class="${fr.scanned ? hpClass(pct(fr.hull, fr.maxHull)) : ''}" style="width:${fr.scanned ? pct(fr.hull, fr.maxHull) : Math.round(fr.scanProg * 100)}%"></i></div></div>
            <button class="btn ${scanning === String(fr.id) ? 'on' : 'role'}" data-scan="${fr.id}" ${fr.scanned ? 'disabled' : ''}>${fr.scanned ? 'Done' : scanning === String(fr.id) ? 'Pause' : fr.scanProg > 0 ? 'Resume' : 'Scan'}</button></div>`; }).join('');
        const siteRows = (s.sites || []).map((st) => { const r = range(s, st), inR = r <= s.sci.range;
          return `<div class="contact site"><div><b>${esc(st.name)}</b>
            <div class="small">${r} m · ${st.scanned ? esc(st.found) : inR ? `scan ${Math.round(st.scanProg * 100)}%` : 'out of sensor range'}</div>
            ${st.scanned ? '' : `<div class="bar" style="margin-top:4px"><i style="width:${Math.round(st.scanProg * 100)}%"></i></div>`}</div>
            <button class="btn ${scanning === st.id ? 'on' : 'role'}" data-scan="${st.id}" ${st.scanned ? 'disabled' : ''}>${st.scanned ? 'Done' : scanning === st.id ? 'Pause' : st.scanProg > 0 ? 'Resume' : 'Scan'}</button></div>`; }).join('');
        setHTML($('contacts'), relayRow + siteRows + friendRows + s.enemies.map((e) => {
          const r = range(s, e), inR = r <= s.sci.range;
          return `<div class="contact"><div><b>${e.scanned ? `${esc(e.name)}, frequency ${e.freq}` : e.rescan ? `${esc(e.name)}, frequency changed` : 'Unknown contact'}${e.status ? ` (${e.status})` : ''}</b>
            <div class="small">${r} m · ${e.scanned ? `hull ${pct(e.hull, e.maxHull)}% · shields ${pct(e.shield, e.maxShield)}%` : inR ? `scan ${Math.round(e.scanProg * 100)}%` : 'out of sensor range'}</div>
            <div class="bar" style="margin-top:4px">${e.scanned ? `<i class="${hpClass(pct(e.hull, e.maxHull))}" style="width:${pct(e.hull, e.maxHull)}%"></i>` : `<i style="width:${Math.round(e.scanProg * 100)}%"></i>`}</div></div>
            <button class="btn ${scanning === String(e.id) ? 'on' : 'role'}" data-scan="${e.id}" ${e.scanned ? 'disabled' : ''}>${e.scanned ? 'Done' : scanning === String(e.id) ? 'Pause' : e.rescan ? 'Rescan' : e.scanProg > 0 ? 'Resume' : 'Scan'}</button></div>`;
        }).join('') || (relayRow || friendRows || siteRows ? '' : '<p class="small">No contacts</p>'));
        body.querySelectorAll('[data-screen]').forEach((b) => b.classList.toggle('on', b.dataset.screen === s.sci.screen));
        const p = s.sci.plot;
        $('reading').textContent = p.target ? p.target.join(' · ') : '? · ? · ?';
        p.dials.forEach((d, i) => { const el = $('dv' + i); el.textContent = d; el.classList.toggle('ok', !!p.target && d === p.target[i]); });
        $('plotted').textContent = p.ready ? 'Coordinates plotted. Tell Helm.' : (p.why || '');
      },
      draw(v) { const { ctx, W, H } = fitCanvas(cv, 1.5); drawTactical(ctx, W, H, v, { lite: true, compact: true, scale: (Math.min(W, H) / 2) / 720, labels: true, grid: true, ranges: [{ r: v.sci.range, color: 'rgba(178,141,255,0.5)', label: 'sensor range' }], edge: true }); },
    };
  },
  // The Captain sees what the main screen shows: the objective, hails and the log. No numbers: ask the crew.
  captain(body) {
    body.innerHTML = `
      <div class="panel col cap-hail hidden" id="cap-hail"><div class="sc-who"><img id="cap-pic" alt=""><div><b id="cap-name"></b><span id="cap-title"></span></div></div><p class="sc-line" id="cap-text"></p><p class="small">Tell Science how to answer.</p></div>
      <div class="panel col grow"><h3 style="margin:0 0 6px">Ship's log</h3><div class="cap-log" id="cap-log"></div></div>`;
    const $ = (id) => body.querySelector('#' + id);
    let key = '';
    return {
      update(s) {
        const c = s.comms, k = c ? c.id + c.text : '';
        if (k !== key) {
          key = k; $('cap-hail').classList.toggle('hidden', !c);
          if (c) { const who = c.who && CAST[c.who]; $('cap-pic').hidden = !who; if (who) $('cap-pic').src = portrait(c.who);
            $('cap-name').textContent = who ? who.name : c.from; $('cap-title').textContent = who ? who.title : 'Incoming hail'; $('cap-text').textContent = c.text; }
        }
        $('cap-log').innerHTML = s.log.slice(-8).reverse().map((l) => `<div>${esc(l.text)}</div>`).join('');
      },
      draw() {},
    };
  },
};
