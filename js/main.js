// Entry point: landing page, then host (TV) or station (phone).
import { startHost } from './host.js';
import { startStation, ROLE_INFO } from './station.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

function landing() {
  const presetRoom = (params.get('room') || '').toUpperCase().slice(0, 4);
  app.innerHTML = `
    <div class="landing"><div class="card">
      <div class="logo">ALL HANDS</div>
      <p class="tag">A starship bridge for 3 to 5 people. One screen on the TV, everyone else on a phone.</p>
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
      <p class="small">Host on a laptop connected to the TV. Players join from any phone, tablet, or laptop.</p>
    </div></div>`;
  const codeIn = document.getElementById('code');
  codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  for (const b of app.querySelectorAll('.role-btn')) {
    b.addEventListener('click', () => {
      const code = codeIn.value.trim();
      if (code.length !== 4) { document.getElementById('err').textContent = 'Enter the 4 letter code shown on the TV'; codeIn.focus(); return; }
      startStation(app, code, b.dataset.role, landing);
    });
  }
  document.getElementById('host').addEventListener('click', () => startHost(app));
}

if (params.get('host') === '1') startHost(app);
else landing();
