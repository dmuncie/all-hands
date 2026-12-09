import m1 from './m1.js';
import m2a from './m2a.js';
export const MISSIONS = { [m1.id]: m1, [m2a.id]: m2a };

// The next mission for this campaign, following the story branches. null: the next one isn't built yet.
export function nextMission(camp) {
  const won = new Set((camp.missions || []).filter((m) => m.result === 'won').map((m) => m.id));
  const f = camp.flags || {};
  if (!won.has('mission1')) return MISSIONS.mission1;
  if (f.kesh === 'handover' && !won.has('mission2a')) return MISSIONS.mission2a;
  return null;
}
