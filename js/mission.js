// The engine's entry points into whichever mission is running. Each mission lives in js/missions/.
import { MISSIONS } from './missions/index.js';

const cur = (s) => MISSIONS[s.mode];

export function missionStart(s) {
  const M = cur(s); if (!M) return false;
  s.mission = { title: M.title, num: M.num, beat: 'brief', beatAt: 0, objective: '', flash: null, flashUntil: 0, jumpAllowed: true, dockAllowed: false, warned: false, offered: false };
  M.start(s);
  return true;
}
export function missionOnComms(s, c, choice) { const M = cur(s); if (M && s.mission && M.onComms) M.onComms(s, c, choice); }
export function missionOnJump(s) { const M = cur(s); if (M && s.mission && M.onJump) M.onJump(s); }
export function missionStep(s, dt) {
  const M = cur(s), m = s.mission; if (!M || !m) return;
  if (m.flash && s.t > m.flashUntil) m.flash = null;
  M.step(s, dt);
}
