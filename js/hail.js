// A comm-channel hail: a character's portrait with the 90s treatment (mouth flaps while the line
// types out, an occasional blink, scanlines), name and title, and the line itself.
import { CAST, portrait } from './cast.js';

const TYPE_CPS = 42;      // characters per second
const MOUTH_MS = 110;     // mouth frame swap while typing

export function createHail(el, { compact = false } = {}) {
  el.classList.add('hail'); if (compact) el.classList.add('compact');
  el.innerHTML = `<div class="hail-pic"><img data-f="neutral" alt=""><img data-f="talk" alt=""><img data-f="blink" alt=""><i class="hail-scan"></i></div>
    <div class="hail-body"><div class="hail-name"></div><div class="hail-title"></div><p class="hail-text"></p><div class="hail-extra"></div></div>`;
  const imgs = Object.fromEntries([...el.querySelectorAll('img')].map((i) => [i.dataset.f, i]));
  const nameEl = el.querySelector('.hail-name'), titleEl = el.querySelector('.hail-title'), textEl = el.querySelector('.hail-text');
  let who = null, full = '', shown = 0, typingSince = 0, raf = 0, nextBlink = 0, blinkUntil = 0, doneAt = 0;
  const show = (f) => { for (const [k, i] of Object.entries(imgs)) i.style.opacity = k === f ? 1 : 0; };

  function frame(now) {
    if (full && shown < full.length) {
      shown = Math.min(full.length, Math.floor((now - typingSince) / 1000 * TYPE_CPS));
      textEl.textContent = full.slice(0, shown);
      if (shown >= full.length) doneAt = now;
    }
    const talking = full && shown < full.length && full[shown - 1] !== ' ';
    if (now > nextBlink) { blinkUntil = now + 130; nextBlink = now + 2200 + Math.random() * 3500; }
    show(now < blinkUntil ? 'blink' : talking && Math.floor(now / MOUTH_MS) % 2 ? 'talk' : 'neutral');
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  return {
    // Show a line. Same speaker and text again: no restart (safe to call every frame).
    say(key, text, { title } = {}) {
      text = text || '';
      if (key === who && text === full) return;
      if (key !== who) {
        who = key; const c = CAST[key] || { name: key || 'Unknown', title: '' };
        for (const [f, i] of Object.entries(imgs)) { if (CAST[key]) i.src = portrait(key, f); else i.removeAttribute('src'); }
        nameEl.textContent = c.name; el.dataset.side = c.side || '';
        el.classList.toggle('no-pic', !CAST[key]);
      }
      titleEl.textContent = title || (CAST[key] && CAST[key].title) || '';
      full = text; shown = 0; doneAt = 0; typingSince = performance.now(); textEl.textContent = '';
    },
    skip() { shown = full.length; textEl.textContent = full; doneAt = performance.now(); },
    // ms since the line finished typing (0 while still typing)
    readFor() { return doneAt ? performance.now() - doneAt : 0; },
    get length() { return full.length; },
    extra: el.querySelector('.hail-extra'),
    stop() { cancelAnimationFrame(raf); },
  };
}
