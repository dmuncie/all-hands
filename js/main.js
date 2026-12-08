// Entry point: landing page, then host (TV) or station (phone).
import { startHost } from './host.js';
import { startStation, ROLE_INFO } from './station.js';

const app = document.getElementById('app');

// Show script errors on screen so device testers can report them (tap to dismiss).
function showError(msg) {
  let bar = document.querySelector('.errbar');
  if (!bar) { bar = document.createElement('div'); bar.className = 'errbar'; bar.onclick = () => bar.remove(); document.body.appendChild(bar); }
  bar.textContent = 'Error: ' + msg + ' (tap to hide, screenshot this for Claude)';
}
window.addEventListener('error', (e) => showError(`${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => showError(String(e.reason && e.reason.message || e.reason)));
const params = new URLSearchParams(location.search);

function landing() {
  const presetRoom = (params.get('room') || '').toUpperCase().slice(0, 4);
  let last = null;
  try { last = JSON.parse(localStorage.getItem('ah-last') || 'null'); } catch (e) {}
  // Offer the old seat if it was in the last 4 hours and matches the code we were sent to.
  if (last && (Date.now() - last.at > 4 * 3600e3 || (presetRoom && presetRoom !== last.room) || !ROLE_INFO[last.role])) last = null;
  landing.last = last;
  // Big screens (the computer that will host) get the hero ship turning beside the card.
  // Phones get a still picture instead, so they never download the 3D models.
  const big = matchMedia('(min-width: 900px) and (min-height: 560px)').matches && !matchMedia('(pointer: coarse)').matches;
  app.innerHTML = `
    <div class="landing${big ? ' wide' : ''}">${big ? '<div class="sc-wrap hero-sc"><canvas id="hero-sc"></canvas><div class="sc-labels" id="hero-labels"></div></div>' : ''}<div class="card">
      ${big ? '' : '<img class="hero-still" src="models/hero_still.webp" alt="" width="400" height="200">'}
      <div class="logo">ALL HANDS</div>
      <p class="tag">A starship bridge for 3 to 5 people. One shared main screen, everyone else on a phone.</p>
      ${last ? `<button class="primary" id="rejoin" style="margin:0 0 8px">Rejoin room ${last.room} as ${ROLE_INFO[last.role].name}</button>` : ''}
      <div id="join">
        <label class="field" for="code">Room code</label>
        <input id="code" class="code-in" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${presetRoom}" placeholder="ABCD">
        <label class="field">Pick your station</label>
        <div class="roles">
          ${Object.entries(ROLE_INFO).map(([k, r]) => `<button class="role-btn" data-role="${k}"><b>${r.name}</b><span>${r.blurb}</span></button>`).join('')}
        </div>
        <div class="err" id="err"></div>
      </div>
      <button class="secondary" id="host">Host a game on this screen</button>
      <p class="small">Host on the computer driving the main screen: a laptop, monitor, TV, or projector. Players join from any phone, tablet, or laptop.</p>
    </div></div>`;
  const codeIn = document.getElementById('code');
  codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  for (const b of app.querySelectorAll('.role-btn')) {
    b.addEventListener('click', () => {
      const code = codeIn.value.trim();
      if (code.length !== 4) { document.getElementById('err').textContent = 'Enter the 4 letter code shown on the main screen'; codeIn.focus(); return; }
      startStation(app, code, b.dataset.role, landing);
    });
  }
  let sc = null;
  const leave = () => { if (sc) sc.then((s) => s && s.stop()); sc = null; };
  if (big) sc = import('./showcase.js').then((m) => m.createShowcase(document.getElementById('hero-sc'), [{ type: 'player' }], { spin: 0.25, tilt: 0.38 })).catch(() => null);
  for (const b of app.querySelectorAll('.role-btn, #rejoin')) b.addEventListener('click', leave, true);
  document.getElementById('host').addEventListener('click', () => { leave(); startHost(app); });
  const rj = document.getElementById('rejoin');
  if (rj) rj.addEventListener('click', () => startStation(app, last.room, last.role, landing));
}

if (params.get('host') === '1') startHost(app);
else landing();
