// Between-mission scenes: hails on the main screen, then (sometimes) a crew vote and the Captain's call.
// A scene: { id, lines: [{ who, text }], vote?: { id, q, opts: [{ id, label }], fallback }, after?: { [optId]: lines } }
// Each mission writes its own debrief (missions/mN.js: debrief(game)).
import { MISSIONS } from './missions/index.js';

export function debriefFor(game) {
  const M = MISSIONS[game.mode];
  if (!M || !M.debrief || !game.over) return null;
  return M.debrief(game);
}
