// Every mission, and which one comes next in a campaign.
import m1 from './m1.js';

export const MISSIONS = { [m1.id]: m1 };

// The next mission for a campaign, from what the crew has decided so far. null: the story so far is all built.
export function nextMission(camp) {
  const won = new Set((camp.missions || []).filter((m) => m.result === 'won').map((m) => m.id));
  if (!won.has('mission1') || !camp.flags || !camp.flags.kesh && camp.flags.keshFate !== 'escaped') return MISSIONS.mission1;
  return null;
}
