import m0 from './m0.js';
import m1 from './m1.js';
import m2a from './m2a.js';
import m2b from './m2b.js';
import m2c from './m2c.js';
export const MISSIONS = { [m0.id]: m0, [m1.id]: m1, [m2a.id]: m2a, [m2b.id]: m2b, [m2c.id]: m2c };

// The next mission for this campaign, following the story branches. null: the next one isn't built yet.
export function nextMission(camp) {
  const won = new Set((camp.missions || []).filter((m) => m.result === 'won').map((m) => m.id));
  const f = camp.flags || {};
  // Campaigns that flew Mission 1 before Mission 0 existed skip the tutorial.
  if (!won.has('mission0') && !won.has('mission1')) return MISSIONS.mission0;
  if (!won.has('mission1')) return MISSIONS.mission1;
  if (f.kesh === 'handover' && !won.has('mission2a')) return MISSIONS.mission2a;
  if (f.kesh === 'release' && !won.has('mission2b')) return MISSIONS.mission2b;
  if (f.keshFate === 'escaped' && !won.has('mission2c')) return MISSIONS.mission2c;
  return null;
}
