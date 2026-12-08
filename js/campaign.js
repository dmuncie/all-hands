// A campaign: the ship's name, its crew roster, the missions flown and (later) story flags.
// The host browser keeps it in localStorage and mirrors it to the server under a short code
// (like VEGA-7K2), so the group can pick it up on another screen. No accounts.

const WORDS = ['VEGA', 'ORION', 'LYRA', 'ALTAIR', 'RIGEL', 'DENEB', 'SIRIUS', 'CYGNUS', 'TAURUS', 'DRACO', 'HYDRA', 'POLLUX', 'CASTOR', 'ATLAS', 'NOVA', 'HALCYON'];
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I mixups
const KEY = 'ah-campaign';

export const DEFAULT_SHIP = 'ACS Resolute';

export function newCode() {
  let tail = ''; for (let i = 0; i < 3; i++) tail += CHARS[Math.floor(Math.random() * CHARS.length)];
  return `${WORDS[Math.floor(Math.random() * WORDS.length)]}-${tail}`;
}

export function newCampaign() {
  return { v: 1, code: newCode(), ship: DEFAULT_SHIP, crew: {}, missions: [], flags: {}, created: new Date().toISOString() };
}

// Names typed on phones: printable, trimmed, short.
export function cleanName(s, max = 20) {
  return String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function loadLocal() {
  try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); if (c && c.code) return c; } catch (e) {}
  return null;
}

let saveTimer = null;
export function save(c) {
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {}
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch(`/api/campaign/${c.code}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c) }).catch(() => {});
  }, 800);
}

export async function fetchCampaign(code) {
  const id = String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!/^[A-Z]{3,8}-[A-Z0-9]{3}$/.test(id)) return { ok: false, error: 'Campaign codes look like VEGA-7K2' };
  try {
    const r = await fetch(`/api/campaign/${id}`); const b = await r.json();
    if (!b.ok) return { ok: false, error: b.error || 'Not found' };
    return { ok: true, campaign: b.campaign };
  } catch (e) { return { ok: false, error: 'Could not reach the server' }; }
}

// Roster sent to phones: who exists, and who is already at a station right now.
export function roster(c, active) {
  return Object.entries(c.crew).map(([id, m]) => ({ id, name: m.name, role: m.role || null, busy: active.has(id) }))
    .sort((a, b) => (b.last || 0) - (a.last || 0) || a.name.localeCompare(b.name));
}
